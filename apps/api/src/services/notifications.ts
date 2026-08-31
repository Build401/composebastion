import { createHmac } from "node:crypto";
import nodemailer from "nodemailer";
import {
  notificationSubscriptionInputSchema,
  sanitizePlaintextHttpSourceUrl,
  type NotificationDelivery,
  type NotificationSubscription,
  type ProductEvent
} from "@composebastion/shared";
import type { PoolClient } from "pg";
import { env } from "../config/env.js";
import { query, withTransaction } from "../db/pool.js";
import { decryptSecret } from "./crypto.js";
import { bridgeOperationalProductEvents, listPendingProductEvents, markProductEventPublished } from "./productEvents.js";
import { postJsonWebhook, shouldAllowPrivateWebhookUrls } from "./webhooks.js";
import { v4 as uuid } from "uuid";

const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const;
const MAX_ATTEMPTS = 5;

function executeFor(client?: PoolClient) {
  return client ? client.query.bind(client) : query;
}

export function mapNotificationSubscription(row: any): NotificationSubscription {
  return {
    id: row.id,
    name: row.name,
    channelId: row.channel_id,
    eventTypes: row.event_types ?? [],
    minimumSeverity: row.minimum_severity,
    hostIds: row.host_ids ?? [],
    hostTags: row.host_tags ?? [],
    enabled: Boolean(row.enabled),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString()
  };
}

