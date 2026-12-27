import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate.js";
import { pool } from "../../src/db/pool.js";
import { createNotificationSubscription, dispatchProductEvents } from "../../src/services/notifications.js";
import { emitProductEvent } from "../../src/services/productEvents.js";

const integrationEnabled = process.env.COMPOSEBASTION_INTEGRATION === "1";

describe.skipIf(!integrationEnabled)("notification outbox persistence", () => {
  const hostIds = new Set<string>();
  const channelIds = new Set<string>();
  const eventIds = new Set<string>();

  beforeAll(async () => { await runMigrations(); });

  afterEach(async () => {
    if (eventIds.size) {
      await pool.query("DELETE FROM notification_deliveries WHERE product_event_id = ANY($1::uuid[])", [[...eventIds]]);
      await pool.query("DELETE FROM product_events WHERE id = ANY($1::uuid[])", [[...eventIds]]);
    }
    if (channelIds.size) {
      await pool.query("DELETE FROM notification_subscriptions WHERE channel_id = ANY($1::uuid[])", [[...channelIds]]);
      await pool.query("DELETE FROM notification_channels WHERE id = ANY($1::uuid[])", [[...channelIds]]);
    }
    if (hostIds.size) await pool.query("DELETE FROM docker_hosts WHERE id = ANY($1::uuid[])", [[...hostIds]]);
    hostIds.clear(); channelIds.clear(); eventIds.clear();
  });

  it("matches event, severity, and host-tag filters exactly once before publishing", async () => {
    const hostId = randomUUID();
    const channelId = randomUUID();
    hostIds.add(hostId); channelIds.add(channelId);
    await pool.query(
      `INSERT INTO docker_hosts (id, name, hostname, username, ssh_key_encrypted, tags)
       VALUES ($1, 'Tagged host', 'tagged.example.test', 'docker', 'encrypted', ARRAY['production'])`,
      [hostId]
    );
    await pool.query(
      `INSERT INTO notification_channels (id, name, type, webhook_url, enabled)
       VALUES ($1, 'Test hook', 'webhook', 'https://hooks.example.test/events', true)`,
      [channelId]
    );
    await createNotificationSubscription({
      name: "Production failures",
      channelId,
      eventTypes: ["deployment.rollback_failed"],
      minimumSeverity: "error",
      hostIds: [],
      hostTags: ["production"],
      enabled: true
    });
    const critical = await emitProductEvent({
      eventType: "deployment.rollback_failed", severity: "critical", aggregateType: "deployment_run",
      aggregateId: randomUUID(), hostId, actorType: "system", payload: { message: "failed" }
    });
    const informational = await emitProductEvent({
      eventType: "deployment.rollback_failed", severity: "info", aggregateType: "deployment_run",
      aggregateId: randomUUID(), hostId, actorType: "system", payload: { message: "ignored" }
    });
    eventIds.add(critical.id); eventIds.add(informational.id);

    await dispatchProductEvents(50);
    await dispatchProductEvents(50);

    const deliveries = await pool.query("SELECT * FROM notification_deliveries WHERE product_event_id = ANY($1::uuid[])", [[critical.id, informational.id]]);
    expect(deliveries.rows).toHaveLength(1);
    expect(deliveries.rows[0].product_event_id).toBe(critical.id);
    const events = await pool.query("SELECT id, published_at FROM product_events WHERE id = ANY($1::uuid[])", [[critical.id, informational.id]]);
    expect(events.rows.every((row) => row.published_at)).toBe(true);
  });
});
