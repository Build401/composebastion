import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { composeArguments, redactSoakReport, validateSoakConfig, webhookFixture } from "./v13-soak-lib.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
};
const repositoryPath = (value, label) => {
  const resolved = path.resolve(repositoryRoot, value);
  if (resolved !== repositoryRoot && !resolved.startsWith(`${repositoryRoot}${path.sep}`)) {
    throw new Error(`${label} must remain inside the qualification checkout`);
  }
  return resolved;
};
const configPath = repositoryPath(argument("--config") ?? "test-results/qualification/v13-soak-config.json", "--config");
const reportPath = repositoryPath(argument("--report") ?? "test-results/qualification/v13-soak-report.json", "--report");
const durationHours = process.argv.includes("--once") ? 0 : Number(argument("--duration-hours") ?? 12);
const intervalSeconds = Number(argument("--interval-seconds") ?? 60);
if (!Number.isFinite(durationHours) || durationHours < 0 || durationHours > 168) throw new Error("--duration-hours must be between 0 and 168");
if (!Number.isInteger(intervalSeconds) || intervalSeconds < 5 || intervalSeconds > 3600) throw new Error("--interval-seconds must be between 5 and 3600");

const config = validateSoakConfig(JSON.parse(await readFile(configPath, "utf8")), { repositoryRoot });
const startedAt = new Date();
const deadline = startedAt.getTime() + durationHours * 60 * 60 * 1000;
const report = {
  version: 1,
  startedAt: startedAt.toISOString(),
  completedAt: null,
  requestedDurationHours: durationHours,
  intervalSeconds,
  status: "running",
  iterations: [],
  totals: { passed: 0, failed: 0 }
};

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const cookieHeader = (response) => response.headers.getSetCookie?.().map((value) => value.split(";", 1)[0]).join("; ")
  ?? response.headers.get("set-cookie")?.split(/,(?=[^;,]+=)/).map((value) => value.split(";", 1)[0]).join("; ")
  ?? "";