export function mapNotificationDelivery(row: any): NotificationDelivery {
  return {
    id: row.id,
    productEventId: row.product_event_id,
    subscriptionId: row.subscription_id ?? null,
    channelId: row.channel_id,
    provider: row.provider,
    eventType: row.event_type,
    severity: row.severity,
    status: row.status,
    attemptCount: Number(row.attempt_count),
    nextAttemptAt: new Date(row.next_attempt_at).toISOString(),
    requestSummary: row.request_summary ?? {},
    responseSummary: row.response_summary ?? {},
    lastError: row.last_error ?? null,
    deliveredAt: row.delivered_at ? new Date(row.delivered_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString()
  };
}

async function validateSubscriptionReferences(input: ReturnType<typeof notificationSubscriptionInputSchema.parse>, client?: PoolClient) {
  const execute = executeFor(client);
  const channel = await execute("SELECT id FROM notification_channels WHERE id = $1", [input.channelId]);
  if (!channel.rows[0]) throw Object.assign(new Error("Notification channel not found"), { statusCode: 404 });
  if (input.hostIds.length) {
    const hosts = await execute<{ id: string }>("SELECT id FROM docker_hosts WHERE id = ANY($1::uuid[])", [input.hostIds]);
    if (hosts.rows.length !== input.hostIds.length) {
      throw Object.assign(new Error("One or more notification hosts do not exist"), { statusCode: 400 });
    }
  }
}

export async function listNotificationSubscriptions() {
  const result = await query("SELECT * FROM notification_subscriptions ORDER BY name, id");
  return result.rows.map(mapNotificationSubscription);
}

export async function createNotificationSubscription(input: unknown, createdBy?: string | null, client?: PoolClient) {
  const parsed = notificationSubscriptionInputSchema.parse(input);
  await validateSubscriptionReferences(parsed, client);
  const result = await executeFor(client)(
    `INSERT INTO notification_subscriptions (
       id, name, channel_id, event_types, minimum_severity, host_ids, host_tags, enabled, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [uuid(), parsed.name, parsed.channelId, parsed.eventTypes, parsed.minimumSeverity, parsed.hostIds, parsed.hostTags, parsed.enabled, createdBy ?? null]
  );
  return mapNotificationSubscription(result.rows[0]);
}

export async function updateNotificationSubscription(id: string, input: unknown, client?: PoolClient) {
  const parsed = notificationSubscriptionInputSchema.parse(input);
  await validateSubscriptionReferences(parsed, client);
  const result = await executeFor(client)(
    `UPDATE notification_subscriptions
     SET name = $2, channel_id = $3, event_types = $4, minimum_severity = $5,
         host_ids = $6, host_tags = $7, enabled = $8, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [id, parsed.name, parsed.channelId, parsed.eventTypes, parsed.minimumSeverity, parsed.hostIds, parsed.hostTags, parsed.enabled]
  );
  if (!result.rows[0]) throw Object.assign(new Error("Notification subscription not found"), { statusCode: 404 });
  return mapNotificationSubscription(result.rows[0]);
}

export async function deleteNotificationSubscription(id: string, client?: PoolClient) {
  const result = await executeFor(client)("DELETE FROM notification_subscriptions WHERE id = $1 RETURNING id", [id]);
  if (!result.rows[0]) throw Object.assign(new Error("Notification subscription not found"), { statusCode: 404 });
}

async function matchingSubscriptions(event: ProductEvent, client: PoolClient) {
  return client.query(
    `SELECT subscriptions.*, channels.type AS provider
     FROM notification_subscriptions AS subscriptions
     JOIN notification_channels AS channels ON channels.id = subscriptions.channel_id
     LEFT JOIN docker_hosts AS hosts ON hosts.id = $3::uuid
     WHERE subscriptions.enabled = true
       AND channels.enabled = true
       AND (cardinality(subscriptions.event_types) = 0 OR $1 = ANY(subscriptions.event_types))
       AND CASE subscriptions.minimum_severity
         WHEN 'info' THEN 0 WHEN 'warning' THEN 1 WHEN 'error' THEN 2 ELSE 3 END
         <= CASE $2::text
         WHEN 'info' THEN 0 WHEN 'warning' THEN 1 WHEN 'error' THEN 2 ELSE 3 END
       AND (
         (cardinality(subscriptions.host_ids) = 0 AND cardinality(subscriptions.host_tags) = 0)
         OR ($3::uuid IS NOT NULL AND (
           $3::uuid = ANY(subscriptions.host_ids)
           OR COALESCE(hosts.tags, '{}') && subscriptions.host_tags
         ))
       )`,
    [event.eventType, event.severity, event.hostId ?? null]
  );
}

export async function dispatchProductEvents(limit = 100) {
  await bridgeOperationalProductEvents(limit);
  const events = await listPendingProductEvents(limit);
  let deliveries = 0;
  for (const event of events) {
    deliveries += await withTransaction(async (client) => {
      const subscriptions = await matchingSubscriptions(event, client);
      let created = 0;
      for (const subscription of subscriptions.rows) {
        const result = await client.query(
          `INSERT INTO notification_deliveries (
             id, product_event_id, subscription_id, channel_id, provider, request_summary
           ) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (product_event_id, subscription_id) DO NOTHING
           RETURNING id`,
          [uuid(), event.id, subscription.id, subscription.channel_id, subscription.provider, {
            eventType: event.eventType,
            severity: event.severity,
            hostId: event.hostId
          }]
        );
        created += result.rowCount ?? 0;
      }
      await markProductEventPublished(event.id, client);
      return created;
    });
  }
  return { events: events.length, deliveries };
}

type ClaimedDelivery = {
  delivery: NotificationDelivery;
  channel: any;
  event: ProductEvent;
};

async function claimNotificationDelivery(): Promise<ClaimedDelivery | null> {
  return withTransaction(async (client) => {
    await client.query(
      `UPDATE notification_deliveries
       SET status = 'pending', next_attempt_at = now(), updated_at = now(),
           last_error = COALESCE(last_error, 'Delivery lease expired and was recovered')
       WHERE status = 'delivering' AND updated_at < now() - interval '15 minutes'`
    );
    const selected = await client.query(
      `SELECT deliveries.id
       FROM notification_deliveries AS deliveries
       WHERE deliveries.status = 'pending' AND deliveries.next_attempt_at <= now()
       ORDER BY deliveries.next_attempt_at, deliveries.created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1`
    );
    const id = selected.rows[0]?.id;
    if (!id) return null;
    const claimed = await client.query(
      `UPDATE notification_deliveries
       SET status = 'delivering', attempt_count = attempt_count + 1, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id]
    );
    const channel = await client.query("SELECT * FROM notification_channels WHERE id = $1", [claimed.rows[0].channel_id]);
    const event = await client.query("SELECT * FROM product_events WHERE id = $1", [claimed.rows[0].product_event_id]);
    if (!channel.rows[0] || !event.rows[0]) throw new Error("Notification delivery references are missing");
    return {
      delivery: mapNotificationDelivery({ ...claimed.rows[0], event_type: event.rows[0].event_type, severity: event.rows[0].severity }),
      channel: channel.rows[0],
      event: {
        id: event.rows[0].id,
        eventType: event.rows[0].event_type,
        severity: event.rows[0].severity,
        aggregateType: event.rows[0].aggregate_type,
        aggregateId: event.rows[0].aggregate_id,
        hostId: event.rows[0].host_id,
        actorType: event.rows[0].actor_type,
        actorId: event.rows[0].actor_id,
        payload: event.rows[0].payload ?? {},
        deduplicationKey: event.rows[0].deduplication_key,
        occurredAt: new Date(event.rows[0].occurred_at).toISOString(),
        publishedAt: event.rows[0].published_at ? new Date(event.rows[0].published_at).toISOString() : null,
        createdAt: new Date(event.rows[0].created_at).toISOString()
      }
    };
  });
}

function eventText(event: ProductEvent) {
  const detail = typeof event.payload.message === "string"
    ? event.payload.message
    : typeof event.payload.error === "string"
      ? event.payload.error
      : `${event.aggregateType} ${event.aggregateId}`;
  return `[${event.severity.toUpperCase()}] ${event.eventType}: ${detail}`;
}

function eventPayload(event: ProductEvent, deliveryId: string) {
  return {
    schemaVersion: 1,
    deliveryId,
    event: {
      id: event.id,
      type: event.eventType,
      severity: event.severity,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      hostId: event.hostId,
      occurredAt: event.occurredAt,
      data: event.payload
    }
  };
}

export async function deliverNotification(channel: any, event: ProductEvent, deliveryId: string) {
  const text = eventText(event);
  if (channel.type === "email") {
    if (!env.SMTP_HOST) throw new Error("SMTP_HOST is not configured");
    const transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? "" } : undefined
    });
    await transporter.sendMail({ from: env.SMTP_FROM, to: channel.email_to, subject: `ComposeBastion: ${event.eventType}`, text });
    return { statusCode: 250 };
  }
  const commonOptions = {
    allowPrivateNetwork: shouldAllowPrivateWebhookUrls(env.NODE_ENV, env.ALLOW_PRIVATE_WEBHOOK_URLS)
  };
  let payload: unknown;
  let headers: Record<string, string> | undefined;
  if (channel.type === "webhook") {
    payload = eventPayload(event, deliveryId);
    const secret = channel.signing_secret_encrypted ? decryptSecret(channel.signing_secret_encrypted) : null;
    if (!secret) throw new Error("Generic webhook signing secret is not configured");
    headers = {
      "X-ComposeBastion-Delivery": deliveryId,
      "X-ComposeBastion-Signature": `sha256=${createHmac("sha256", secret).update(JSON.stringify(payload)).digest("hex")}`
    };
  } else if (channel.type === "slack") {
    payload = { text };
  } else if (channel.type === "discord") {
    payload = { content: text.slice(0, 2000) };
  } else if (channel.type === "teams_workflow") {
    payload = {
      type: "message",
      attachments: [{
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: { type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text, wrap: true }] }
      }]
    };
  } else {
    throw new Error(`Unsupported notification provider: ${channel.type}`);
  }
  const response = await postJsonWebhook(channel.webhook_url, payload, { ...commonOptions, ...(headers ? { headers } : {}) });
  if (!response.ok) throw new Error(`Notification provider returned HTTP ${response.statusCode}`);
  return response;
}

async function completeDelivery(delivery: NotificationDelivery, outcome: { statusCode: number } | Error) {
  if (!(outcome instanceof Error)) {
    await query(
      `UPDATE notification_deliveries
       SET status = 'delivered', delivered_at = now(), next_attempt_at = now(),
           response_summary = $2, last_error = null, updated_at = now()
       WHERE id = $1`,
      [delivery.id, { statusCode: outcome.statusCode }]
    );
    return;
  }
  const error = outcome.message.slice(0, 1000);
  if (delivery.attemptCount >= MAX_ATTEMPTS) {
    await query(
      `UPDATE notification_deliveries
       SET status = 'failed', last_error = $2, response_summary = $3, updated_at = now()
       WHERE id = $1`,
      [delivery.id, error, { failed: true }]
    );
    return;
  }
  const delayMs = RETRY_DELAYS_MS[Math.max(0, delivery.attemptCount - 1)] ?? RETRY_DELAYS_MS.at(-1)!;
  await query(
    `UPDATE notification_deliveries
     SET status = 'pending', next_attempt_at = now() + ($2::integer * interval '1 millisecond'),
         last_error = $3, response_summary = $4, updated_at = now()
     WHERE id = $1`,
    [delivery.id, delayMs, error, { retryScheduled: true }]
  );
}

export async function runNotificationDeliveries(limit = 50) {
  await dispatchProductEvents(limit);
  let processed = 0;
  while (processed < Math.max(1, Math.min(100, limit))) {
    const claimed = await claimNotificationDelivery();
    if (!claimed) break;
    try {
      const response = await deliverNotification(claimed.channel, claimed.event, claimed.delivery.id);
      await completeDelivery(claimed.delivery, response);
    } catch (error) {
      await completeDelivery(claimed.delivery, error instanceof Error ? error : new Error(String(error)));
    }
    processed += 1;
  }
  return { processed };
}

export async function listNotificationDeliveries(input: { limit?: number; status?: string } = {}) {
  const limit = Math.max(1, Math.min(200, Number(input.limit) || 100));
  const values: unknown[] = [];
  const clauses: string[] = [];
  if (input.status) {
    values.push(input.status);
    clauses.push(`deliveries.status = $${values.length}`);
  }
  values.push(limit);
  const result = await query(
    `SELECT deliveries.*, events.event_type, events.severity
     FROM notification_deliveries AS deliveries
     JOIN product_events AS events ON events.id = deliveries.product_event_id
     ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
     ORDER BY deliveries.created_at DESC
     LIMIT $${values.length}`,
    values
  );
  return result.rows.map(mapNotificationDelivery);
}

export async function retryNotificationDelivery(id: string, client?: PoolClient) {
  const result = await executeFor(client)(
    `UPDATE notification_deliveries
     SET status = 'pending', attempt_count = 0, next_attempt_at = now(),
         last_error = null, response_summary = '{}', delivered_at = null, updated_at = now()
     WHERE id = $1 AND status = 'failed'
     RETURNING id`,
    [id]
  );
  if (!result.rows[0]) throw Object.assign(new Error("Failed notification delivery not found"), { statusCode: 409 });
}

export async function sendNotificationChannelTest(channelId: string) {
  const result = await query("SELECT * FROM notification_channels WHERE id = $1", [channelId]);
  const channel = result.rows[0];
  if (!channel) throw Object.assign(new Error("Notification channel not found"), { statusCode: 404 });
  const testEvent: ProductEvent = {
    id: uuid(),
    eventType: "notification.test",
    severity: "info",
    aggregateType: "notification_channel",
    aggregateId: channelId,
    hostId: null,
    actorType: "system",
    actorId: null,
    payload: { message: "This is a test notification from ComposeBastion." },
    deduplicationKey: null,
    occurredAt: new Date().toISOString(),
    publishedAt: null,
    createdAt: new Date().toISOString()
  };
  try {
    const response = await deliverNotification(channel, testEvent, uuid());
    await query("UPDATE notification_channels SET last_tested_at = now(), last_test_status = 'success', updated_at = now() WHERE id = $1", [channelId]);
    return response;
  } catch (error) {
    await query("UPDATE notification_channels SET last_tested_at = now(), last_test_status = 'failed', updated_at = now() WHERE id = $1", [channelId]);
    throw error;
  }
}

export async function retireNotificationChannel(id: string, client?: PoolClient) {
  const result = await executeFor(client)(
    `UPDATE notification_channels
     SET enabled = false, updated_at = now()
     WHERE id = $1
     RETURNING id`,
    [id]
  );
  if (!result.rows[0]) throw Object.assign(new Error("Notification channel not found"), { statusCode: 404 });
}

export function safeNotificationDestination(row: any) {
  return row.type === "email" ? row.email_to : sanitizePlaintextHttpSourceUrl(row.webhook_url);
}
