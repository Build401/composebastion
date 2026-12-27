import { v4 as uuid } from "uuid";
import type { PlatformSeverity, ProductEvent } from "@composebastion/shared";
import type { PoolClient } from "pg";
import { query } from "../db/pool.js";
import { sanitizeAuditDetails } from "./audit.js";

type ProductEventInput = {
  eventType: string;
  severity: PlatformSeverity;
  aggregateType: string;
  aggregateId: string;
  hostId?: string | null;
  actorType: "user" | "service_account" | "system";
  actorId?: string | null;
  payload?: Record<string, unknown>;
  deduplicationKey?: string | null;
  occurredAt?: Date;
};

function mapProductEvent(row: any): ProductEvent {
  return {
    id: row.id,
    eventType: row.event_type,
    severity: row.severity,
    aggregateType: row.aggregate_type,
    aggregateId: row.aggregate_id,
    hostId: row.host_id,
    actorType: row.actor_type,
    actorId: row.actor_id,
    payload: sanitizeAuditDetails(row.payload),
    deduplicationKey: row.deduplication_key,
    occurredAt: new Date(row.occurred_at).toISOString(),
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString()
  };
}

export async function emitProductEvent(input: ProductEventInput, client?: PoolClient): Promise<ProductEvent> {
  const execute = client ? client.query.bind(client) : query;
  const result = await execute(
    `INSERT INTO product_events (
       id, event_type, severity, aggregate_type, aggregate_id, host_id,
       actor_type, actor_id, payload, deduplication_key, occurred_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (deduplication_key) WHERE deduplication_key IS NOT NULL
     DO UPDATE SET deduplication_key = EXCLUDED.deduplication_key
     RETURNING *`,
    [
      uuid(),
      input.eventType,
      input.severity,
      input.aggregateType,
      input.aggregateId,
      input.hostId ?? null,
      input.actorType,
      input.actorId ?? null,
      sanitizeAuditDetails(input.payload),
      input.deduplicationKey ?? null,
      input.occurredAt ?? new Date()
    ]
  );
  const row = result.rows[0];
  if (!row) throw new Error("Product event was not persisted");
  return mapProductEvent(row);
}

export async function listPendingProductEvents(limit = 100): Promise<ProductEvent[]> {
  const result = await query(
    `SELECT *
     FROM product_events
     WHERE published_at IS NULL
     ORDER BY occurred_at, id
     LIMIT $1`,
    [Math.max(1, Math.min(500, limit))]
  );
  return result.rows.map(mapProductEvent);
}

export async function markProductEventPublished(id: string, client?: PoolClient) {
  const execute = client ? client.query.bind(client) : query;
  const result = await execute(
    `UPDATE product_events
     SET published_at = COALESCE(published_at, now())
     WHERE id = $1
     RETURNING *`,
    [id]
  );
  return result.rows[0] ? mapProductEvent(result.rows[0]) : null;
}

export async function bridgeOperationalProductEvents(limit = 200) {
  const safeLimit = Math.max(1, Math.min(1000, limit));
  const jobs = await query(
    `INSERT INTO product_events (
       id, event_type, severity, aggregate_type, aggregate_id, host_id,
       actor_type, payload, deduplication_key, occurred_at
     )
     SELECT gen_random_uuid(),
       CASE
         WHEN source.type LIKE 'recovery.%' OR source.type LIKE 'backup.%'
           OR source.type LIKE 'volume.backup' OR source.type LIKE 'hostPath.backup'
           THEN 'recovery.operation.' || source.status
         WHEN source.type LIKE 'host.%' THEN 'host.operation.' || source.status
         WHEN source.type LIKE 'image.%' OR source.type LIKE 'container.update'
           THEN 'update.operation.' || source.status
         ELSE 'operation.' || source.status
       END,
       CASE WHEN source.status = 'failed' THEN 'error' ELSE 'info' END,
       'operation_job', source.id::text, source.host_id, 'system',
       jsonb_build_object('operationType', source.type, 'status', source.status, 'error', source.error),
       'operation-job:' || source.id::text || ':' || source.status,
       COALESCE(source.completed_at, source.updated_at)
     FROM (
       SELECT * FROM operation_jobs
       WHERE status IN ('completed', 'failed', 'cancelled')
       ORDER BY COALESCE(completed_at, updated_at), id
       LIMIT $1
     ) AS source
     ON CONFLICT (deduplication_key) WHERE deduplication_key IS NOT NULL DO NOTHING`,
    [safeLimit]
  );
  const alerts = await query(
    `INSERT INTO product_events (
       id, event_type, severity, aggregate_type, aggregate_id, host_id,
       actor_type, payload, deduplication_key, occurred_at
     )
     SELECT gen_random_uuid(), 'alert.' || CASE WHEN source.state = 'ok' THEN 'recovered' ELSE 'triggered' END,
       CASE WHEN source.state = 'error' THEN 'error' WHEN source.state = 'ok' THEN 'info' ELSE 'warning' END,
       'alert_event', source.id::text, source.host_id, 'system',
       jsonb_build_object('state', source.state, 'message', source.message, 'silenced', source.silenced),
       'alert-event:' || source.id::text, source.created_at
     FROM (
       SELECT * FROM alert_events ORDER BY created_at, id LIMIT $1
     ) AS source
     ON CONFLICT (deduplication_key) WHERE deduplication_key IS NOT NULL DO NOTHING`,
    [safeLimit]
  );
  const security = await query(
    `INSERT INTO product_events (
       id, event_type, severity, aggregate_type, aggregate_id, host_id,
       actor_type, payload, deduplication_key, occurred_at
     )
     SELECT gen_random_uuid(), 'security.authentication.denied', 'warning',
       'audit_event', source.id::text, source.host_id, 'system',
       jsonb_build_object('action', source.action),
       'security-audit:' || source.id::text, source.created_at
     FROM (
       SELECT * FROM audit_events
       WHERE action IN ('auth.lockout', 'auth.login_failed', 'identity.oidc.denied')
       ORDER BY created_at, id LIMIT $1
     ) AS source
     ON CONFLICT (deduplication_key) WHERE deduplication_key IS NOT NULL DO NOTHING`,
    [safeLimit]
  );
  return (jobs.rowCount ?? 0) + (alerts.rowCount ?? 0) + (security.rowCount ?? 0);
}
