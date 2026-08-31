import type { PoolClient } from "pg";
import { env } from "../config/env.js";
import { withTransaction } from "../db/pool.js";

export type RetentionPolicy = {
  metricsDays: number;
  completedJobsDays: number;
  webhookDeliveriesDays: number;
  fleetHistoryDays: number;
  deploymentRunsDays: number;
  auditEventsDays: number;
};

export const retentionPolicy: RetentionPolicy = Object.freeze({
  metricsDays: env.METRICS_RETENTION_DAYS,
  completedJobsDays: env.JOB_RETENTION_DAYS,
  webhookDeliveriesDays: env.WEBHOOK_DELIVERY_RETENTION_DAYS,
  fleetHistoryDays: env.FLEET_HISTORY_RETENTION_DAYS,
  deploymentRunsDays: env.DEPLOYMENT_RUN_RETENTION_DAYS,
  auditEventsDays: env.AUDIT_RETENTION_DAYS
});

type RetentionResult = {
  metrics: number;
  completedJobs: number;
  outboundAgentOperations: number;
  webhookDeliveries: number;
  fleetHistory: number;
  deploymentRuns: number;
  notificationDeliveries: number;
  auditEvents: number;
};

async function remove(client: PoolClient, sql: string, days: number) {
  const result = await client.query(sql, [days]);
  return Number(result.rowCount ?? 0);
}

export async function runRetentionCleanup(
  policy: RetentionPolicy = retentionPolicy
): Promise<RetentionResult> {
  return withTransaction(async (client) => {
    const metrics = await remove(
      client,
      `DELETE FROM host_metric_snapshots
       WHERE observed_at < now() - ($1::integer * interval '1 day')`,
      policy.metricsDays
    );

    const completedJobs = await remove(
      client,
      `DELETE FROM operation_jobs
       WHERE status IN ('completed', 'canceled')
         AND completed_at IS NOT NULL
         AND completed_at < now() - ($1::integer * interval '1 day')`,
      policy.completedJobsDays
    );

    const outboundAgentOperations = await remove(
      client,
      `DELETE FROM outbound_agent_operations
       WHERE status IN ('completed', 'cancelled', 'expired')
         AND completed_at IS NOT NULL
         AND completed_at < now() - ($1::integer * interval '1 day')`,
      policy.completedJobsDays
    );

    const webhookDeliveries = await remove(
      client,
      `DELETE FROM git_webhook_deliveries
       WHERE status IN ('ignored', 'duplicate', 'processed')
         AND completed_at IS NOT NULL
         AND completed_at < now() - ($1::integer * interval '1 day')`,
      policy.webhookDeliveriesDays
    );

    const fleetHistory = await remove(
      client,
      `DELETE FROM fleet_host_snapshots AS snapshots
       WHERE snapshots.observed_at < now() - ($1::integer * interval '1 day')
         AND snapshots.id NOT IN (
           SELECT DISTINCT ON (latest.host_id) latest.id
           FROM fleet_host_snapshots AS latest
           ORDER BY latest.host_id, latest.observed_at DESC, latest.id DESC
         )`,
      policy.fleetHistoryDays
    );

    // Failed, rollback-related, and unreconciled runs are deliberately excluded.
    // This is more conservative than the age boundary and preserves every piece
    // of evidence an operator may still need to resolve or restore.
    const deploymentRuns = await remove(
      client,
      `DELETE FROM deployment_runs
       WHERE state IN ('succeeded', 'cancelled')
         AND reconciliation_state = 'reconciled'
         AND rollback_evidence = '{}'::jsonb
         AND completed_at IS NOT NULL
         AND completed_at < now() - ($1::integer * interval '1 day')`,
      policy.deploymentRunsDays
    );

    const notificationDeliveries = await remove(
      client,
      `DELETE FROM notification_deliveries
       WHERE status = 'delivered'
         AND delivered_at IS NOT NULL
         AND delivered_at < now() - ($1::integer * interval '1 day')`,
      policy.webhookDeliveriesDays
    );

    const auditEvents = await remove(
      client,
      `DELETE FROM audit_events
       WHERE created_at < now() - ($1::integer * interval '1 day')`,
      policy.auditEventsDays
    );

    return {
      metrics,
      completedJobs,
      outboundAgentOperations,
      webhookDeliveries,
      fleetHistory,
      deploymentRuns,
      notificationDeliveries,
      auditEvents
    };
  });
}
