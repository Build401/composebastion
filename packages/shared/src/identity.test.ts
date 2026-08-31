import { describe, expect, it } from "vitest";
import { oidcGroupMappingInputSchema, oidcProviderUpdateSchema } from "./identity.js";

describe("OIDC contracts", () => {
  it("requires HTTPS and excludes owner elevation from group mappings", () => {
    expect(oidcProviderUpdateSchema.safeParse({
      issuerUrl: "http://identity.example.com",
      clientId: "composebastion",
      clientSecret: "secret",
      audience: "composebastion",
      groupClaim: "groups",
      enabled: true,
      allowJit: true,
      mappings: []
    }).success).toBe(false);
    expect(oidcGroupMappingInputSchema.safeParse({
      groupValue: "owners",
      role: "owner",
      scopeType: "global",
      scopeId: null
    }).success).toBe(false);
  });

  it("requires a target for host and tag scopes", () => {
    expect(oidcGroupMappingInputSchema.safeParse({ groupValue: "ops", role: "operator", scopeType: "host", scopeId: null }).success).toBe(false);
    expect(oidcGroupMappingInputSchema.safeParse({ groupValue: "ops", role: "operator", scopeType: "host_tag", scopeId: "production" }).success).toBe(true);
  });
});
