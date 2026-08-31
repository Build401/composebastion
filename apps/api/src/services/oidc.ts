import https from "node:https";
import {
  constants,
  createHash,
  createPublicKey,
  randomBytes,
  verify as verifySignature,
  type JsonWebKey
} from "node:crypto";
import bcrypt from "bcryptjs";
import {
  oidcProviderSummarySchema,
  oidcProviderUpdateSchema,
  type AdminUser,
  type OidcGroupMappingInput,
  type OidcProviderSummary
} from "@composebastion/shared";
import type { PoolClient } from "pg";
import { v4 as uuid } from "uuid";
import { env } from "../config/env.js";
import { query, withTransaction } from "../db/pool.js";
import { createLoginSession } from "./auth.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { mapAdmin } from "./mappers.js";
import { resolveAgentHostname, selectAgentAddress, shouldAllowPrivateOutboundUrls } from "./ssrf.js";

const OIDC_TIMEOUT_MS = 10_000;
const MAX_OIDC_RESPONSE_BYTES = 1024 * 1024;
const CLOCK_SKEW_SECONDS = 60;

type OidcDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  code_challenge_methods_supported?: string[];
  id_token_signing_alg_values_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
};

type StoredProvider = {
  id: string;
  issuer_url: string;
  client_id: string;
  client_secret_encrypted: string;
  audience: string;
  group_claim: string;
  enabled: boolean;
  allow_jit: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

type StoredAttempt = StoredProvider & {
  attempt_id: string;
  nonce_sha256: string;
  code_verifier_encrypted: string;
  redirect_uri: string;
  return_path: string;
};

type OidcClaims = Record<string, unknown> & {
  iss?: string;
  sub?: string;
  aud?: string | string[];
  azp?: string;
  exp?: number;
  iat?: number;
  nbf?: number;
  nonce?: string;
  email?: string;
  name?: string;
  preferred_username?: string;
};

export class OidcLoginError extends Error {
  statusCode: number;
  reason: string;

  constructor(reason: string, message: string, statusCode = 401) {
    super(message);
    this.name = "OidcLoginError";
    this.reason = reason;
    this.statusCode = statusCode;
  }
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizedIssuer(value: string) {
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw Object.assign(new Error("OIDC issuer must be an HTTPS URL without credentials, query, or fragment"), { statusCode: 400 });
  }
  return parsed.toString().replace(/\/$/, "");
}

function oidcEndpoint(value: unknown, name: string) {
  if (typeof value !== "string") throw Object.assign(new Error(`OIDC discovery is missing ${name}`), { statusCode: 502 });
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw Object.assign(new Error(`OIDC ${name} must use HTTPS without embedded credentials`), { statusCode: 502 });
  }
  return parsed.toString();
}

async function requestJson(urlValue: string, options: { method?: "GET" | "POST"; body?: URLSearchParams; headers?: Record<string, string> } = {}) {
  const parsed = new URL(urlValue);
  if (parsed.protocol !== "https:") throw Object.assign(new Error("OIDC endpoints must use HTTPS"), { statusCode: 502 });
  const addresses = await resolveAgentHostname(parsed.hostname);
  const selected = selectAgentAddress(
    addresses,
    shouldAllowPrivateOutboundUrls(env.NODE_ENV, env.ALLOW_PRIVATE_OIDC_URLS),
    undefined,
    "OIDC endpoint"
  );
  const body = options.body?.toString();
  const lookup = (_hostname: string, lookupOptions: any, callback: any) => {
    if (lookupOptions?.all) callback(null, [{ address: selected.address, family: selected.family }]);
    else callback(null, selected.address, selected.family);
  };
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const request = https.request({
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : undefined,
      path: `${parsed.pathname}${parsed.search}`,
      method: options.method ?? "GET",
      lookup,
      timeout: OIDC_TIMEOUT_MS,
      headers: {
        Accept: "application/json",
        ...(body ? {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body)
        } : {}),
        ...options.headers
      }
    }, (response) => {
      const chunks: Buffer[] = [];
      let length = 0;
      response.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > MAX_OIDC_RESPONSE_BYTES) {
          request.destroy(new Error("OIDC response exceeded the size limit"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        const status = response.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          reject(Object.assign(new Error(`OIDC endpoint returned HTTP ${status}`), { statusCode: 502 }));
          return;
        }
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("OIDC response is not an object");
          resolve(value as Record<string, unknown>);
        } catch {
          reject(Object.assign(new Error("OIDC endpoint returned invalid JSON"), { statusCode: 502 }));
        }
      });
    });
    request.on("timeout", () => request.destroy(new Error("OIDC endpoint timed out")));
    request.on("error", reject);
    if (body) request.write(body);
    request.end();
  });
}

