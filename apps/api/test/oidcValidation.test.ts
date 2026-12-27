import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { OidcLoginError, validateOidcClaims } from "../src/services/oidc.js";

const issuer = "https://identity.example.com";
const nonce = "one-time-nonce";
const nonceHash = createHash("sha256").update(nonce).digest("hex");
const now = 2_000_000_000;
const baseClaims = {
  iss: issuer,
  sub: "subject-123",
  aud: "composebastion",
  exp: now + 300,
  iat: now - 10,
  nonce
};

function validate(patch: Record<string, unknown> = {}) {
  return validateOidcClaims(
    { ...baseClaims, ...patch },
    { issuer },
    { client_id: "composebastion", audience: "composebastion" },
    nonceHash,
    now
  );
}

function reasonFor(patch: Record<string, unknown>) {
  try {
    validate(patch);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(OidcLoginError);
    return (error as OidcLoginError).reason;
  }
}

describe("OIDC ID token claim validation", () => {
  it("accepts issuer, audience, expiry, issued-at, nonce, and subject evidence", () => {
    expect(validate()).toMatchObject({ sub: "subject-123", aud: "composebastion" });
  });

  it("rejects replay and token-substitution evidence", () => {
    expect(reasonFor({ iss: "https://attacker.example" })).toBe("issuer_mismatch");
    expect(reasonFor({ aud: "another-client" })).toBe("audience_mismatch");
    expect(reasonFor({ aud: ["composebastion", "other"], azp: "other" })).toBe("authorized_party_mismatch");
    expect(reasonFor({ azp: "other" })).toBe("authorized_party_mismatch");
    expect(reasonFor({ exp: now - 61 })).toBe("expired_id_token");
    expect(reasonFor({ iat: now + 61 })).toBe("invalid_issued_at");
    expect(reasonFor({ nonce: "replayed-nonce" })).toBe("nonce_mismatch");
    expect(reasonFor({ sub: "" })).toBe("subject_missing");
  });
});
