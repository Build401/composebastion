import { v4 as uuid } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { runMigrations } from "../../src/db/migrate.js";
import { pool } from "../../src/db/pool.js";
import {
  activeIngressHealthProbe,
  createIngressGateway,
  createIngressRoute
} from "../../src/services/ingress.js";

const integrationEnabled = process.env.COMPOSEBASTION_INTEGRATION === "1";

describe.skipIf(!integrationEnabled)("managed ingress PostgreSQL integration", () => {
  const hostId = uuid();
  const actor = { type: "service_account" as const, id: uuid() };
  const stackId = uuid();

  beforeAll(async () => {
    await runMigrations();
    await pool.query(
      `INSERT INTO docker_hosts
       (id, name, hostname, port, username, ssh_key_encrypted, docker_socket_path)
       VALUES ($1, 'Ingress integration', '127.0.0.1', 22, 'docker', 'test-only', '/var/run/docker.sock')`,
      [hostId]
    );
    await pool.query(
      `INSERT INTO compose_stacks (id, host_id, name, project_name, compose_yaml, env)
       VALUES ($1, $2, 'Integration web', $3, $4, '')`,
      [stackId, hostId, `ingress-${stackId.slice(0, 8)}`, "services:\n  web:\n    image: nginx:1.29-alpine\n    expose: [80]\n"]
    );
    await pool.query(
      `INSERT INTO resource_snapshots (id, host_id, kind, external_id, name, data)
       VALUES ($1, $2, 'container', 'traefik-integration', 'traefik-integration', $3)`,
      [uuid(), hostId, { Image: "traefik:v3.7", NetworkSettings: { Networks: { "composebastion-ingress": {} } } }]
    );
  });

  afterAll(async () => {
    await pool.query("DELETE FROM product_events WHERE host_id = $1", [hostId]);
    await pool.query("DELETE FROM operation_jobs WHERE host_id = $1", [hostId]);
    await pool.query("DELETE FROM ingress_routes WHERE host_id = $1", [hostId]);
    await pool.query("DELETE FROM ingress_gateways WHERE host_id = $1", [hostId]);
    await pool.query("DELETE FROM compose_stacks WHERE host_id = $1", [hostId]);
    await pool.query("DELETE FROM docker_hosts WHERE id = $1", [hostId]);
    await pool.end();
  });

  it("atomically records a route, stack version, health probe, and fenced deployment job", async () => {
    const { gateway } = await createIngressGateway({
      hostId,
      name: "Existing integration Traefik",
      managementMode: "existing",
      networkName: "composebastion-ingress"
    }, actor);
    const result = await createIngressRoute({
      gatewayId: gateway.id,
      stackId,
      serviceName: "web",
      domain: "localhost",
      path: "/health",
      targetPort: 80,
      tlsEnabled: false
    }, actor, "integration-route");

    expect(result.route.hostId).toBe(hostId);
    expect(result.route.healthProbeUrl).toBe("http://localhost/health");
    expect(result.route.validationEvidence.blockers).toEqual([]);
    expect(result.job).toMatchObject({ type: "compose.deploy", status: "queued", hostId });
    expect(await activeIngressHealthProbe(stackId)).toBe("http://localhost/health");

    const stack = await pool.query<{ compose_yaml: string; current_version_id: string | null }>(
      "SELECT compose_yaml, current_version_id FROM compose_stacks WHERE id = $1",
      [stackId]
    );
    const compose = parseYaml(stack.rows[0]!.compose_yaml) as any;
    expect(compose.services.web.labels["traefik.enable"]).toBe("true");
    expect(compose.services.web.labels["traefik.docker.network"]).toBe("composebastion-ingress");
    expect(compose.services.web.networks).toHaveProperty("composebastion-ingress");
    expect(stack.rows[0]!.current_version_id).not.toBeNull();
    const versions = await pool.query<{ source: string }>("SELECT source FROM compose_stack_versions WHERE stack_id = $1", [stackId]);
    expect(versions.rows).toEqual([{ source: "ingress" }]);
  });
});
