import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
const executeDockerAction = vi.hoisted(() => vi.fn());
const emitProductEvent = vi.hoisted(() => vi.fn());

vi.mock("../src/db/pool.js", () => ({ query, withTransaction: vi.fn() }));
vi.mock("../src/services/docker.js", () => ({ executeDockerAction, runDocker: vi.fn() }));
vi.mock("../src/services/productEvents.js", () => ({ emitProductEvent }));
vi.mock("../src/services/recoveryCenter.js", () => ({ createRecoveryPoint: vi.fn(), runRecoveryCreate: vi.fn() }));
vi.mock("../src/services/imageUpdates.js", () => ({ findRegistryAuthForReference: vi.fn() }));
vi.mock("../src/services/jobs.js", () => ({ enqueueJobInTransaction: vi.fn(), notifyJobQueued: vi.fn() }));

const runId = "00000000-0000-4000-8000-000000000010";
let state = "awaiting_approval";

function row() {
  return {
    id: runId,
    stack_id: "00000000-0000-4000-8000-000000000020",
    host_id: "00000000-0000-4000-8000-000000000030",
    project_name: "web",
    compose_yaml: "services: {}",
    env: "",
    state,
    policy: {},
    health_gate: {},
    plan: {
      stateful: false,
      imageOverrides: { web: `nginx@sha256:${"b".repeat(64)}` },
      previousImageOverrides: { web: `nginx@sha256:${"a".repeat(64)}` }
    },
    trigger_principal_id: "00000000-0000-4000-8000-000000000001",
    cancellation_requested_at: null,
    mutation_started_at: state === "deploying" || state === "rolling_back" ? new Date() : null
  };
}

describe("Safe Deploy rollback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state = "awaiting_approval";
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("JOIN compose_stacks")) return { rows: [row()] };
      if (sql.includes("cancellation_requested_at")) return { rows: [{ cancellation_requested_at: null }] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    clientQuery.mockImplementation(async (sql: string, values: unknown[]) => {
      if (sql.includes("SELECT * FROM deployment_runs")) return { rows: [row()] };
      if (sql.includes("UPDATE deployment_runs")) {
        state = String(values[1]);
        return { rows: [row()] };
      }
      if (sql.includes("INSERT INTO deployment_run_transitions")) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected client query: ${sql}`);
    });
    emitProductEvent.mockResolvedValue(undefined);
  });

  it("restores the previous image lock when deployment fails", async () => {
    executeDockerAction.mockRejectedValueOnce(new Error("compose up failed")).mockResolvedValueOnce({});
    const fence = {
      jobId: "00000000-0000-4000-8000-000000000040",
      attemptCount: 1,
      assertActive: vi.fn().mockResolvedValue(undefined),
      withActiveLease: (callback: (client: { query: typeof clientQuery }) => Promise<unknown>) => callback({ query: clientQuery })
    };
    const { executeSafeDeploymentRun } = await import("../src/services/deploymentRuns.js");
    await expect(executeSafeDeploymentRun(runId, fence)).rejects.toThrow("compose up failed");
    expect(state).toBe("rolled_back");
    expect(executeDockerAction).toHaveBeenCalledTimes(2);
    expect(executeDockerAction.mock.calls[1]?.[0]).toMatchObject({
      type: "compose.deploy",
      payload: { imageOverrides: { web: `nginx@sha256:${"a".repeat(64)}` } }
    });
    expect(emitProductEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "deployment.rolled_back",
      severity: "critical"
    }), expect.anything());
  });
});
