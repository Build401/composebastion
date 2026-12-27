import { appAccessInputSchema, containerEndpoints, logicalAppKey, resolveAppConnection, uiPreferencesSchema, type AppAccessInput, type AppEndpoint, type AuthPrincipal, type DockerApp, type ResourceSnapshot } from "@composebastion/shared";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db/pool.js";
import { effectiveHostRole, listAuthorizedHostIds, roleRank } from "./authorization.js";

export async function attachAppConnections(apps: DockerApp[], containers: ResourceSnapshot[], hosts: Array<{ id: string; hostname: string; browser_address?: string | null }>, hostIds: string[]) {
  const [settings, routes] = await Promise.all([
    query<any>("SELECT * FROM app_access_settings WHERE host_id = ANY($1::uuid[])", [hostIds]),
    query<any>("SELECT * FROM ingress_routes WHERE host_id = ANY($1::uuid[]) AND status IN ('active', 'warning') ORDER BY domain, path", [hostIds])
  ]);
  return apps.map((app) => {
    const members = containers.filter((container) => container.hostId === app.hostId && app.containerIds.includes(container.externalId));
    const host = hosts.find((host) => host.id === app.hostId);
    const accessKey = logicalAppKey(app.projectName ?? null, members[0]?.name ?? app.name, app.hostId);
    const endpoints = members.flatMap((member) => {
      const rawLabels = member.data.Labels;
      const labels = typeof rawLabels === "string" ? Object.fromEntries(rawLabels.split(",").map((value) => { const i = value.indexOf("="); return [value.slice(0, i).trim(), value.slice(i + 1)]; })) : rawLabels as Record<string, unknown> | undefined;
      const service = String(labels?.["com.docker.compose.service"] ?? member.name).replace(/^\//, "");
      return containerEndpoints({ hostname: host?.hostname ?? app.hostHostname, browserAddress: host?.browser_address }, member, service);
    });
    for (const route of routes.rows.filter((route) => route.host_id === app.hostId && route.stack_id === app.stackId)) {
      const url = `${route.tls_enabled ? "https" : "http"}://${route.domain}${route.path}`;
      endpoints.push({ id: `route:${route.id}`, address: url, url, protocol: route.tls_enabled ? "https" : "http", transport: "tcp", category: "managed_domain", source: "managed", serviceName: route.service_name, containerId: null, containerPort: route.target_port, hostPort: null, verified: false } satisfies AppEndpoint);
    }
    const saved = settings.rows.find((row) => row.host_id === app.hostId && row.access_key === accessKey);
    const parsed = appAccessInputSchema.safeParse(saved ? { preferredUrl: saved.preferred_url, endpointId: saved.endpoint_id, protocol: saved.protocol } : {});
    const observedAt = members.length ? members.map((member) => member.updatedAt).sort()[0]! : null;
    const healthIssue = members.find((member) => /unhealthy|restarting/i.test(String(member.data.Status ?? member.data.State ?? "")));
    return { ...app, healthIssue: healthIssue ? `Container ${healthIssue.name} is unhealthy or restarting` : null, accessKey, containerCount: members.length, observedAt, connection: resolveAppConnection([...new Map(endpoints.map((endpoint) => [endpoint.id, endpoint])).values()], parsed.success ? parsed.data : undefined) };
  });
}

async function appForPrincipal(appId: string, principal: AuthPrincipal) {
  const { listApps } = await import("./apps.js");
  const app = (await listApps(undefined, principal)).find((app) => app.id === appId || app.accessKey === appId);
  if (!app?.accessKey) throw Object.assign(new Error("App not found"), { statusCode: 404 });
  return app as DockerApp & { accessKey: string };
}
async function checkHost(client: PoolClient, hostId: string, principal: AuthPrincipal, minimum: "viewer" | "operator") {
  const hosts = await client.query<{ id: string; tags: string[] }>("SELECT id, tags FROM docker_hosts WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [hostId]);
  const role = hosts.rows[0] ? effectiveHostRole(principal, hosts.rows[0]) : null;
  if (!role || roleRank[role] < roleRank[minimum]) throw Object.assign(new Error("App access denied"), { statusCode: 403 });
}
export async function saveAppAccess(appId: string, principal: AuthPrincipal, input: AppAccessInput, onSaved: (client: PoolClient, app: DockerApp) => Promise<void>) {
  const app = await appForPrincipal(appId, principal);
  if (input.endpointId) {
    const endpoint = app.connection?.endpoints.find((endpoint) => endpoint.id === input.endpointId);
    if (!endpoint || endpoint.transport !== "tcp" || endpoint.category === "internal" || endpoint.category === "loopback" || endpoint.source === "saved") throw Object.assign(new Error("Choose an available published TCP or domain endpoint"), { statusCode: 400 });
  }
  await withTransaction(async (client) => {
    await checkHost(client, app.hostId, principal, "operator");
    await client.query(`INSERT INTO app_access_settings (host_id, access_key, preferred_url, endpoint_id, protocol)
      VALUES ($1, $2, $3, $4, $5) ON CONFLICT (host_id, access_key) DO UPDATE SET
      preferred_url = EXCLUDED.preferred_url, endpoint_id = EXCLUDED.endpoint_id, protocol = EXCLUDED.protocol, updated_at = now()`,
    [app.hostId, app.accessKey, input.preferredUrl, input.endpointId, input.protocol]);
    await onSaved(client, app);
  });
  return { connection: resolveAppConnection(app.connection?.endpoints.filter((endpoint) => endpoint.source !== "saved") ?? [], input) };
}
export async function getAppPreferences(userId: string, principal: AuthPrincipal) {
  const { listApps } = await import("./apps.js");
  const apps = await listApps(undefined, principal);
  const keys = new Set(apps.map((app) => `${app.hostId}|${app.accessKey}`));
  const ids = await listAuthorizedHostIds(principal);
  const result = await query<any>("SELECT * FROM app_preferences WHERE user_id = $1 AND host_id = ANY($2::uuid[])", [userId, ids]);
  return result.rows.filter((row) => keys.has(`${row.host_id}|${row.access_key}`)).map((row) => ({ hostId: row.host_id, accessKey: row.access_key, pinned: row.pinned, lastOpenedAt: row.last_opened_at ? new Date(row.last_opened_at).toISOString() : null }));
}
export async function saveAppPreference(userId: string, principal: AuthPrincipal, appId: string, input: { pinned?: boolean; opened?: true }) {
  const app = await appForPrincipal(appId, principal);
  return withTransaction(async (client) => {
    await checkHost(client, app.hostId, principal, "viewer");
    const result = await client.query<any>(`INSERT INTO app_preferences (user_id, host_id, access_key, pinned, last_opened_at)
      VALUES ($1, $2, $3, COALESCE($4::boolean, false), CASE WHEN $5::boolean THEN now() END)
      ON CONFLICT (user_id, host_id, access_key) DO UPDATE SET
      pinned = COALESCE($4::boolean, app_preferences.pinned),
      last_opened_at = CASE WHEN $5::boolean THEN now() ELSE app_preferences.last_opened_at END RETURNING *`,
    [userId, app.hostId, app.accessKey, input.pinned ?? null, input.opened ?? false]);
    const row = result.rows[0];
    return { hostId: app.hostId, accessKey: app.accessKey, pinned: row.pinned, lastOpenedAt: row.last_opened_at ? new Date(row.last_opened_at).toISOString() : null };
  });
}
export async function getUiPreferences(userId: string, principal: AuthPrincipal) {
  const rows = await query<{ preferences: unknown }>("SELECT preferences FROM user_ui_preferences WHERE user_id = $1", [userId]);
  const parsed = uiPreferencesSchema.safeParse(rows.rows[0]?.preferences ?? {});
  const preferences = parsed.success ? parsed.data : uiPreferencesSchema.parse({});
  const ids = new Set(await listAuthorizedHostIds(principal));
  return { ...preferences, selectedHostId: preferences.selectedHostId && ids.has(preferences.selectedHostId) ? preferences.selectedHostId : null, customHostIds: preferences.customHostIds.filter((id) => ids.has(id)) };
}
export async function saveUiPreferences(userId: string, principal: AuthPrincipal, input: unknown) {
  const preferences = uiPreferencesSchema.parse(input);
  const ids = new Set(await listAuthorizedHostIds(principal));
  if ((preferences.selectedHostId && !ids.has(preferences.selectedHostId)) || preferences.customHostIds.some((id) => !ids.has(id))) throw Object.assign(new Error("Host access denied"), { statusCode: 403 });
  await query("INSERT INTO user_ui_preferences (user_id, preferences) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET preferences = EXCLUDED.preferences", [userId, JSON.stringify(preferences)]);
  return preferences;
}
