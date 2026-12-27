import { v4 as uuid } from "uuid";
import { fleetSummarySchema, type AuthPrincipal, type FleetSummary } from "@composebastion/shared";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { getFleetHostSnapshot } from "./hostMetrics.js";
import { APP_VERSION } from "./version.js";
import { hostScopeSql } from "./authorization.js";

function major(value: string | null | undefined) {
  const match = /^(?:v)?(\d+)/.exec(value ?? "");
  return match ? Number(match[1]) : null;
}

function compatibleVersion(connectionMode: string, agentVersion: string | null) {
  if (connectionMode !== "agent" && connectionMode !== "outbound_agent") return true;
  const managerMajor = major(APP_VERSION);
  const remoteMajor = major(agentVersion);
  return managerMajor !== null && remoteMajor !== null ? managerMajor === remoteMajor : null;
}

function containerRunning(data: any) {
  const state = typeof data?.State === "string" ? data.State : data?.State?.Status;
  return ["running", "healthy"].includes(String(state ?? "").toLowerCase());
}

async function projectFleetHost(hostId: string, metrics: Record<string, unknown> | null, metricError: string | null) {
  const [hostResult, resources, stacks, updates, profiles, alerts, deployment, outboundAgent] = await Promise.all([
    query<any>("SELECT * FROM docker_hosts WHERE id = $1 AND deleted_at IS NULL", [hostId]),
    query<any>("SELECT kind, data FROM resource_snapshots WHERE host_id = $1", [hostId]),
    query<any>("SELECT id, status FROM compose_stacks WHERE host_id = $1", [hostId]),
    query<{ count: string }>("SELECT count(*)::text AS count FROM image_update_checks WHERE host_id = $1 AND status = 'update_available'", [hostId]),
    query<{ count: string }>(
      `SELECT count(DISTINCT stacks.id)::text AS count
       FROM compose_stacks AS stacks
       JOIN recovery_profiles AS profiles
         ON profiles.host_id = stacks.host_id
        AND profiles.app_identity->>'stackId' = stacks.id::text
       WHERE stacks.host_id = $1`,
      [hostId]
    ),
    query<{ count: string }>("SELECT count(*)::text AS count FROM alert_events WHERE host_id = $1 AND state = 'firing'", [hostId]),
    query<{ state: string }>("SELECT state FROM deployment_runs WHERE host_id = $1 ORDER BY created_at DESC LIMIT 1", [hostId]),
    query<{ status: string }>("SELECT status FROM outbound_agents WHERE host_id = $1", [hostId])
  ]);
  const host = hostResult.rows[0];
  if (!host) return null;
  const now = Date.now();
  const lastSeen = host.last_seen_at ? new Date(host.last_seen_at).getTime() : 0;
  const stale = host.last_status === "online" && (!lastSeen || now - lastSeen > env.FLEET_STALE_AFTER_MS);
  const connectivity = host.last_status === "online" ? stale ? "stale" : "online" : host.last_status === "offline" ? "offline" : "unknown";
  const counts = { container: 0, image: 0, volume: 0, network: 0 };
  const containers = resources.rows.filter((row) => row.kind === "container");
  for (const row of resources.rows) {
    if (row.kind in counts) counts[row.kind as keyof typeof counts] += 1;
  }
  const healthyContainers = containers.filter((row) => containerRunning(row.data)).length;
  const healthyStacks = stacks.rows.filter((row) => ["running", "deployed", "healthy"].includes(row.status)).length;
  const metricStats = (metrics as any)?.stats;
  const memoryTotal = Number(metricStats?.memory?.totalBytes ?? 0);
  const memoryUsed = Number(metricStats?.memory?.usedBytes ?? 0);
  const diskPercent = Array.isArray(metricStats?.disks) && metricStats.disks.length
    ? Math.max(...metricStats.disks.map((disk: any) => Number(disk.usedPercent ?? 0)))
    : 0;
  const resourceSummary = {
    containers: counts.container,
    images: counts.image,
    volumes: counts.volume,
    networks: counts.network,
    ...(metricStats?.cpuPercent != null ? { cpuPercent: Number(metricStats.cpuPercent) } : {}),
    ...(memoryTotal > 0 ? { memoryPercent: Math.round(memoryUsed / memoryTotal * 100) } : {}),
    ...(metricStats?.disks?.length ? { diskPercent } : {}),
    ...(metricStats?.network ? { networkRxBytesPerSecond: Number(metricStats.network.rxBytesPerSec), networkTxBytesPerSecond: Number(metricStats.network.txBytesPerSec) } : {})
  };
  const recoveryReady = stacks.rows.length === 0 || Number(profiles.rows[0]?.count ?? 0) >= stacks.rows.length;
  const agentStatus = host.connection_mode === "outbound_agent"
    ? outboundAgent.rows[0]?.status ?? "offline"
    : host.connection_mode === "agent"
      ? connectivity === "online" ? "connected" : "offline"
      : null;
  await query(
    `INSERT INTO fleet_host_snapshots
      (id, host_id, connectivity, version_compatible, resource_summary,
       container_health, stack_health, image_updates, recovery_ready,
       active_alerts, latest_deployment_state, agent_status, error, observed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())`,
    [
      uuid(), hostId, connectivity, compatibleVersion(host.connection_mode, host.agent_version), resourceSummary,
      { healthy: healthyContainers, unhealthy: containers.length - healthyContainers },
      { healthy: healthyStacks, unhealthy: stacks.rows.length - healthyStacks },
      Number(updates.rows[0]?.count ?? 0), recoveryReady, Number(alerts.rows[0]?.count ?? 0),
      deployment.rows[0]?.state ?? null, agentStatus, metricError ?? host.last_error ?? null
    ]
  );
  return hostId;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Fleet refresh timed out after ${timeoutMs}ms`)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function refreshFleetSnapshots() {
  const hosts = await query<{ id: string }>("SELECT id FROM docker_hosts WHERE deleted_at IS NULL ORDER BY id");
  let nextIndex = 0;
  let refreshed = 0;
  let failed = 0;
  const lane = async () => {
    while (nextIndex < hosts.rows.length) {
      const host = hosts.rows[nextIndex++];
      if (!host) break;
      let metrics: Record<string, unknown> | null = null;
      let metricError: string | null = null;
      try {
        metrics = await withTimeout(getFleetHostSnapshot(host.id), env.FLEET_HOST_TIMEOUT_MS) as unknown as Record<string, unknown>;
        await query(
          "INSERT INTO host_metric_snapshots (id, host_id, metrics, observed_at) VALUES ($1, $2, $3, now())",
          [uuid(), host.id, metrics]
        );
      } catch (error) {
        metricError = error instanceof Error ? error.message : String(error);
      }
      try {
        await projectFleetHost(host.id, metrics, metricError);
        refreshed += 1;
      } catch {
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(env.FLEET_REFRESH_CONCURRENCY, Math.max(1, hosts.rows.length)) }, lane));
  return { hosts: hosts.rows.length, refreshed, failed };
}

export async function getFleetSummary(filters: { tag?: string; status?: string } = {}, principal?: AuthPrincipal): Promise<FleetSummary> {
  const scope = principal ? hostScopeSql(principal, "hosts", 3) : { sql: "TRUE", params: [] };
  const result = await query<any>(
    `SELECT hosts.id AS host_id, hosts.name, hosts.tags,
            snapshots.connectivity, snapshots.agent_status, snapshots.version_compatible,
            snapshots.resource_summary, snapshots.container_health, snapshots.stack_health,
            snapshots.image_updates, snapshots.recovery_ready, snapshots.active_alerts,
            snapshots.latest_deployment_state, snapshots.observed_at
     FROM docker_hosts AS hosts
     LEFT JOIN LATERAL (
       SELECT * FROM fleet_host_snapshots
       WHERE host_id = hosts.id
       ORDER BY observed_at DESC, id DESC LIMIT 1
     ) AS snapshots ON true
     WHERE hosts.deleted_at IS NULL
       AND ($1::text IS NULL OR $1 = ANY(hosts.tags))
       AND ($2::text IS NULL OR COALESCE(snapshots.connectivity, 'unknown') = $2)
       AND ${scope.sql}
     ORDER BY hosts.name, hosts.id`,
    [filters.tag ?? null, filters.status ?? null, ...scope.params]
  );
  const generatedAt = new Date();
  const hosts = result.rows.map((row) => {
    const observedAt = row.observed_at ? new Date(row.observed_at) : new Date(0);
    const connectivity = row.connectivity ?? "unknown";
    return {
      hostId: row.host_id,
      name: row.name,
      tags: row.tags ?? [],
      connectivity,
      agentStatus: row.agent_status ?? null,
      versionCompatible: row.version_compatible ?? null,
      resources: Object.fromEntries(Object.entries(row.resource_summary ?? {}).map(([key, value]) => [key, Number(value)])),
      healthyContainers: Number(row.container_health?.healthy ?? 0),
      unhealthyContainers: Number(row.container_health?.unhealthy ?? 0),
      healthyStacks: Number(row.stack_health?.healthy ?? 0),
      unhealthyStacks: Number(row.stack_health?.unhealthy ?? 0),
      imageUpdates: Number(row.image_updates ?? 0),
      recoveryReady: Boolean(row.recovery_ready),
      activeAlerts: Number(row.active_alerts ?? 0),
      latestDeploymentState: row.latest_deployment_state ?? null,
      observedAt: observedAt.toISOString(),
      stale: connectivity === "stale" || generatedAt.getTime() - observedAt.getTime() > env.FLEET_STALE_AFTER_MS
    };
  });
  return fleetSummarySchema.parse({
    generatedAt: generatedAt.toISOString(),
    hosts,
    totals: {
      hosts: hosts.length,
      online: hosts.filter((host) => host.connectivity === "online").length,
      stale: hosts.filter((host) => host.connectivity === "stale" || host.stale).length,
      offline: hosts.filter((host) => host.connectivity === "offline").length,
      activeAlerts: hosts.reduce((sum, host) => sum + host.activeAlerts, 0)
    }
  });
}
