import { readFileSync } from "node:fs";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { ZodError } from "zod";
import { registerAppExperienceRoutes } from "../../src/routes/appExperience.js";
import { createSession } from "../../src/services/auth.js";
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AuthPrincipal } from "@composebastion/shared";
import { appAccessInputSchema } from "@composebastion/shared";
import { runMigrations } from "../../src/db/migrate.js";
import { pool } from "../../src/db/pool.js";
import { listApps, renameApp } from "../../src/services/apps.js";
import { getAppPreferences, getUiPreferences, saveAppAccess, saveAppPreference, saveUiPreferences } from "../../src/services/appAccess.js";
import { fleetResourceQuerySchema, listFleetResources, listUnresolvedOperations, searchInventory, searchQuerySchema } from "../../src/services/appInventory.js";
import { decryptConfigPayload, encryptConfigPayload, encryptSecret } from "../../src/services/crypto.js";
import { exportConfigBackup, importConfigBackup } from "../../src/services/configBackup.js";

const hostIds: string[] = [];
const userIds: string[] = [];
const jobIds: string[] = [];
const globalPrincipal = (id: string): AuthPrincipal => ({ id, type: "user", displayName: "Test owner", maximumRole: "owner", grants: [{ id: randomUUID(), role: "owner", scopeType: "global", scopeId: null }] });
async function user() {
  const id = randomUUID(); userIds.push(id);
  await pool.query("INSERT INTO admin_users (id,email,password_hash,role) VALUES ($1,$2,'test','owner')", [id, `${id}@example.test`]);
  return id;
}
async function container(hostId: string, name = "web", project?: string) {
  const id = randomUUID();
  await pool.query("INSERT INTO resource_snapshots (id,host_id,kind,external_id,name,data) VALUES ($1,$2,'container',$5,$3,$4)", [id, hostId, name, JSON.stringify({ Names: name, Image: "nginx:alpine", State: "running", Ports: "0.0.0.0:8080->80/tcp", Env: ["PRIVATE=value"], Labels: { secret: "redacted", ...(project ? { "com.docker.compose.project": project, "com.docker.compose.service": name } : {}) } }), id]);
  return id;
}
async function setup() {
  const userId = await user();
  const ids = [randomUUID(), randomUUID()]; hostIds.push(...ids);
  for (const [i, id] of ids.entries()) {
    await pool.query("INSERT INTO docker_hosts (id,name,hostname,username,ssh_key_encrypted,ssh_auth_type,ssh_password_encrypted,browser_address) VALUES ($1,$2,$5,'docker','','password',$3,$4)", [id, `Test host ${i}`, encryptSecret("test-password"), `192.168.1.${20 + i}`, `ssh-${i}.test`]);
    await container(id);
  }
  return { userId, ids, principal: globalPrincipal(userId) };
}

