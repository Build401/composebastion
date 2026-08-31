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