export async function discoverOidcProvider(issuerValue: string): Promise<OidcDiscovery> {
  const issuer = normalizedIssuer(issuerValue);
  const metadata = await requestJson(`${issuer}/.well-known/openid-configuration`);
  if (normalizedIssuer(String(metadata.issuer ?? "")) !== issuer) {
    throw Object.assign(new Error("OIDC discovery issuer does not match the configured issuer"), { statusCode: 502 });
  }
  const discovery: OidcDiscovery = {
    issuer,
    authorization_endpoint: oidcEndpoint(metadata.authorization_endpoint, "authorization_endpoint"),
    token_endpoint: oidcEndpoint(metadata.token_endpoint, "token_endpoint"),
    jwks_uri: oidcEndpoint(metadata.jwks_uri, "jwks_uri"),
    code_challenge_methods_supported: Array.isArray(metadata.code_challenge_methods_supported)
      ? metadata.code_challenge_methods_supported.filter((value): value is string => typeof value === "string")
      : undefined,
    id_token_signing_alg_values_supported: Array.isArray(metadata.id_token_signing_alg_values_supported)
      ? metadata.id_token_signing_alg_values_supported.filter((value): value is string => typeof value === "string")
      : undefined,
    token_endpoint_auth_methods_supported: Array.isArray(metadata.token_endpoint_auth_methods_supported)
      ? metadata.token_endpoint_auth_methods_supported.filter((value): value is string => typeof value === "string")
      : undefined
  };
  if (discovery.code_challenge_methods_supported && !discovery.code_challenge_methods_supported.includes("S256")) {
    throw Object.assign(new Error("OIDC provider does not advertise PKCE S256 support"), { statusCode: 502 });
  }
  return discovery;
}

function mapMapping(row: any) {
  return {
    id: row.id,
    groupValue: row.group_value,
    role: row.role,
    scopeType: row.scope_type,
    scopeId: row.host_id ?? row.host_tag ?? null
  };
}

async function mapProvider(row: StoredProvider, dbQuery: typeof query = query): Promise<OidcProviderSummary> {
  const mappings = await dbQuery<any>(
    "SELECT * FROM oidc_group_mappings WHERE provider_id = $1 ORDER BY group_value, role, scope_type, id",
    [row.id]
  );
  return oidcProviderSummarySchema.parse({
    id: row.id,
    issuerUrl: row.issuer_url,
    clientId: row.client_id,
    hasClientSecret: Boolean(row.client_secret_encrypted),
    audience: row.audience,
    groupClaim: row.group_claim,
    enabled: row.enabled,
    allowJit: row.allow_jit,
    mappings: mappings.rows.map(mapMapping),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString()
  });
}

export async function getOidcProvider() {
  const result = await query<StoredProvider>("SELECT * FROM oidc_provider_config WHERE singleton = true");
  return result.rows[0] ? mapProvider(result.rows[0]) : null;
}

export async function getOidcPublicStatus() {
  const result = await query<{ issuer_url: string }>(
    "SELECT issuer_url FROM oidc_provider_config WHERE singleton = true AND enabled = true"
  );
  return { enabled: Boolean(result.rows[0]), issuerUrl: result.rows[0]?.issuer_url ?? null };
}