describe.skipIf(process.env.COMPOSEBASTION_INTEGRATION !== "1")("apps-first durable data and authorization", () => {
  beforeAll(async () => { await runMigrations(); });
  afterEach(async () => {
    await pool.query("DELETE FROM operation_jobs WHERE id = ANY($1::uuid[])", [jobIds.splice(0)]);
    await pool.query("DELETE FROM audit_events WHERE user_id = ANY($1::uuid[])", [userIds]);
    await pool.query("DELETE FROM docker_hosts WHERE id = ANY($1::uuid[])", [hostIds.splice(0)]);
    await pool.query("DELETE FROM admin_users WHERE id = ANY($1::uuid[])", [userIds.splice(0)]);
  });
  it("adds the schema to an existing installation without changing host data and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const schema = `apps_upgrade_${randomUUID().replaceAll("-", "")}`;
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET LOCAL search_path TO "${schema}", public`);
      await client.query("CREATE TABLE docker_hosts (id uuid PRIMARY KEY, hostname text NOT NULL); CREATE TABLE admin_users (id uuid PRIMARY KEY)");
      const hostId = randomUUID();
      await client.query("INSERT INTO docker_hosts (id, hostname) VALUES ($1, 'existing-lan-host')", [hostId]);
      const migration = readFileSync(new URL("../../../../infra/postgres/046_app_access_preferences.sql", import.meta.url), "utf8");
      await client.query(migration);
      await client.query(migration);
      expect((await client.query("SELECT id, hostname, browser_address FROM docker_hosts")).rows).toEqual([{ id: hostId, hostname: "existing-lan-host", browser_address: null }]);
      await client.query("INSERT INTO app_access_settings (host_id, access_key, preferred_url) VALUES ($1, $2, 'http://existing-lan-host:8080')", [hostId, `container:${hostId}:web`]);
      expect((await client.query("SELECT * FROM app_access_settings")).rowCount).toBe(1);
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it("preserves URLs, endpoint choices, and pins through same-name recreation", async () => {
    const { userId, principal, ids } = await setup();
    const app = (await listApps(ids[0], principal))[0]!;
    await saveAppAccess(app.id, principal, appAccessInputSchema.parse({ preferredUrl: "https://apps.example.test/path?q=one", endpointId: app.connection!.endpoints[0]!.id, protocol: "https" }), async () => {});
    await saveAppPreference(userId, principal, app.id, { pinned: true, opened: true });
    await pool.query("DELETE FROM resource_snapshots WHERE host_id=$1", [ids[0]]);
    await container(ids[0]!);
    const recreated = (await listApps(ids[0], principal))[0]!;
    expect(recreated.id).not.toBe(app.id);
    expect(recreated.accessKey).toBe(app.accessKey);
    expect(recreated.connection!.primary!.url).toBe("https://apps.example.test/path?q=one");
    expect(recreated.connection!.settings.endpointId).toBe(app.connection!.endpoints[0]!.id);
    expect(await getAppPreferences(userId, principal)).toEqual([expect.objectContaining({ hostId: ids[0], pinned: true, lastOpenedAt: expect.any(String) })]);
  });
  it("groups discovered Compose projects before stack reconciliation", async () => {
    const { ids, principal } = await setup();
    await pool.query("DELETE FROM resource_snapshots WHERE host_id=$1", [ids[0]]);
    await container(ids[0]!, "web", "discovered"); await container(ids[0]!, "db", "discovered");
    const apps = await listApps(ids[0], principal);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ projectName: "discovered", accessKey: `compose:${ids[0]}:discovered`, containerCount: 2 });
    expect([...new Set(apps[0]!.connection!.endpoints.map((endpoint) => endpoint.serviceName))].sort()).toEqual(["db", "web"]);
    await renameApp(apps[0]!.id, { name: "Friendly project" });
    expect((await listApps(ids[0], principal))[0]).toMatchObject({ name: "Friendly project", accessKey: `compose:${ids[0]}:discovered` });
  });
  it("filters catalog, inventory, search, and writes by host grants and redacts data", async () => {
    const { userId, ids, principal } = await setup();
    const viewer: AuthPrincipal = { id: userId, type: "user", displayName: "Scoped viewer", maximumRole: "viewer", grants: [{ id: randomUUID(), role: "viewer", scopeType: "host", scopeId: ids[0]! }] };
    const apps = await listApps(undefined, viewer);
    expect(apps).toHaveLength(1);
    const inventory = await listFleetResources(fleetResourceQuerySchema.parse({ hostIds: ids.join(",") }), viewer);
    expect(inventory.total).toBe(1);
    expect(inventory.resources[0]!.data.Env).toBeUndefined();
    expect(inventory.resources[0]!.data.Labels).toBeUndefined();
    const search = await searchInventory(searchQuerySchema.parse({ q: "192.168.1.20" }), viewer);
    expect(search.results).toContainEqual(expect.objectContaining({ kind: "app", hostId: ids[0] }));
    expect(search.results.every((result) => result.hostId === ids[0])).toBe(true);
    expect((await searchInventory(searchQuerySchema.parse({ q: "192.168.1.21" }), viewer)).results).toEqual([]);
    await expect(saveAppAccess(apps[0]!.id, viewer, appAccessInputSchema.parse({ preferredUrl: "http://example.test" }), async () => {})).rejects.toMatchObject({ statusCode: 403 });
    const hidden = (await listApps(ids[1], principal))[0]!;
    await expect(saveAppPreference(userId, viewer, hidden.id, { pinned: true })).rejects.toMatchObject({ statusCode: 404 });
  });
  it("isolates account data and omits absent apps while keeping their settings", async () => {
    const { userId, ids, principal } = await setup(); const second = await user();
    const app = (await listApps(ids[0], principal))[0]!;
    await saveAppPreference(userId, principal, app.id, { pinned: true });
    expect(await getAppPreferences(second, globalPrincipal(second))).toEqual([]);
    await saveUiPreferences(userId, principal, { layout: "list", hostScope: "custom", customHostIds: [ids[0]] });
    expect((await getUiPreferences(userId, principal)).layout).toBe("list");
    expect((await getUiPreferences(second, globalPrincipal(second))).layout).toBe("cards");
    const scoped: AuthPrincipal = { ...principal, maximumRole: "viewer", grants: [{ id: randomUUID(), role: "viewer", scopeType: "host", scopeId: ids[0]! }] };
    await expect(saveUiPreferences(userId, scoped, { selectedHostId: ids[1] })).rejects.toMatchObject({ statusCode: 403 });
    await pool.query("DELETE FROM resource_snapshots WHERE host_id=$1", [ids[0]]);
    expect(await getAppPreferences(userId, principal)).toEqual([]);
    expect((await pool.query("SELECT * FROM app_preferences WHERE user_id=$1", [userId])).rowCount).toBe(1);
  });
  it("rolls back access edits when audit writing fails and rejects stale endpoints", async () => {
    const { ids, principal } = await setup(); const app = (await listApps(ids[0], principal))[0]!;
    await expect(saveAppAccess(app.id, principal, appAccessInputSchema.parse({ preferredUrl: "https://example.test" }), async () => { throw new Error("audit unavailable"); })).rejects.toThrow("audit unavailable");
    expect((await pool.query("SELECT * FROM app_access_settings WHERE host_id=$1", [ids[0]])).rowCount).toBe(0);
    await expect(saveAppAccess(app.id, principal, appAccessInputSchema.parse({ endpointId: "missing" }), async () => {})).rejects.toMatchObject({ statusCode: 400 });
  });
  it("paginates with stable totals and observation times", async () => {
    const { ids, principal } = await setup();
    const first = await listFleetResources(fleetResourceQuerySchema.parse({ hostIds: ids.join(","), limit: 1 }), principal);
    const second = await listFleetResources(fleetResourceQuerySchema.parse({ hostIds: ids.join(","), limit: 1, offset: first.nextOffset }), principal);
    expect(first.total).toBe(2); expect(first.observedAt).toEqual(expect.any(String));
    expect(second.nextOffset).toBeNull(); expect(second.total).toBe(2);
    expect(second.resources[0]!.id).not.toBe(first.resources[0]!.id);
  });
  it("finds older unresolved failures, clears them after success, preserves ambiguity, and filters grants", async () => {
    const { ids, principal } = await setup();
    const insert = async (hostId: string, status: "completed" | "failed", target: string, when: string, error: string | null = null) => {
      const id = randomUUID(); jobIds.push(id);
      await pool.query("INSERT INTO operation_jobs (id,host_id,type,status,payload,created_at,error) VALUES ($1,$2,'container.restart',$3,$4,$5,$6)", [id, hostId, status, JSON.stringify({ containerId: target }), when, error]);
      return id;
    };
    const oldFailure = await insert(ids[0]!, "failed", "old-target", "2026-01-01T00:00:00Z", "Connection failed");
    for (let i = 0; i < 85; i++) await insert(ids[0]!, "completed", `other-${i}`, "2026-02-01T00:00:00Z");
    const ambiguous = await insert(ids[0]!, "failed", "ambiguous", "2026-01-01T00:00:00Z", "REMOTE_OUTCOME_UNKNOWN");
    await insert(ids[0]!, "completed", "ambiguous", "2026-02-01T00:00:00Z");
    await insert(ids[1]!, "failed", "hidden", "2026-02-01T00:00:00Z", "Private diagnostic");
    expect((await listUnresolvedOperations(principal, [ids[0]!])).map((job) => job.id).sort()).toEqual([oldFailure, ambiguous].sort());
    await insert(ids[0]!, "completed", "old-target", "2026-03-01T00:00:00Z");
    expect((await listUnresolvedOperations(principal, [ids[0]!])).map((job) => job.id)).toEqual([ambiguous]);
    const viewer: AuthPrincipal = { ...principal, maximumRole: "viewer", grants: [{ id: randomUUID(), role: "viewer", scopeType: "host", scopeId: ids[0]! }] };
    const visible = await listUnresolvedOperations(viewer);
    expect(visible).toEqual([expect.objectContaining({ id: ambiguous, error: "Operation failed; details require operator access." })]);
  });
  it("serves authenticated API requests, validates inputs, audits edits, and rechecks changed grants", async () => {
    const { userId, ids, principal } = await setup();
    await pool.query("INSERT INTO access_grants (id,user_id,role,scope_type) VALUES ($1,$2,'owner','global')", [randomUUID(), userId]);
    const session = await createSession(userId);
    const server = Fastify();
    await server.register(cookie);
    server.setErrorHandler((error, _request, reply) => reply.code(error instanceof ZodError ? 400 : Number((error as any).statusCode ?? 500)).send({ error: error.message }));
    await registerAppExperienceRoutes(server);
    const headers = { cookie: `cb_session=${session.token}` };
    const app = (await listApps(ids[0], principal))[0]!;
    try {
      expect((await server.inject({ method: "GET", url: "/api/me/ui-preferences" })).statusCode).toBe(401);
      expect((await server.inject({ method: "PUT", url: `/api/apps/${app.id}/access`, headers, payload: { preferredUrl: "https://user:password@app.test" } })).statusCode).toBe(400);
      const edited = await server.inject({ method: "PUT", url: `/api/apps/${app.id}/access`, headers, payload: { preferredUrl: "https://web.test/path?kept=yes" } });
      expect(edited.statusCode).toBe(200);
      expect(edited.json().connection.primary.url).toBe("https://web.test/path?kept=yes");
      const audit = await pool.query("SELECT action,details FROM audit_events WHERE user_id=$1", [userId]);
      expect(audit.rows).toEqual([expect.objectContaining({ action: "app.access_update", details: { accessKey: app.accessKey } })]);
      expect((await server.inject({ method: "PUT", url: `/api/me/app-preferences/${app.id}`, headers, payload: { pinned: true } })).statusCode).toBe(200);
      expect((await server.inject({ method: "GET", url: "/api/me/app-preferences", headers })).json().preferences[0].pinned).toBe(true);
      expect((await server.inject({ method: "GET", url: "/api/fleet/resources?limit=1", headers })).json().total).toBe(2);
      expect((await server.inject({ method: "GET", url: "/api/fleet/resources?limit=0", headers })).statusCode).toBe(400);
      await pool.query("DELETE FROM access_grants WHERE user_id=$1", [userId]);
      await pool.query("INSERT INTO access_grants (id,user_id,role,scope_type,host_id) VALUES ($1,$2,'viewer','host',$3)", [randomUUID(), userId, ids[1]]);
      expect((await server.inject({ method: "GET", url: "/api/fleet/resources", headers })).json().total).toBe(1);
      expect((await server.inject({ method: "GET", url: "/api/me/app-preferences", headers })).json().preferences).toEqual([]);
      expect((await server.inject({ method: "PUT", url: `/api/apps/${app.id}/access`, headers, payload: { preferredUrl: "https://other.test" } })).statusCode).toBe(403);
      const visible = (await listApps(ids[1], principal))[0]!;
      expect((await server.inject({ method: "PUT", url: `/api/apps/${visible.id}/access`, headers, payload: { preferredUrl: "https://other.test" } })).statusCode).toBe(403);
      expect((await server.inject({ method: "PUT", url: "/api/me/ui-preferences", headers, payload: { layout: "list", hostScope: "selected", selectedHostId: ids[1] } })).statusCode).toBe(200);
      expect((await server.inject({ method: "GET", url: "/api/me/ui-preferences", headers })).json().preferences.layout).toBe("list");
      expect((await server.inject({ method: "GET", url: "/api/search?q=web", headers })).json().results.every((result: any) => result.hostId === ids[1])).toBe(true);
    } finally { await server.close(); }
  });
  it("exports/imports shared settings and browser addresses and accepts older backups", async () => {
    const { ids, principal } = await setup(); const app = (await listApps(ids[0], principal))[0]!;
    await saveAppAccess(app.id, principal, appAccessInputSchema.parse({ preferredUrl: "https://example.test/kept?q=yes" }), async () => {});
    const passphrase = "apps-first-test-passphrase";
    const backup = await exportConfigBackup(passphrase);
    const payload = decryptConfigPayload<any>(backup, passphrase);
    expect(payload.hosts.find((host: any) => host.id === ids[0]).browserAddress).toBe("192.168.1.20");
    expect(payload.appAccessSettings).toContainEqual(expect.objectContaining({ hostId: ids[0], preferredUrl: "https://example.test/kept?q=yes" }));
    await pool.query("DELETE FROM app_access_settings WHERE host_id=$1", [ids[0]]);
    await pool.query("UPDATE docker_hosts SET browser_address=NULL WHERE id=$1", [ids[0]]);
    await importConfigBackup(backup, passphrase);
    expect((await listApps(ids[0], principal))[0]!.connection!.primary!.url).toBe("https://example.test/kept?q=yes");
    delete payload.appAccessSettings;
    for (const host of payload.hosts) delete host.browserAddress;
    await expect(importConfigBackup(encryptConfigPayload(payload, passphrase), passphrase)).resolves.toBeDefined();
  });
});
