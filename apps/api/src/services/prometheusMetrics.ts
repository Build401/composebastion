import { query } from "../db/pool.js";
import { APP_VERSION } from "./version.js";

let apiRequests = 0;
let apiErrors = 0;
let apiDurationMs = 0;
const startedAt = Date.now();

export function recordApiRequest(statusCode: number, durationMs: number) {
  apiRequests += 1;
  apiDurationMs += Math.max(0, durationMs);
  if (statusCode >= 500) apiErrors += 1;
}

function metric(name: string, help: string, type: "counter" | "gauge", value: number, labels?: Record<string, string>) {
  const renderedLabels = labels
    ? `{${Object.entries(labels).map(([key, item]) => `${key}="${item.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`).join(",")}}`
    : "";
  return `# HELP ${name} ${help}\n# TYPE ${name} ${type}\n${name}${renderedLabels} ${Number.isFinite(value) ? value : 0}`;
}

function metricFamily(name: string, help: string, samples: Array<{ value: number; labels: Record<string, string> }>) {
  const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`];
  for (const sample of samples) lines.push(metric(name, help, "gauge", sample.value, sample.labels).split("\n").at(-1)!);
  return lines.join("\n");
}

async function scalar(sql: string) {
  const result = await query<{ value: string }>(sql);
  return Number(result.rows[0]?.value ?? 0);
}

export async function renderPrometheusMetrics() {
  const [
    hosts,
    workers,
    queuedJobs,
    runningJobs,
    failedJobs,
    activeDeployments,
    failedDeployments,
    completedRecoveryPoints,
    failedRecoveryPoints,
    staleFleetSnapshots,
    pendingNotifications,
    failedNotifications,
    connectedAgents
  ] = await Promise.all([
    scalar("SELECT count(*)::text AS value FROM docker_hosts"),
    scalar("SELECT count(*)::text AS value FROM worker_instances WHERE status = 'active' AND last_heartbeat_at > now() - interval '30 seconds'"),
    scalar("SELECT count(*)::text AS value FROM operation_jobs WHERE status = 'queued'"),
    scalar("SELECT count(*)::text AS value FROM operation_jobs WHERE status = 'running'"),
    scalar("SELECT count(*)::text AS value FROM operation_jobs WHERE status = 'failed'"),
    scalar("SELECT count(*)::text AS value FROM deployment_runs WHERE state IN ('planned','awaiting_approval','preparing','deploying','verifying','rolling_back')"),
    scalar("SELECT count(*)::text AS value FROM deployment_runs WHERE state IN ('failed','rollback_failed')"),
    scalar("SELECT count(*)::text AS value FROM recovery_points WHERE status = 'completed'"),
    scalar("SELECT count(*)::text AS value FROM recovery_points WHERE status IN ('failed','partial')"),
    scalar("SELECT count(*)::text AS value FROM fleet_host_snapshots WHERE observed_at < now() - interval '2 minutes'"),
    scalar("SELECT count(*)::text AS value FROM notification_deliveries WHERE status IN ('pending','delivering')"),
    scalar("SELECT count(*)::text AS value FROM notification_deliveries WHERE status = 'failed'"),
    scalar("SELECT count(*)::text AS value FROM outbound_agents WHERE status = 'connected'")
  ]);

  return [
    metric("composebastion_manager_info", "ComposeBastion manager version.", "gauge", 1, { version: APP_VERSION }),
    metric("composebastion_manager_uptime_seconds", "Manager process uptime in seconds.", "gauge", (Date.now() - startedAt) / 1000),
    metric("composebastion_api_requests_total", "API responses served by this manager process.", "counter", apiRequests),
    metric("composebastion_api_errors_total", "API 5xx responses served by this manager process.", "counter", apiErrors),
    metric("composebastion_api_request_duration_milliseconds_sum", "Cumulative API response duration.", "counter", apiDurationMs),
    metric("composebastion_hosts", "Configured Docker hosts.", "gauge", hosts),
    metric("composebastion_workers_active", "Workers with a recent heartbeat.", "gauge", workers),
    metricFamily("composebastion_jobs", "Operation jobs by state.", [
      { value: queuedJobs, labels: { state: "queued" } },
      { value: runningJobs, labels: { state: "running" } },
      { value: failedJobs, labels: { state: "failed" } }
    ]),
    metric("composebastion_deployments_active", "Active Safe Deploy runs.", "gauge", activeDeployments),
    metric("composebastion_deployments_failed", "Failed or rollback-failed Safe Deploy runs.", "gauge", failedDeployments),
    metricFamily("composebastion_recovery_points", "Recovery points by outcome.", [
      { value: completedRecoveryPoints, labels: { state: "completed" } },
      { value: failedRecoveryPoints, labels: { state: "failed_or_partial" } }
    ]),
    metric("composebastion_fleet_snapshots_stale", "Fleet snapshots older than two minutes.", "gauge", staleFleetSnapshots),
    metricFamily("composebastion_notification_deliveries", "Notification deliveries by state.", [
      { value: pendingNotifications, labels: { state: "pending" } },
      { value: failedNotifications, labels: { state: "failed" } }
    ]),
    metric("composebastion_agents_connected", "Connected outbound agents.", "gauge", connectedAgents)
  ].join("\n") + "\n";
}