async function validateHostMappings(client: PoolClient, mappings: OidcGroupMappingInput[]) {
  const hostIds = [...new Set(mappings.filter((mapping) => mapping.scopeType === "host").map((mapping) => mapping.scopeId!))];
  if (hostIds.length === 0) return;
  const hosts = await client.query<{ id: string }>(
    "SELECT id FROM docker_hosts WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
    [hostIds]
  );
  if (hosts.rows.length !== hostIds.length) {
    throw Object.assign(new Error("One or more OIDC mappings target an unknown host"), { statusCode: 400 });
  }
}

export async function saveOidcProvider(
  input: unknown,
  actorId: string | null,
  onChanged?: (client: PoolClient, provider: OidcProviderSummary) => Promise<void>
) {
  const parsed = oidcProviderUpdateSchema.parse(input);
  const issuer = normalizedIssuer(parsed.issuerUrl);
  const existing = await query<StoredProvider>("SELECT * FROM oidc_provider_config WHERE singleton = true");
  if (!existing.rows[0] && !parsed.clientSecret) {
    throw Object.assign(new Error("Client secret is required when configuring OIDC"), { statusCode: 400 });
  }
  if (parsed.enabled) await discoverOidcProvider(issuer);
  return withTransaction(async (client) => {
    await validateHostMappings(client, parsed.mappings);
    const providerId = existing.rows[0]?.id ?? uuid();
    const encryptedSecret = parsed.clientSecret
      ? encryptSecret(parsed.clientSecret)
      : existing.rows[0]!.client_secret_encrypted;
    const saved = await client.query<StoredProvider>(
      `INSERT INTO oidc_provider_config
        (id, issuer_url, client_id, client_secret_encrypted, audience, group_claim, enabled, allow_jit, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (singleton) DO UPDATE SET
         issuer_url = EXCLUDED.issuer_url,
         client_id = EXCLUDED.client_id,
         client_secret_encrypted = EXCLUDED.client_secret_encrypted,
         audience = EXCLUDED.audience,
         group_claim = EXCLUDED.group_claim,
         enabled = EXCLUDED.enabled,
         allow_jit = EXCLUDED.allow_jit,
         updated_at = now()
       RETURNING *`,
      [providerId, issuer, parsed.clientId, encryptedSecret, parsed.audience, parsed.groupClaim, parsed.enabled, parsed.allowJit, actorId]
    );
    const savedProviderId = saved.rows[0]!.id;
    await client.query("DELETE FROM oidc_group_mappings WHERE provider_id = $1", [savedProviderId]);
    for (const mapping of parsed.mappings) {
      await client.query(
        `INSERT INTO oidc_group_mappings
          (id, provider_id, group_value, role, scope_type, host_id, host_tag)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          uuid(), savedProviderId, mapping.groupValue, mapping.role, mapping.scopeType,
          mapping.scopeType === "host" ? mapping.scopeId : null,
          mapping.scopeType === "host_tag" ? mapping.scopeId : null
        ]
      );
    }
    const provider = await mapProvider(saved.rows[0]!, client.query.bind(client) as typeof query);
    await onChanged?.(client, provider);
    return provider;
  });
}

function safeReturnPath(value: string | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  return value.slice(0, 2_048);
}

export async function beginOidcLogin(redirectUri: string, returnPath?: string) {
  const providerResult = await query<StoredProvider>(
    "SELECT * FROM oidc_provider_config WHERE singleton = true AND enabled = true"
  );
  const provider = providerResult.rows[0];
  if (!provider) throw new OidcLoginError("provider_disabled", "OIDC sign-in is not enabled", 404);
  const discovery = await discoverOidcProvider(provider.issuer_url);
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  await query("DELETE FROM oidc_login_attempts WHERE expires_at <= now() OR consumed_at < now() - interval '1 hour'");
  await query(
    `INSERT INTO oidc_login_attempts
      (id, provider_id, state_sha256, nonce_sha256, code_verifier_encrypted, redirect_uri, return_path, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '10 minutes')`,
    [uuid(), provider.id, sha256(state), sha256(nonce), encryptSecret(verifier), redirectUri, safeReturnPath(returnPath)]
  );
  const authorizationUrl = new URL(discovery.authorization_endpoint);
  authorizationUrl.searchParams.set("client_id", provider.client_id);
  authorizationUrl.searchParams.set("redirect_uri", redirectUri);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("scope", "openid profile email");
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("nonce", nonce);
  authorizationUrl.searchParams.set("code_challenge", challenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  return authorizationUrl.toString();
}

function decodeJwtPart(value: string) {
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new OidcLoginError("invalid_id_token", "OIDC provider returned a malformed ID token");
  }
}

function verificationOptions(algorithm: string, key: ReturnType<typeof createPublicKey>) {
  const digest = algorithm.endsWith("256") ? "sha256" : algorithm.endsWith("384") ? "sha384" : "sha512";
  if (algorithm.startsWith("PS")) {
    return { digest, key: { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST } };
  }
  if (algorithm.startsWith("RS")) return { digest, key: { key, padding: constants.RSA_PKCS1_PADDING } };
  if (algorithm.startsWith("ES")) return { digest, key: { key, dsaEncoding: "ieee-p1363" as const } };
  throw new OidcLoginError("unsupported_algorithm", "OIDC ID token uses an unsupported signing algorithm");
}

export async function verifyOidcIdToken(
  token: string,
  discovery: OidcDiscovery,
  provider: Pick<StoredProvider, "client_id" | "audience">,
  expectedNonceHash: string
) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new OidcLoginError("invalid_id_token", "OIDC provider returned a malformed ID token");
  const header = decodeJwtPart(parts[0]!);
  const claims = decodeJwtPart(parts[1]!) as OidcClaims;
  const algorithm = typeof header.alg === "string" ? header.alg : "";
  const supported = new Set(["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"]);
  if (!supported.has(algorithm)) throw new OidcLoginError("unsupported_algorithm", "OIDC ID token uses an unsupported signing algorithm");
  if (discovery.id_token_signing_alg_values_supported && !discovery.id_token_signing_alg_values_supported.includes(algorithm)) {
    throw new OidcLoginError("unsupported_algorithm", "OIDC ID token algorithm was not advertised by discovery");
  }
  const jwks = await requestJson(discovery.jwks_uri);
  const keys = Array.isArray(jwks.keys) ? jwks.keys.filter((value): value is JsonWebKey => Boolean(value) && typeof value === "object") : [];
  const jwk = keys.find((key) => (
    (typeof header.kid !== "string" || key.kid === header.kid)
    && (!key.alg || key.alg === algorithm)
    && (!key.use || key.use === "sig")
  ));
  if (!jwk) throw new OidcLoginError("signing_key_not_found", "OIDC signing key was not found");
  let key: ReturnType<typeof createPublicKey>;
  try {
    key = createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    throw new OidcLoginError("invalid_signing_key", "OIDC signing key is invalid");
  }
  const verification = verificationOptions(algorithm, key);
  const valid = verifySignature(
    verification.digest,
    Buffer.from(`${parts[0]}.${parts[1]}`),
    verification.key,
    Buffer.from(parts[2]!, "base64url")
  );
  if (!valid) throw new OidcLoginError("invalid_signature", "OIDC ID token signature is invalid");
  return validateOidcClaims(claims, discovery, provider, expectedNonceHash);
}

export function validateOidcClaims(
  claims: OidcClaims,
  discovery: Pick<OidcDiscovery, "issuer">,
  provider: Pick<StoredProvider, "client_id" | "audience">,
  expectedNonceHash: string,
  now = Math.floor(Date.now() / 1000)
) {
  if (claims.iss !== discovery.issuer) throw new OidcLoginError("issuer_mismatch", "OIDC ID token issuer is invalid");
  const audiences = typeof claims.aud === "string" ? [claims.aud] : Array.isArray(claims.aud) ? claims.aud : [];
  if (!audiences.includes(provider.audience)) throw new OidcLoginError("audience_mismatch", "OIDC ID token audience is invalid");
  if ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== provider.client_id) throw new OidcLoginError("authorized_party_mismatch", "OIDC ID token authorized party is invalid");
  if (typeof claims.exp !== "number" || claims.exp < now - CLOCK_SKEW_SECONDS) throw new OidcLoginError("expired_id_token", "OIDC ID token is expired");
  if (typeof claims.iat !== "number" || claims.iat > now + CLOCK_SKEW_SECONDS) throw new OidcLoginError("invalid_issued_at", "OIDC ID token issue time is invalid");
  if (typeof claims.nbf === "number" && claims.nbf > now + CLOCK_SKEW_SECONDS) throw new OidcLoginError("id_token_not_active", "OIDC ID token is not active yet");
  if (typeof claims.nonce !== "string" || sha256(claims.nonce) !== expectedNonceHash) throw new OidcLoginError("nonce_mismatch", "OIDC ID token nonce is invalid");
  if (typeof claims.sub !== "string" || !claims.sub.trim()) throw new OidcLoginError("subject_missing", "OIDC ID token has no subject");
  return claims;
}

async function consumeAttempt(state: string) {
  return withTransaction(async (client) => {
    const result = await client.query<StoredAttempt>(
      `UPDATE oidc_login_attempts AS attempts
       SET consumed_at = now()
       FROM oidc_provider_config AS providers
       WHERE attempts.provider_id = providers.id
         AND attempts.state_sha256 = $1
         AND attempts.consumed_at IS NULL
         AND attempts.expires_at > now()
         AND providers.enabled = true
       RETURNING attempts.id AS attempt_id, attempts.nonce_sha256, attempts.code_verifier_encrypted,
                 attempts.redirect_uri, attempts.return_path,
                 providers.id, providers.issuer_url, providers.client_id,
                 providers.client_secret_encrypted, providers.audience, providers.group_claim,
                 providers.enabled, providers.allow_jit, providers.created_at, providers.updated_at`,
      [sha256(state)]
    );
    return result.rows[0] ?? null;
  });
}

function claimAtPath(claims: OidcClaims, path: string) {
  return path.split(".").reduce<unknown>((value, part) => (
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[part] : undefined
  ), claims);
}

function highestMappedRole(mappings: OidcGroupMappingInput[]) {
  const rank = { viewer: 1, operator: 2, admin: 3 } as const;
  return mappings.reduce<"admin" | "operator" | "viewer">((current, mapping) => (
    rank[mapping.role] > rank[current] ? mapping.role : current
  ), "viewer");
}

function dedupeMappings(mappings: OidcGroupMappingInput[]) {
  const unique = new Map<string, OidcGroupMappingInput>();
  for (const mapping of mappings) unique.set(`${mapping.role}:${mapping.scopeType}:${mapping.scopeId ?? ""}`, mapping);
  return [...unique.values()];
}

async function persistOidcUser(
  provider: StoredAttempt,
  claims: OidcClaims,
  mappings: OidcGroupMappingInput[],
  passwordHash: string,
  sessionContext: { ipAddress?: string | null; userAgent?: string | null },
  onLogin?: (client: PoolClient, user: AdminUser) => Promise<void>
) {
  return withTransaction(async (client) => {
    let row = (await client.query<any>(
      "SELECT * FROM admin_users WHERE oidc_issuer = $1 AND oidc_subject = $2 FOR UPDATE",
      [provider.issuer_url, claims.sub]
    )).rows[0];
    if (row && !row.is_active) throw new OidcLoginError("user_disabled", "This ComposeBastion account is disabled", 403);
    const role = highestMappedRole(mappings);
    if (!row) {
      if (!provider.allow_jit) throw new OidcLoginError("jit_disabled", "No ComposeBastion account is linked to this identity", 403);
      const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
      if (!email || !email.includes("@") || email.length > 320) throw new OidcLoginError("email_missing", "OIDC identity must include a valid email address", 403);
      const collision = await client.query("SELECT id FROM admin_users WHERE lower(email) = $1", [email]);
      if (collision.rows[0]) throw new OidcLoginError("email_collision", "An account with this email already exists; an owner must resolve the identity link", 409);
      row = (await client.query<any>(
        `INSERT INTO admin_users
          (id, name, username, email, password_hash, role, local_login_enabled, oidc_issuer, oidc_subject)
         VALUES ($1, $2, NULL, $3, $4, $5, false, $6, $7)
         RETURNING *`,
        [
          uuid(),
          typeof claims.name === "string" ? claims.name.slice(0, 255) : typeof claims.preferred_username === "string" ? claims.preferred_username.slice(0, 255) : null,
          email, passwordHash, role, provider.issuer_url, claims.sub
        ]
      )).rows[0];
    } else {
      row = (await client.query<any>(
        `UPDATE admin_users SET role = $2,
           name = COALESCE($3, name), last_login_at = now()
         WHERE id = $1 RETURNING *`,
        [row.id, role, typeof claims.name === "string" ? claims.name.slice(0, 255) : null]
      )).rows[0];
      await client.query("DELETE FROM sessions WHERE user_id = $1", [row.id]);
    }
    await client.query("DELETE FROM access_grants WHERE user_id = $1", [row.id]);
    for (const mapping of mappings) {
      await client.query(
        `INSERT INTO access_grants (id, user_id, role, scope_type, host_id, host_tag)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          uuid(), row.id, mapping.role, mapping.scopeType,
          mapping.scopeType === "host" ? mapping.scopeId : null,
          mapping.scopeType === "host_tag" ? mapping.scopeId : null
        ]
      );
    }
    const user = mapAdmin(row);
    const session = await createLoginSession(user.id, sessionContext, async (sessionClient) => onLogin?.(sessionClient, user), client);
    return { user, session };
  });
}

