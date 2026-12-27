import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
const fetchRegistryManifestDigests = vi.hoisted(() => vi.fn());
const findRegistryAuthForReference = vi.hoisted(() => vi.fn());
const emitProductEvent = vi.hoisted(() => vi.fn());

vi.mock("../src/db/pool.js", () => ({
  query,
  withTransaction: (callback: (client: { query: typeof clientQuery }) => Promise<unknown>) => callback({ query: clientQuery })
}));
vi.mock("../src/services/imageUpdates.js", () => ({ findRegistryAuthForReference }));
vi.mock("../src/services/registryManifest.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/services/registryManifest.js")>(),
  fetchRegistryManifestDigests
}));
vi.mock("../src/services/productEvents.js", () => ({ emitProductEvent }));
vi.mock("../src/services/jobs.js", () => ({ enqueueJobInTransaction: vi.fn(), notifyJobQueued: vi.fn() }));
vi.mock("../src/services/docker.js", () => ({ executeDockerAction: vi.fn(), runDocker: vi.fn() }));
vi.mock("../src/services/recoveryCenter.js", () => ({ createRecoveryPoint: vi.fn(), runRecoveryCreate: vi.fn() }));

const stack = {
  id: "00000000-0000-4000-8000-000000000010",
  host_id: "00000000-0000-4000-8000-000000000020",
  name: "Web",
  project_name: "web",
  compose_yaml: "services:\n  web:\n    image: nginx:latest\n",
  env: "",
  deployment_source_id: null,
  source_current_commit_sha: null,
  current_version_id: null,
  previous_version_id: null,
  updated_at: new Date("2026-08-31T12:00:00.000Z")
};

describe("Safe Deploy planning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchRegistryManifestDigests.mockResolvedValue({ digest: "b".repeat(64) });
    findRegistryAuthForReference.mockResolvedValue(null);
    emitProductEvent.mockResolvedValue(undefined);
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM compose_stacks AS stacks")) return { rows: [stack] };
      if (sql.includes("FROM ingress_routes")) return { rows: [{ health_probe_url: "https://web.example.test/health" }] };
      if (sql.includes("FROM image_update_checks")) {
        return { rows: [{ image_reference: "nginx:latest", current_digest: "a".repeat(64) }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });
    clientQuery.mockImplementation(async (sql: string, values: unknown[]) => {
      if (sql.includes("SELECT * FROM compose_stacks")) return { rows: [stack] };
      if (sql.includes("INSERT INTO deployment_runs")) {
        return { rows: [{
          id: values[0],
          stack_id: values[1],
          host_id: values[2],
          target_key: values[3],
          source_id: values[4],
          state: "awaiting_approval",
          source_revision: values[5],
          uploaded_source_digest: values[6],
          compose_digest: values[7],
          environment_digest: values[8],
          image_lock_digest: values[9],
          image_lock_yaml: values[10],
          resolved_images: values[11],
          previous_stack_version_id: values[12],
          trigger_principal_type: values[13],
          trigger_principal_id: values[14],
          idempotency_key: values[15],
          recovery_point_id: null,
          policy: values[17],
          health_gate: values[18],
          plan: values[19],
          health_evidence: {},
          rollback_evidence: {},
          error: null,
          cancellation_requested_at: null,
          mutation_started_at: null,
          completed_at: null,
          created_at: new Date("2026-08-31T12:00:00.000Z"),
          updated_at: new Date("2026-08-31T12:00:00.000Z")
        }] };
      }
      if (sql.includes("INSERT INTO deployment_run_transitions")) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected client query: ${sql}`);
    });
  });

  it("pins candidate and rollback images without rewriting source Compose", async () => {
    const { planDeploymentRun } = await import("../src/services/deploymentRuns.js");
    const run = await planDeploymentRun(
      { stackId: stack.id, idempotencyKey: "safe-deploy-1" },
      { id: "00000000-0000-4000-8000-000000000001", type: "user" }
    );
    expect(run.state).toBe("awaiting_approval");
    expect(run.resolvedImages).toEqual({ web: `nginx@sha256:${"b".repeat(64)}` });
    expect(run.plan.previousImageOverrides).toEqual({ web: `nginx@sha256:${"a".repeat(64)}` });
    expect(run.policy).toMatchObject({ approvalMode: "manual", recoveryMode: "required" });
    expect(run.healthGate).toMatchObject({ probeUrl: "https://web.example.test/health", validateTls: true });
    expect(String(clientQuery.mock.calls.find((call) => String(call[0]).includes("INSERT INTO deployment_runs"))?.[1]?.[10]))
      .toContain(`image: nginx@sha256:${"b".repeat(64)}`);
  });

  it("blocks a stateful stack without a Recovery Center profile", async () => {
    const stateful = {
      ...stack,
      compose_yaml: "services:\n  db:\n    image: postgres:16\n    volumes:\n      - db:/var/lib/postgresql/data\nvolumes:\n  db: {}\n"
    };
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM compose_stacks AS stacks")) return { rows: [stateful] };
      if (sql.includes("FROM ingress_routes")) return { rows: [] };
      if (sql.includes("FROM image_update_checks")) {
        return { rows: [{ image_reference: "postgres:16", current_digest: "a".repeat(64) }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT * FROM compose_stacks")) return { rows: [stateful] };
      if (sql.includes("FROM recovery_profiles")) return { rows: [] };
      throw new Error(`Unexpected client query: ${sql}`);
    });
    const { planDeploymentRun } = await import("../src/services/deploymentRuns.js");
    await expect(planDeploymentRun(
      { stackId: stack.id },
      { id: "00000000-0000-4000-8000-000000000001", type: "user" }
    )).rejects.toThrow("Create a ready Recovery Center profile");
  });

  it("blocks Git automation when the current rollback revision is not exact", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deployment_runs")) return { rows: [] };
      if (sql.includes("FROM deployment_analyses")) return { rows: [{
        id: "00000000-0000-4000-8000-000000000030",
        host_id: stack.host_id,
        source_id: "00000000-0000-4000-8000-000000000040",
        status: "ready",
        source_revision: "b".repeat(40),
        project_name: stack.project_name,
        blockers: []
      }] };
      if (sql.includes("FROM compose_stacks AS stacks")) return { rows: [{ ...stack, deployment_source_id: "00000000-0000-4000-8000-000000000040" }] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    const { planDeploymentRunFromAnalysis } = await import("../src/services/deploymentRuns.js");
    await expect(planDeploymentRunFromAnalysis(
      "00000000-0000-4000-8000-000000000030",
      { id: null, type: "system" },
      "git:source:revision"
    )).rejects.toThrow("current version and exact deployed Git revision");
  });
});
