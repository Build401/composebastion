import { createHash, randomBytes } from "node:crypto";
import {
  accessGrantSchema,
  apiTokenCreateSchema,
  apiTokenSummarySchema,
  serviceAccountCreateSchema,
  serviceAccountSchema,
  serviceAccountUpdateSchema,
  type AccessGrantInput,
  type AuthPrincipal,
  type ServiceAccount
} from "@composebastion/shared";
import type { PoolClient } from "pg";
import { v4 as uuid } from "uuid";
import { query, withTransaction } from "../db/pool.js";
import { writeAuditEvent } from "./audit.js";

const roleRank = { viewer: 1, operator: 2, admin: 3, owner: 4 } as const;

function iso(value: Date | string | null | undefined) {
  return value ? new Date(value).toISOString() : null;
}

function mapGrant(row: any) {
  return accessGrantSchema.parse({
    id: row.id,
    principalType: row.service_account_id ? "service_account" : "user",
    principalId: row.service_account_id ?? row.user_id,
    role: row.role,
    scopeType: row.scope_type,
    scopeId: row.host_id ?? row.host_tag ?? null,
    createdAt: iso(row.created_at)
  });
}

function mapServiceAccount(row: any, grants: any[] = []): ServiceAccount {
  return serviceAccountSchema.parse({
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    maximumRole: row.maximum_role,
    active: row.active,
    grants: grants.map(mapGrant),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  });
}

function mapApiToken(row: any) {
  return apiTokenSummarySchema.parse({
    id: row.id,
    tokenId: row.token_id,
    serviceAccountId: row.service_account_id,
    name: row.name,
    expiresAt: iso(row.expires_at),
    lastUsedAt: iso(row.last_used_at),
    revokedAt: iso(row.revoked_at),
    createdAt: iso(row.created_at)
  });
}

function assertGrantCeiling(maximumRole: "admin" | "operator" | "viewer", grants: AccessGrantInput[]) {
  const invalid = grants.find((grant) => roleRank[grant.role] > roleRank[maximumRole]);
  if (invalid) {
    throw Object.assign(new Error(`A ${invalid.role} grant exceeds the ${maximumRole} service-account ceiling.`), { statusCode: 400 });
  }
}

async function replaceServiceAccountGrants(
  client: PoolClient,
  serviceAccountId: string,
  grants: AccessGrantInput[],
  createdBy: string | null
) {
  await client.query("DELETE FROM access_grants WHERE service_account_id = $1", [serviceAccountId]);
  for (const grant of grants) {
    await client.query(
      `INSERT INTO access_grants
        (id, service_account_id, role, scope_type, host_id, host_tag, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        uuid(),
        serviceAccountId,
        grant.role,
        grant.scopeType,
        grant.scopeType === "host" ? grant.scopeId : null,
        grant.scopeType === "host_tag" ? grant.scopeId : null,
        createdBy
      ]
    );
  }
}

async function selectServiceAccount(client: Pick<PoolClient, "query">, id: string) {
  const [account, grants] = await Promise.all([
    client.query<any>("SELECT * FROM service_accounts WHERE id = $1", [id]),
    client.query<any>("SELECT * FROM access_grants WHERE service_account_id = $1 ORDER BY created_at, id", [id])
  ]);
  return account.rows[0] ? mapServiceAccount(account.rows[0], grants.rows) : null;
}

export async function listServiceAccounts() {
  const [accounts, grants] = await Promise.all([
    query<any>("SELECT * FROM service_accounts ORDER BY name, id"),
    query<any>("SELECT * FROM access_grants WHERE service_account_id IS NOT NULL ORDER BY created_at, id")
  ]);
  const byAccount = new Map<string, any[]>();
  for (const grant of grants.rows) {
    const current = byAccount.get(grant.service_account_id) ?? [];
    current.push(grant);
    byAccount.set(grant.service_account_id, current);
  }
  return accounts.rows.map((row) => mapServiceAccount(row, byAccount.get(row.id)));
}

export async function getServiceAccount(id: string) {
  const account = await query<any>("SELECT * FROM service_accounts WHERE id = $1", [id]);
  if (!account.rows[0]) return null;
  const grants = await query<any>("SELECT * FROM access_grants WHERE service_account_id = $1 ORDER BY created_at, id", [id]);
  return mapServiceAccount(account.rows[0], grants.rows);
}

export async function createServiceAccount(
  input: unknown,
  createdBy: string | null,
  onCreated?: (client: PoolClient, account: ServiceAccount) => Promise<void>
) {
  const parsed = serviceAccountCreateSchema.parse(input);
  assertGrantCeiling(parsed.maximumRole, parsed.grants);
  try {
    return await withTransaction(async (client) => {
      const id = uuid();
      await client.query(
        `INSERT INTO service_accounts (id, name, description, maximum_role, created_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, parsed.name, parsed.description, parsed.maximumRole, createdBy]
      );
      await replaceServiceAccountGrants(client, id, parsed.grants, createdBy);
      const account = await selectServiceAccount(client, id);
      await onCreated?.(client, account!);
      return account!;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw Object.assign(new Error("A service account with this name already exists."), { statusCode: 409 });
    }
    throw error;
  }
}