export async function completeOidcLogin(
  state: string,
  code: string,
  sessionContext: { ipAddress?: string | null; userAgent?: string | null },
  onLogin?: (client: PoolClient, user: AdminUser) => Promise<void>
) {
  const attempt = await consumeAttempt(state);
  if (!attempt) throw new OidcLoginError("invalid_state", "OIDC login attempt is invalid, expired, or already used");
  const discovery = await discoverOidcProvider(attempt.issuer_url);
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: attempt.redirect_uri,
    client_id: attempt.client_id,
    code_verifier: decryptSecret(attempt.code_verifier_encrypted)
  });
  const clientSecret = decryptSecret(attempt.client_secret_encrypted);
  const authMethods = discovery.token_endpoint_auth_methods_supported ?? ["client_secret_basic"];
  const useBasicAuth = authMethods.includes("client_secret_basic");
  if (!useBasicAuth) {
    if (!authMethods.includes("client_secret_post")) {
      throw new OidcLoginError("unsupported_client_authentication", "OIDC provider does not support client secret authentication");
    }
    tokenBody.set("client_secret", clientSecret);
  }
  const tokenResponse = await requestJson(discovery.token_endpoint, {
    method: "POST",
    body: tokenBody,
    headers: useBasicAuth ? {
      Authorization: `Basic ${Buffer.from(`${encodeURIComponent(attempt.client_id)}:${encodeURIComponent(clientSecret)}`).toString("base64")}`
    } : undefined
  });
  if (typeof tokenResponse.id_token !== "string") throw new OidcLoginError("id_token_missing", "OIDC provider did not return an ID token");
  const claims = await verifyOidcIdToken(tokenResponse.id_token, discovery, attempt, attempt.nonce_sha256);
  const groupsClaim = claimAtPath(claims, attempt.group_claim);
  const groups = new Set(Array.isArray(groupsClaim) ? groupsClaim.filter((value): value is string => typeof value === "string") : typeof groupsClaim === "string" ? [groupsClaim] : []);
  const mappingRows = await query<any>("SELECT * FROM oidc_group_mappings WHERE provider_id = $1", [attempt.id]);
  const matched = dedupeMappings(mappingRows.rows.filter((row: any) => groups.has(row.group_value)).map((row: any): OidcGroupMappingInput => ({
    groupValue: row.group_value,
    role: row.role,
    scopeType: row.scope_type,
    scopeId: row.host_id ?? row.host_tag ?? null
  })));
  if (matched.length === 0) throw new OidcLoginError("no_group_mapping", "OIDC identity is not mapped to ComposeBastion access", 403);
  const passwordHash = await bcrypt.hash(randomBytes(32).toString("base64url"), 12);
  const result = await persistOidcUser(attempt, claims, matched, passwordHash, sessionContext, onLogin);
  return { ...result, returnPath: attempt.return_path };
}
