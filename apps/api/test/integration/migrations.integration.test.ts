import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../src/config/env.js";
import { runMigrations } from "../../src/db/migrate.js";
import { pool } from "../../src/db/pool.js";

const { Pool } = pg;
const integrationEnabled = process.env.COMPOSEBASTION_INTEGRATION === "1";

describe.skipIf(!integrationEnabled)("migration bootstrap concurrency", () => {
  let schema: string | undefined;
  let runnerPools: Array<InstanceType<typeof Pool>> = [];

  afterEach(async () => {
    await Promise.allSettled(runnerPools.map((runnerPool) => runnerPool.end()));
    runnerPools = [];
    if (schema) {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      schema = undefined;
    }
  });

  it("serializes two fresh migration runners before creating the ledger", async () => {
    schema = `migration_bootstrap_${randomUUID().replaceAll("-", "")}`;
    await pool.query(`CREATE SCHEMA ${schema}`);

    runnerPools = [
      new Pool({ connectionString: env.DATABASE_URL, options: `-c search_path=${schema}`, max: 1 }),
      new Pool({ connectionString: env.DATABASE_URL, options: `-c search_path=${schema}`, max: 1 })
    ];

    await Promise.all(runnerPools.map((runnerPool) => runMigrations(runnerPool)));

    const applied = await runnerPools[0]!.query<{ version: string }>(
      "SELECT version FROM schema_migrations ORDER BY version"
    );
    const expectedVersions = (await readdir(new URL("../../../../infra/postgres/", import.meta.url)))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    expect(applied.rows.map((row) => row.version)).toEqual(expectedVersions);
    await expect(runnerPools[1]!.query("SELECT 1 FROM worker_instances LIMIT 1")).resolves.toBeDefined();
  });

  it("upgrades a populated 1.2.1 schema through every reserved 1.3 migration", async () => {
    schema = `migration_upgrade_${randomUUID().replaceAll("-", "")}`;
    await pool.query(`CREATE SCHEMA ${schema}`);
    const upgradePool = new Pool({ connectionString: env.DATABASE_URL, options: `-c search_path=${schema}`, max: 1 });
    runnerPools = [upgradePool];
    const client = await upgradePool.connect();
    try {
      await client.query(`CREATE TABLE schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      const legacyFiles = (await readdir(new URL("../../../../infra/postgres/", import.meta.url)))
        .filter((file) => file.endsWith(".sql") && Number(file.slice(0, 3)) <= 38)
        .sort();
      for (const file of legacyFiles) {
        await client.query("BEGIN");
        try {
          await client.query(await readFile(new URL(`../../../../infra/postgres/${file}`, import.meta.url), "utf8"));
          await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [file]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      }
      await client.query(
        `INSERT INTO admin_users (id, email, password_hash, name, role, is_active)
         VALUES ('00000000-0000-4000-8000-000000000001', 'owner@example.test', 'test-hash', 'Owner', 'owner', true)`
      );
      await client.query(
        `INSERT INTO docker_hosts (id, name, hostname, username, connection_mode, tags)
         VALUES ('00000000-0000-4000-8000-000000000002', 'Production-like host', 'docker.example.test', 'operator', 'ssh', ARRAY['production'])`
      );
    } finally {
      client.release();
    }

    await runMigrations(upgradePool);

    const tables = await upgradePool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables
       WHERE schemaname = $1 AND tablename = ANY($2::text[])
       ORDER BY tablename`,
      [schema, [
        "deployment_runs",
        "service_accounts",
        "git_webhook_deliveries",
        "outbound_agents",
        "fleet_host_snapshots",
        "notification_deliveries",
        "ingress_routes"
      ]]
    );
    expect(tables.rows).toHaveLength(7);
    const grants = await upgradePool.query<{ role: string; scope_type: string }>(
      "SELECT role, scope_type FROM access_grants WHERE user_id = $1",
      ["00000000-0000-4000-8000-000000000001"]
    );
    expect(grants.rows).toEqual([{ role: "owner", scope_type: "global" }]);

    await upgradePool.query(
      `INSERT INTO compose_stacks (id, host_id, name, project_name, compose_yaml, env, status)
       VALUES (
         '00000000-0000-4000-8000-000000000003',
         '00000000-0000-4000-8000-000000000002',
         'App', 'app', 'services:\n  app:\n    image: nginx:alpine\n', '', 'deployed'
       )`
    );
    const insertRun = (id: string) => upgradePool.query(
      `INSERT INTO deployment_runs (
         id, stack_id, host_id, target_key, state, uploaded_source_digest,
         compose_digest, environment_digest, image_lock_digest, image_lock_yaml,
         trigger_principal_type, trigger_principal_id, idempotency_key, policy, health_gate, plan
       ) VALUES (
         $1, '00000000-0000-4000-8000-000000000003',
         '00000000-0000-4000-8000-000000000002', 'app', 'awaiting_approval',
         $2, $2, $2, $2, 'services: {}', 'user',
         '00000000-0000-4000-8000-000000000001', $3, '{}', '{}', '{}'
       )`,
      [id, "a".repeat(64), `key:${id}`]
    );
    await insertRun("00000000-0000-4000-8000-000000000004");
    await expect(insertRun("00000000-0000-4000-8000-000000000005")).rejects.toMatchObject({ code: "23505" });
    await expect(upgradePool.query(
      "UPDATE deployment_runs SET compose_digest = $2 WHERE id = $1",
      ["00000000-0000-4000-8000-000000000004", "b".repeat(64)]
    )).rejects.toThrow("immutable");
  });
});