export async function updateServiceAccount(
  id: string,
  input: unknown,
  changedBy: string | null,
  onUpdated?: (client: PoolClient, account: ServiceAccount) => Promise<void>
) {
  const parsed = serviceAccountUpdateSchema.parse(input);
  return withTransaction(async (client) => {
    const current = (await client.query<any>("SELECT * FROM service_accounts WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!current) return null;
    const currentGrants = await client.query<any>("SELECT * FROM access_grants WHERE service_account_id = $1", [id]);
    const nextMaximumRole = parsed.maximumRole ?? current.maximum_role;
    const nextGrants = parsed.grants ?? currentGrants.rows.map((grant) => ({
      role: grant.role,
      scopeType: grant.scope_type,
      scopeId: grant.host_id ?? grant.host_tag ?? null
    }));
    assertGrantCeiling(nextMaximumRole, nextGrants);
    await client.query(
      `UPDATE service_accounts
       SET name = COALESCE($2, name),
           description = CASE WHEN $3::boolean THEN $4 ELSE description END,
           maximum_role = COALESCE($5, maximum_role),
           active = COALESCE($6, active),
           updated_at = now()
       WHERE id = $1`,
      [id, parsed.name ?? null, parsed.description !== undefined, parsed.description ?? null, parsed.maximumRole ?? null, parsed.active ?? null]
    );
    if (parsed.grants) await replaceServiceAccountGrants(client, id, parsed.grants, changedBy);
    if (parsed.active === false) {
      await client.query("UPDATE api_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE service_account_id = $1", [id]);
    }
    const account = await selectServiceAccount(client, id);
    await onUpdated?.(client, account!);
    return account!;
  });
}

export async function createApiToken(
  input: unknown,
  createdBy: string | null,
  onCreated?: (client: PoolClient, token: ReturnType<typeof mapApiToken>) => Promise<void>
) {
  const parsed = apiTokenCreateSchema.parse(input);
  const tokenId = randomBytes(12).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  const secretSha256 = createHash("sha256").update(secret).digest("hex");
  const expiresAt = new Date(Date.now() + parsed.expiresInDays * 86_400_000);
  const token = await withTransaction(async (client) => {
    const account = (await client.query<any>("SELECT * FROM service_accounts WHERE id = $1 FOR UPDATE", [parsed.serviceAccountId])).rows[0];
    if (!account) throw Object.assign(new Error("Service account not found."), { statusCode: 404 });
    if (!account.active) throw Object.assign(new Error("Service account is disabled."), { statusCode: 409 });
    const inserted = await client.query<any>(
      `INSERT INTO api_tokens
        (id, token_id, service_account_id, name, secret_sha256, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [uuid(), tokenId, parsed.serviceAccountId, parsed.name, secretSha256, expiresAt, createdBy]
    );
    const summary = mapApiToken(inserted.rows[0]);
    await onCreated?.(client, summary);
    return summary;
  });
  return { token, secret: `cbt_${tokenId}.${secret}` };
}

export async function listApiTokens(serviceAccountId?: string) {
  const result = serviceAccountId
    ? await query<any>("SELECT * FROM api_tokens WHERE service_account_id = $1 ORDER BY created_at DESC", [serviceAccountId])
    : await query<any>("SELECT * FROM api_tokens ORDER BY created_at DESC");
  return result.rows.map(mapApiToken);
}

export async function revokeApiToken(
  id: string,
  onRevoked?: (client: PoolClient, token: ReturnType<typeof mapApiToken>) => Promise<void>
) {
  return withTransaction(async (client) => {
    const result = await client.query<any>(
      `UPDATE api_tokens SET revoked_at = COALESCE(revoked_at, now())
       WHERE id = $1 RETURNING *`,
      [id]
    );
    if (!result.rows[0]) return null;
    const token = mapApiToken(result.rows[0]);
    await onRevoked?.(client, token);
    return token;
  });
}

export async function authenticateApiToken(value: string) {
  const match = /^cbt_([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_-]{32,128})$/.exec(value.trim());
  if (!match) return null;
  const tokenId = match[1]!;
  const secret = match[2]!;
  const secretSha256 = createHash("sha256").update(secret).digest("hex");
  return withTransaction(async (client) => {
    const result = await client.query<any>(
      `SELECT tokens.*, accounts.name AS account_name, accounts.maximum_role, accounts.active
       FROM api_tokens AS tokens
       JOIN service_accounts AS accounts ON accounts.id = tokens.service_account_id
       WHERE tokens.token_id = $1
         AND tokens.secret_sha256 = $2
         AND tokens.revoked_at IS NULL
         AND tokens.expires_at > now()
         AND accounts.active = true
       FOR UPDATE OF tokens`,
      [tokenId, secretSha256]
    );
    const token = result.rows[0];
    if (!token) return null;
    const grants = await client.query<any>(
      "SELECT * FROM access_grants WHERE service_account_id = $1 ORDER BY created_at, id",
      [token.service_account_id]
    );
    const mappedGrants = grants.rows.map(mapGrant);
    const globalRanks = mappedGrants
      .filter((grant) => grant.scopeType === "global")
      .map((grant) => roleRank[grant.role]);
    const effectiveRank = Math.min(
      roleRank[token.maximum_role as "admin" | "operator" | "viewer"],
      globalRanks.length ? Math.max(...globalRanks) : 0
    );
    const effectiveRole: "admin" | "operator" | "viewer" = effectiveRank >= 3
      ? "admin"
      : effectiveRank >= 2
        ? "operator"
        : "viewer";
    const principal: AuthPrincipal = {
      id: token.service_account_id,
      type: "service_account",
      displayName: token.account_name,
      maximumRole: token.maximum_role,
      grants: mappedGrants.map((grant) => ({
        id: grant.id,
        role: grant.role,
        scopeType: grant.scopeType,
        scopeId: grant.scopeId
      }))
    };
    const touched = await client.query(
      `UPDATE api_tokens SET last_used_at = now()
       WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '60 seconds')
       RETURNING id`,
      [token.id]
    );
    if (touched.rows[0]) {
      await writeAuditEvent({
        principalType: "service_account",
        principalId: token.service_account_id,
        serviceAccountId: token.service_account_id,
        action: "api_token.use",
        targetKind: "api_token",
        targetId: token.id,
        details: { tokenId }
      }, client);
    }
    return {
      token: mapApiToken(token),
      principal,
      user: {
        id: token.service_account_id,
        name: token.account_name,
        username: null,
        email: `${tokenId}@service-account.composebastion`,
        role: effectiveRole,
        isActive: true,
        createdAt: iso(token.created_at)!
      }
    };
  });
}
