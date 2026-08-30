import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  transactionQuery: vi.fn(),
  withTransaction: vi.fn(),
  writeAuditEvent: vi.fn(),
  checkImageUpdatesForHost: vi.fn(),
  enqueueJobInTransaction: vi.fn(),
  lockComposeStackForMutation: vi.fn(),
  notifyJobQueued: vi.fn(),
  recordStackVersionInTransaction: vi.fn()
}));

vi.mock("../src/db/pool.js", () => ({
  query: (...args: unknown[]) => mocks.query(...args),
  withTransaction: (...args: unknown[]) => mocks.withTransaction(...args)
}));

vi.mock("../src/services/audit.js", () => ({
  writeAuditEvent: (...args: unknown[]) => mocks.writeAuditEvent(...args)
}));

vi.mock("../src/services/imageUpdates.js", () => ({
  checkImageUpdatesForHost: (...args: unknown[]) =>
    mocks.checkImageUpdatesForHost(...args)
}));

vi.mock("../src/services/jobs.js", () => ({
  enqueueJobInTransaction: (...args: unknown[]) =>
    mocks.enqueueJobInTransaction(...args),
  lockComposeStackForMutation: (...args: unknown[]) =>
    mocks.lockComposeStackForMutation(...args),
  notifyJobQueued: (...args: unknown[]) => mocks.notifyJobQueued(...args)
}));

vi.mock("../src/services/stackVersions.js", () => ({
  recordStackVersionInTransaction: (...args: unknown[]) =>
    mocks.recordStackVersionInTransaction(...args)
}));

const hostId = "10000000-0000-4000-8000-000000000001";
const stackId = "20000000-0000-4000-8000-000000000002";
const jobId = "30000000-0000-4000-8000-000000000003";
const stack = {
  id: stackId,
  host_id: hostId,
  name: "Policy app",
  project_name: "policy-app",
  compose_yaml: "services:\n  app:\n    image: registry.example.test/team/app:1\n",
  env: "PUBLIC_SETTING=value",
  status: "deployed",
  update_policy_enabled: true,
  update_policy_channel: "stable"
};
const client = {
  query: (...args: unknown[]) => mocks.transactionQuery(...args)
};

describe("stack update policy job atomicity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM compose_stacks")) return { rows: [stack] };
      if (sql.includes("FROM image_update_checks")) {
        return {
          rows: [{
            image_reference: "registry.example.test/team/app:1",
            remote_digest: "a".repeat(64),
            status: "update_available"
          }]
        };
      }
      return { rows: [] };
    });
    mocks.withTransaction.mockImplementation(async (
      callback: (transactionClient: typeof client) => Promise<unknown>
    ) => callback(client));
    mocks.lockComposeStackForMutation.mockResolvedValue(stack);
    mocks.transactionQuery.mockResolvedValue({ rows: [] });
    mocks.checkImageUpdatesForHost.mockResolvedValue(undefined);
    mocks.recordStackVersionInTransaction.mockResolvedValue({
      id: "40000000-0000-4000-8000-000000000004"
    });
    mocks.enqueueJobInTransaction.mockResolvedValue({
      id: jobId,
      type: "compose.deploy",
      hostId,
      status: "queued"
    });
    mocks.writeAuditEvent.mockResolvedValue(undefined);
    mocks.notifyJobQueued.mockResolvedValue(undefined);
  });

  it("persists one fenced pull-and-deploy job, version, and audit before notifying", async () => {
    const { runStackUpdatePolicies } = await import("../src/services/stackUpdatePolicies.js");

    await expect(runStackUpdatePolicies()).resolves.toEqual({
      checked: 1,
      triggered: 1
    });

    expect(mocks.recordStackVersionInTransaction).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        stackId,
        composeYaml: stack.compose_yaml,
        env: stack.env,
        source: "deploy",
        note: expect.stringContaining("will deploy 1 locked image")
      })
    );
    expect(mocks.enqueueJobInTransaction).toHaveBeenCalledWith(
      client,
      {
        type: "compose.deploy",
        hostId,
        payload: {
          stackId,
          pullBeforeDeploy: true,
          imageOverrides: {
            app: `registry.example.test/team/app:1@sha256:${"a".repeat(64)}`
          }
        }
      }
    );
    expect(mocks.writeAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: null,
        hostId,
        action: "compose.auto_update",
        targetKind: "compose_stack",
        targetId: stackId,
        details: expect.objectContaining({
          images: [{
            service: "app",
            from: "registry.example.test/team/app:1",
            to: "registry.example.test/team/app:1",
            digest: "a".repeat(64)
          }],
          jobId
        })
      }),
      client
    );
    expect(mocks.notifyJobQueued).toHaveBeenCalledWith(jobId);
    expect(mocks.notifyJobQueued.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.withTransaction.mock.invocationCallOrder[0]
    );
  });

  it("does not notify when the transactional audit fails", async () => {
    const auditFailure = new Error("audit insert failed");
    mocks.writeAuditEvent.mockRejectedValueOnce(auditFailure);
    const { runStackUpdatePolicies } = await import("../src/services/stackUpdatePolicies.js");

    await expect(runStackUpdatePolicies()).rejects.toBe(auditFailure);

    expect(mocks.enqueueJobInTransaction).toHaveBeenCalledOnce();
    expect(mocks.notifyJobQueued).not.toHaveBeenCalled();
  });

  it("revalidates the locked policy and skips stale disabled rows", async () => {
    mocks.lockComposeStackForMutation.mockResolvedValue({
      ...stack,
      update_policy_enabled: false
    });
    const { runStackUpdatePolicies } = await import("../src/services/stackUpdatePolicies.js");

    await expect(runStackUpdatePolicies()).resolves.toEqual({
      checked: 1,
      triggered: 0
    });

    expect(mocks.transactionQuery).not.toHaveBeenCalled();
    expect(mocks.recordStackVersionInTransaction).not.toHaveBeenCalled();
    expect(mocks.enqueueJobInTransaction).not.toHaveBeenCalled();
    expect(mocks.notifyJobQueued).not.toHaveBeenCalled();
  });
});

describe("stack update channel selection", () => {
  it("keeps patch updates inside the current major and minor line", async () => {
    const { selectAllowedUpdateTag } = await import("../src/services/stackUpdatePolicies.js");

    expect(selectAllowedUpdateTag(
      "v1.4.2",
      ["1.4.1", "1.4.3", "v1.4.9", "1.5.0", "2.0.0", "edge"],
      "patch"
    )).toBe("v1.4.9");
  });

  it("keeps minor updates inside the current major line", async () => {
    const { selectAllowedUpdateTag } = await import("../src/services/stackUpdatePolicies.js");

    expect(selectAllowedUpdateTag(
      "1.4.2",
      ["1.4.3", "1.8.0", "1.12.1", "2.0.0", "1.13.0-rc.1"],
      "minor"
    )).toBe("1.12.1");
  });

  it("declines non-semver and prerelease channels so digest fallback can apply", async () => {
    const { selectAllowedUpdateTag } = await import("../src/services/stackUpdatePolicies.js");

    expect(selectAllowedUpdateTag("latest", ["1.0.0"], "minor")).toBeNull();
    expect(selectAllowedUpdateTag("1.2.0-rc.1", ["1.2.0"], "patch")).toBeNull();
  });
});
