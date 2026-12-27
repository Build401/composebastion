import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());

vi.mock("../src/db/pool.js", () => ({
  query,
  withTransaction: (callback: (client: { query: typeof clientQuery }) => Promise<unknown>) => callback({ query: clientQuery })
}));

describe("service accounts and API tokens", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns a cbt token once and persists only its SHA-256 secret hash", async () => {
    clientQuery.mockImplementation(async (sql: string, values: unknown[]) => {
      if (sql.includes("SELECT * FROM service_accounts")) return { rows: [{ id: values[0], active: true }] };
      if (sql.includes("INSERT INTO api_tokens")) {
        expect(values[4]).toMatch(/^[a-f0-9]{64}$/);
        expect(String(values[4])).not.toContain("cbt_");
        return { rows: [{
          id: values[0], token_id: values[1], service_account_id: values[2], name: values[3],
          secret_sha256: values[4], expires_at: values[5], last_used_at: null, revoked_at: null,
          created_at: new Date("2026-08-31T00:00:00Z")
        }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });
    const { createApiToken } = await import("../src/services/serviceAccounts.js");
    const result = await createApiToken({
      serviceAccountId: "00000000-0000-4000-8000-000000000001",
      name: "CI token",
      expiresInDays: 90
    }, "00000000-0000-4000-8000-000000000002");
    expect(result.secret).toMatch(/^cbt_[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(result.token)).not.toContain(result.secret);
  });

  it("authenticates an unexpired token with the account's exact global grant", async () => {
    const secret = "s".repeat(43);
    const tokenId = "token_identifier1";
    const secretHash = createHash("sha256").update(secret).digest("hex");
    clientQuery.mockImplementation(async (sql: string, values: unknown[]) => {
      if (sql.includes("FROM api_tokens AS tokens")) {
        expect(values).toEqual([tokenId, secretHash]);
        return { rows: [{
          id: "00000000-0000-4000-8000-000000000003",
          token_id: tokenId,
          service_account_id: "00000000-0000-4000-8000-000000000001",
          name: "CI token",
          account_name: "CI deployer",
          maximum_role: "admin",
          active: true,
          expires_at: new Date("2030-01-01T00:00:00Z"),
          last_used_at: null,
          revoked_at: null,
          created_at: new Date("2026-08-31T00:00:00Z")
        }] };
      }
      if (sql.includes("FROM access_grants")) return { rows: [{
        id: "00000000-0000-4000-8000-000000000004",
        service_account_id: "00000000-0000-4000-8000-000000000001",
        role: "operator", scope_type: "global", host_id: null, host_tag: null,
        created_at: new Date("2026-08-31T00:00:00Z")
      }] };
      if (sql.includes("UPDATE api_tokens SET last_used_at")) return { rows: [{ id: "token" }] };
      if (sql.includes("INSERT INTO audit_events")) return { rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    const { authenticateApiToken } = await import("../src/services/serviceAccounts.js");
    const authenticated = await authenticateApiToken(`cbt_${tokenId}.${secret}`);
    expect(authenticated?.principal).toMatchObject({ type: "service_account", maximumRole: "admin" });
    expect(authenticated?.user.role).toBe("operator");
    expect(clientQuery).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO audit_events"), expect.any(Array));
  });
});
