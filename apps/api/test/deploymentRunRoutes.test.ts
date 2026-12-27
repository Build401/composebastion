import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  approveDeploymentRun: vi.fn(),
  cancelDeploymentRun: vi.fn(),
  getDeploymentRun: vi.fn(),
  listDeploymentRuns: vi.fn(),
  planDeploymentRun: vi.fn()
}));
const writeAuditEvent = vi.hoisted(() => vi.fn());

vi.mock("../src/services/auth.js", () => ({
  bearerIdempotencyKey: vi.fn(() => null),
  requireRole: vi.fn(() => async (request: any) => {
    request.user = { id: "00000000-0000-4000-8000-000000000001", role: "operator" };
    request.authPrincipal = {
      id: "00000000-0000-4000-8000-000000000001",
      type: "user",
      displayName: "Operator",
      maximumRole: "operator",
      grants: []
    };
  })
}));
vi.mock("../src/services/audit.js", () => ({
  auditContextFromRequest: () => ({}),
  writeAuditEvent
}));
vi.mock("../src/services/deploymentRuns.js", () => services);

const run = {
  id: "00000000-0000-4000-8000-000000000002",
  hostId: "00000000-0000-4000-8000-000000000003",
  stackId: "00000000-0000-4000-8000-000000000004",
  imageLockDigest: "a".repeat(64),
  state: "awaiting_approval"
};

describe("deployment run routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    services.listDeploymentRuns.mockResolvedValue([run]);
    services.planDeploymentRun.mockImplementation(async (_body, _user, callback) => {
      await callback({ query: vi.fn() }, run);
      return run;
    });
    services.approveDeploymentRun.mockResolvedValue({ run, job: { id: "job" } });
    services.cancelDeploymentRun.mockResolvedValue({ ...run, state: "cancelled" });
  });

  it("plans and audits an immutable deployment", async () => {
    const { registerDeploymentRunRoutes } = await import("../src/routes/deploymentRuns.js");
    const app = Fastify();
    await registerDeploymentRunRoutes(app);
    const response = await app.inject({
      method: "POST",
      url: "/api/deployment-runs",
      payload: { stackId: run.stackId }
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ run });
    expect(writeAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: "deployment_run.plan",
      targetId: run.id
    }), expect.anything());
    await app.close();
  });

  it("returns the deployment timeline and a typed 404", async () => {
    services.getDeploymentRun.mockResolvedValueOnce({ run, transitions: [] }).mockResolvedValueOnce(null);
    const { registerDeploymentRunRoutes } = await import("../src/routes/deploymentRuns.js");
    const app = Fastify();
    await registerDeploymentRunRoutes(app);
    const found = await app.inject({ method: "GET", url: `/api/deployment-runs/${run.id}` });
    const missing = await app.inject({ method: "GET", url: "/api/deployment-runs/00000000-0000-4000-8000-000000000099" });
    expect(found.json()).toEqual({ run, transitions: [] });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });
});
