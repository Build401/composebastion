import { randomUUID } from "node:crypto";
import type { AuthPrincipal } from "@composebastion/shared";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate.js";
import { pool } from "../../src/db/pool.js";
import { getFleetSummary } from "../../src/services/fleet.js";
import { listHosts } from "../../src/services/hosts.js";
import { listJobs } from "../../src/services/jobs.js";
import { replaceUserAccessGrants } from "../../src/services/accessGrants.js";

const integrationEnabled = process.env.COMPOSEBASTION_INTEGRATION === "1";

describe.skipIf(!integrationEnabled)("scoped authorization database enforcement", () => {
  const userIds = new Set<string>();
  const hostIds = new Set<string>();

  beforeAll(async () => {
    await runMigrations();
  });

  afterEach(async () => {
    if (hostIds.size) await pool.query("DELETE FROM docker_hosts WHERE id = ANY($1::uuid[])", [[...hostIds]]);
    if (userIds.size) await pool.query("DELETE FROM admin_users WHERE id = ANY($1::uuid[])", [[...userIds]]);
    hostIds.clear();
    userIds.clear();
  });

  it("filters host, fleet, and job queries by host ID and dynamic tag grants", async () => {
    const userId = randomUUID();
    const productionHostId = randomUUID();
    const explicitHostId = randomUUID();
    const deniedHostId = randomUUID();
    userIds.add(userId);
    [productionHostId, explicitHostId, deniedHostId].forEach((id) => hostIds.add(id));
    await pool.query(
      `INSERT INTO admin_users (id, email, password_hash, role)
       VALUES ($1, $2, 'not-a-login-password', 'operator')`,
      [userId, `${userId}@example.test`]
    );
    for (const [id, name, tag] of [
      [productionHostId, "Production host", "production"],
      [explicitHostId, "Explicit host", "test"],
      [deniedHostId, "Denied host", "test"]
    ] as const) {
      await pool.query(
        `INSERT INTO docker_hosts (id, name, hostname, port, username, ssh_key_encrypted, tags)
         VALUES ($1, $2, $3, 22, 'docker', 'encrypted-placeholder', ARRAY[$4])`,
        [id, name, `${id}.example.test`, tag]
      );
      await pool.query(
        `INSERT INTO operation_jobs (id, type, status, host_id, payload)
         VALUES ($1, 'host.check', 'completed', $2, '{}')`,
        [randomUUID(), id]
      );
    }
    const principal: AuthPrincipal = {
      id: userId,
      type: "user",
      displayName: "Scoped operator",
      maximumRole: "operator",
      grants: [
        { id: randomUUID(), role: "operator", scopeType: "host_tag", scopeId: "production" },
        { id: randomUUID(), role: "viewer", scopeType: "host", scopeId: explicitHostId }
      ]
    };

    expect((await listHosts(false, principal)).map((host) => host.id).sort()).toEqual([explicitHostId, productionHostId].sort());
    expect((await getFleetSummary({}, principal)).hosts.map((host) => host.hostId).sort()).toEqual([explicitHostId, productionHostId].sort());
    expect((await listJobs({ limit: 100, offset: 0 }, principal)).items.map((job) => job.hostId).sort()).toEqual([explicitHostId, productionHostId].sort());
  });

  it("rejects persisted grants above a user's maximum role", async () => {
    const userId = randomUUID();
    userIds.add(userId);
    await pool.query(
      `INSERT INTO admin_users (id, email, password_hash, role)
       VALUES ($1, $2, 'not-a-login-password', 'operator')`,
      [userId, `${userId}@example.test`]
    );
    await expect(pool.query(
      `INSERT INTO access_grants (id, user_id, role, scope_type)
       VALUES ($1, $2, 'admin', 'global')`,
      [randomUUID(), userId]
    )).rejects.toMatchObject({ code: "23514" });
  });

  it("atomically replaces user grants and revokes existing browser sessions", async () => {
    const userId = randomUUID();
    const hostId = randomUUID();
    userIds.add(userId);
    hostIds.add(hostId);
    await pool.query(
      `INSERT INTO admin_users (id, email, password_hash, role)
       VALUES ($1, $2, 'not-a-login-password', 'operator')`,
      [userId, `${userId}@example.test`]
    );
    await pool.query(
      `INSERT INTO docker_hosts (id, name, hostname, port, username, ssh_key_encrypted, tags)
       VALUES ($1, 'Scoped host', $2, 22, 'docker', 'encrypted-placeholder', ARRAY['edge'])`,
      [hostId, `${hostId}.example.test`]
    );
    await pool.query(
      `INSERT INTO access_grants (id, user_id, role, scope_type)
       VALUES ($1, $2, 'viewer', 'global')`,
      [randomUUID(), userId]
    );
    await pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [randomUUID(), userId, randomUUID()]
    );

    const grants = await replaceUserAccessGrants(userId, { grants: [
      { role: "operator", scopeType: "host_tag", scopeId: "edge" },
      { role: "viewer", scopeType: "host", scopeId: hostId }
    ] }, null);

    expect(grants).toHaveLength(2);
    expect(grants?.map(({ role, scopeType, scopeId }) => ({ role, scopeType, scopeId }))).toEqual(expect.arrayContaining([
      { role: "operator", scopeType: "host_tag", scopeId: "edge" },
      { role: "viewer", scopeType: "host", scopeId: hostId }
    ]));
    expect(Number((await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM sessions WHERE user_id = $1", [userId])).rows[0]?.count)).toBe(0);
  });
});
