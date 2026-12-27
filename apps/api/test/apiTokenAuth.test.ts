import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authenticateApiToken = vi.hoisted(() => vi.fn());

vi.mock("../src/services/serviceAccounts.js", () => ({ authenticateApiToken }));

const tokenIdentity = {
  token: { id: "00000000-0000-4000-8000-000000000010" },
  principal: {
    id: "00000000-0000-4000-8000-000000000020",
    type: "service_account" as const,
    displayName: "CI deployer",
    maximumRole: "operator" as const,
    grants: [{
      id: "00000000-0000-4000-8000-000000000030",
      role: "operator" as const,
      scopeType: "global" as const,
      scopeId: null
    }]
  },
  user: {
    id: "00000000-0000-4000-8000-000000000020",
    name: "CI deployer",
    username: null,
    email: "ci@service-account.composebastion",
    role: "operator" as const,
    isActive: true,
    createdAt: "2026-08-31T00:00:00.000Z"
  }
};

describe("API token route boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authenticateApiToken.mockResolvedValue(tokenIdentity);
  });

  it("accepts bearer credentials only on explicitly documented routes", async () => {
    const { requireRole } = await import("../src/services/auth.js");
    const app = Fastify();
    app.get("/allowed", {
      preHandler: requireRole(["owner", "admin", "operator"]),
      config: { allowBearerAuth: true }
    }, async () => ({ ok: true }));
    app.get("/browser-session", {
      preHandler: requireRole(["owner", "admin", "operator"])
    }, async () => ({ ok: true }));

    const allowed = await app.inject({ method: "GET", url: "/allowed", headers: { authorization: "Bearer cbt_token.secret" } });
    const blocked = await app.inject({ method: "GET", url: "/browser-session", headers: { authorization: "Bearer cbt_token.secret" } });
    expect(allowed.statusCode).toBe(200);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: "FORBIDDEN" });
    await app.close();
  });

  it("does not turn a host-scoped grant into global API access", async () => {
    authenticateApiToken.mockResolvedValue({
      ...tokenIdentity,
      principal: {
        ...tokenIdentity.principal,
        grants: [{ ...tokenIdentity.principal.grants[0], scopeType: "host", scopeId: "00000000-0000-4000-8000-000000000040" }]
      }
    });
    const { requireRole } = await import("../src/services/auth.js");
    const app = Fastify();
    app.get("/fleet", {
      preHandler: requireRole(["owner", "admin", "operator", "viewer"]),
      config: { allowBearerAuth: true }
    }, async () => ({ ok: true }));
    const response = await app.inject({ method: "GET", url: "/fleet", headers: { authorization: "Bearer cbt_token.secret" } });
    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it("requires an idempotency key for bearer-authenticated work", async () => {
    const { bearerIdempotencyKey, requireRole } = await import("../src/services/auth.js");
    const app = Fastify();
    app.post("/enqueue", {
      preHandler: requireRole(["owner", "admin", "operator"]),
      config: { allowBearerAuth: true }
    }, async (request, reply) => {
      const idempotencyKey = bearerIdempotencyKey(request, reply);
      if (reply.sent) return;
      return { idempotencyKey };
    });
    const missing = await app.inject({ method: "POST", url: "/enqueue", headers: { authorization: "Bearer cbt_token.secret" } });
    const present = await app.inject({
      method: "POST",
      url: "/enqueue",
      headers: { authorization: "Bearer cbt_token.secret", "idempotency-key": "deploy-42" }
    });
    expect(missing.statusCode).toBe(400);
    expect(present.json()).toEqual({ idempotencyKey: "deploy-42" });
    await app.close();
  });
});