async function login() {
  const response = await fetch(`${config.baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: config.username, password: config.password })
  });
  if (!response.ok) throw new Error(`Login failed with HTTP ${response.status}`);
  const cookie = cookieHeader(response);
  if (!cookie) throw new Error("Login did not return a session cookie");
  return cookie;
}

let sessionCookie = await login();
async function api(route, options = {}) {
  let response = await fetch(`${config.baseUrl}${route}`, {
    ...options,
    headers: { cookie: sessionCookie, ...(options.headers ?? {}) }
  });
  if (response.status === 401) {
    sessionCookie = await login();
    response = await fetch(`${config.baseUrl}${route}`, { ...options, headers: { cookie: sessionCookie, ...(options.headers ?? {}) } });
  }
  return response;
}

async function json(response, label, accepted = [200]) {
  const body = await response.json().catch(() => ({}));
  if (!accepted.includes(response.status)) throw new Error(`${label} returned HTTP ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

function compose(action, service) {
  const args = composeArguments(config, action, service);
  const result = spawnSync("docker", args, { cwd: repositoryRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`docker ${args.join(" ")} failed: ${(result.stderr || result.stdout).trim()}`);
}

async function poll(label, check) {
  const timeoutAt = Date.now() + config.timeouts.recoverySeconds * 1000;
  let last = "condition not met";
  while (Date.now() < timeoutAt) {
    try {
      const result = await check();
      if (result === true) return;
      last = typeof result === "string" ? result : last;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await sleep(config.timeouts.pollSeconds * 1000);
  }
  throw new Error(`${label} did not recover within ${config.timeouts.recoverySeconds}s: ${last}`);
}

async function baseline() {
  await poll("manager readiness", async () => {
    const body = await json(await api("/api/health/ready"), "readiness");
    return body.ok === true && body.checks?.database?.ok === true && body.checks?.worker?.available === true
      ? true : JSON.stringify(body.checks ?? {});
  });
}

async function workerRestart() {
  compose("restart", config.docker.workerService);
  await baseline();
}

async function agentDisconnect() {
  compose("stop", config.docker.agentService);
  try {
    await poll("outbound agent disconnect", async () => {
      const body = await json(await api("/api/agents"), "agents");
      const status = body.agents?.find((agent) => agent.id === config.outboundAgent.id)?.status;
      return ["reconnecting", "offline"].includes(status) ? true : `status=${status ?? "missing"}`;
    });
  } finally {
    compose("start", config.docker.agentService);
  }
  await poll("outbound agent reconnect", async () => {
    const body = await json(await api("/api/agents"), "agents");
    const status = body.agents?.find((agent) => agent.id === config.outboundAgent.id)?.status;
    return status === "connected" ? true : `status=${status ?? "missing"}`;
  });
}

async function duplicateWebhook() {
  const deliveryId = randomUUID();
  const fixture = webhookFixture(config, deliveryId);
  const route = `/api/v1/webhooks/deployments/${config.webhook.sourceId}`;
  const first = await json(await fetch(`${config.baseUrl}${route}`, { method: "POST", headers: fixture.headers, body: fixture.body }), "first webhook", [200, 202]);
  const duplicate = await json(await fetch(`${config.baseUrl}${route}`, { method: "POST", headers: fixture.headers, body: fixture.body }), "duplicate webhook", [200]);
  if (duplicate.duplicate !== true || first.delivery?.id !== duplicate.delivery?.id) throw new Error("Duplicate webhook did not reconcile to the original delivery");
}

async function expiredToken() {
  const response = await fetch(`${config.baseUrl}/api/v1/fleet/summary`, { headers: { authorization: `Bearer ${config.expiredToken}` } });
  if (response.status !== 401) throw new Error(`Expired API token returned HTTP ${response.status}, expected 401`);
}

async function unhealthyContainer() {
  compose("stop", config.docker.unhealthyService);
  try {
    await json(await api(`/api/hosts/${config.outboundAgent.hostId}/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), "host sync", [200, 202]);
    await poll("unhealthy workload observation", async () => {
      const body = await json(await api("/api/v1/fleet/summary"), "fleet summary");
      const host = body.hosts?.find((item) => item.hostId === config.outboundAgent.hostId);
      return host && (host.unhealthyContainers > 0 || host.unhealthyStacks > 0) ? true : `host=${JSON.stringify(host ?? null)}`;
    });
  } finally {
    compose("start", config.docker.unhealthyService);
  }
  await json(await api(`/api/hosts/${config.outboundAgent.hostId}/sync`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), "host recovery sync", [200, 202]);
}

async function notificationFailure() {
  const response = await api(`/api/notification-channels/${config.notification.failingChannelId}/test`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (response.status < 400) throw new Error(`Failing notification channel returned HTTP ${response.status}, expected a retained failure`);
  const channels = await json(await api("/api/notification-channels"), "notification channels");
  const channel = channels.channels?.find((item) => item.id === config.notification.failingChannelId);
  if (channel?.lastTestStatus !== "failed") {
    throw new Error(`Failing notification channel did not retain failed test evidence (status=${channel?.lastTestStatus ?? "missing"})`);
  }
  const deliveries = await json(await api("/api/notification-deliveries?status=failed&limit=50"), "failed notification deliveries");
  if (!Array.isArray(deliveries.deliveries)) throw new Error("Failed notification history was not readable after the injected failure");
}

const scenarios = [
  ["baseline", baseline],
  ["worker_restart", workerRestart],
  ["agent_disconnect", agentDisconnect],
  ["duplicate_webhook", duplicateWebhook],
  ["expired_token", expiredToken],
  ["unhealthy_container", unhealthyContainer],
  ["notification_failure", notificationFailure]
];

async function writeReport() {
  const redacted = redactSoakReport(report, [config.password, config.expiredToken, config.webhook.secret, sessionCookie]);
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(redacted, null, 2)}\n`, { mode: 0o600 });
  await chmod(reportPath, 0o600);
}

try {
  do {
    const iteration = { startedAt: new Date().toISOString(), completedAt: null, scenarios: [] };
    report.iterations.push(iteration);
    for (const [name, run] of scenarios) {
      const item = { name, startedAt: new Date().toISOString(), completedAt: null, status: "running", error: null };
      iteration.scenarios.push(item);
      try {
        await run();
        item.status = "passed";
        report.totals.passed += 1;
      } catch (error) {
        item.status = "failed";
        item.error = error instanceof Error ? error.message : String(error);
        report.totals.failed += 1;
        throw error;
      } finally {
        item.completedAt = new Date().toISOString();
        await writeReport();
      }
    }
    iteration.completedAt = new Date().toISOString();
    if (durationHours === 0 || Date.now() >= deadline) break;
    await sleep(Math.min(intervalSeconds * 1000, Math.max(0, deadline - Date.now())));
  } while (Date.now() < deadline);
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  process.exitCode = 1;
  console.error(error instanceof Error ? error.message : error);
} finally {
  report.completedAt = new Date().toISOString();
  await writeReport();
  console.log(`V1.3 soak ${report.status}: ${reportPath}`);
}
