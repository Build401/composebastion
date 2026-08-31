import { describe, expect, it } from "vitest";
import type { AuthPrincipal } from "@composebastion/shared";
import { effectiveGlobalRole, effectiveHostRole, hostScopeSql } from "../src/services/authorization.js";

const principal: AuthPrincipal = {
  id: "00000000-0000-4000-8000-000000000001",
  type: "user",
  displayName: "Edge operator",
  maximumRole: "operator",
  grants: [
    { id: "00000000-0000-4000-8000-000000000002", role: "admin", scopeType: "host_tag", scopeId: "edge" },
    { id: "00000000-0000-4000-8000-000000000003", role: "viewer", scopeType: "host", scopeId: "00000000-0000-4000-8000-000000000010" }
  ]
};

describe("authorization evaluator", () => {
  it("caps grants at the principal role and matches host IDs or dynamic tags", () => {
    expect(effectiveGlobalRole(principal)).toBeNull();
    expect(effectiveHostRole(principal, { id: "00000000-0000-4000-8000-000000000099", tags: ["edge"] })).toBe("operator");
    expect(effectiveHostRole(principal, { id: "00000000-0000-4000-8000-000000000010", tags: [] })).toBe("viewer");
    expect(effectiveHostRole(principal, { id: "00000000-0000-4000-8000-000000000011", tags: [] })).toBeNull();
  });

  it("builds a parameterized service-level host predicate", () => {
    expect(hostScopeSql(principal, "hosts", 3)).toEqual({
      sql: "(hosts.id = ANY($3::uuid[]) OR hosts.tags && $4::text[])",
      params: [["00000000-0000-4000-8000-000000000010"], ["edge"]]
    });
  });
});
