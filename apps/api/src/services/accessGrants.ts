import {
  accessGrantSchema,
  userAccessGrantsReplaceSchema,
  type AccessGrant,
  type UserAccessGrantInput
} from "@composebastion/shared";
import type { PoolClient } from "pg";
import { v4 as uuid } from "uuid";
import { query, withTransaction } from "../db/pool.js";
import { OWNER_INVARIANT_LOCK_KEY } from "./auth.js";
import { roleRank } from "./authorization.js";

function iso(value: Date | string) {
  return new Date(value).toISOString();
}

function mapGrant(row: any): AccessGrant {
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

export async function listAccessGrants(filters: { principalType?: "user" | "service_account"; principalId?: string } = {}) {
  const clauses: string[] = [];
  const values: unknown[] = [];
  if (filters.principalType === "user") clauses.push("user_id IS NOT NULL");
  if (filters.principalType === "service_account") clauses.push("service_account_id IS NOT NULL");
  if (filters.principalId) {
    values.push(filters.principalId);
    clauses.push(`COALESCE(user_id, service_account_id) = $${values.length}`);
  }
  const result = await query<any>(
    `SELECT * FROM access_grants ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
     ORDER BY created_at, id`,
    values
  );
  return result.rows.map(mapGrant);
}

function validateUserGrants(maximumRole: "owner" | "admin" | "operator" | "viewer", grants: UserAccessGrantInput[]) {
  if (maximumRole === "owner") {
    if (grants.length !== 1 || grants[0]?.role !== "owner" || grants[0]?.scopeType !== "global") {
      throw Object.assign(new Error("Owners must retain exactly one global owner grant."), { statusCode: 409 });
    }
    return;
  }
  for (const grant of grants) {
    if (grant.role === "owner" || roleRank[grant.role] > roleRank[maximumRole]) {
      throw Object.assign(new Error(`A ${grant.role} grant exceeds the user's ${maximumRole} role ceiling.`), { statusCode: 400 });
    }
  }
}

async function validateHostScopes(client: PoolClient, grants: UserAccessGrantInput[]) {
  const hostIds = grants.filter((grant) => grant.scopeType === "host").map((grant) => grant.scopeId!);
  if (hostIds.length === 0) return;
  const result = await client.query<{ id: string }>(
    "SELECT id FROM docker_hosts WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
    [hostIds]
  );
  if (new Set(result.rows.map((row) => row.id)).size !== new Set(hostIds).size) {
    throw Object.assign(new Error("One or more host-scoped grants target an unknown host."), { statusCode: 400 });
  }
}

export async function replaceUserAccessGrants(
  userId: string,
  input: unknown,
  changedBy: string | null,
  onChanged?: (client: PoolClient, grants: AccessGrant[]) => Promise<void>
) {
  const parsed = userAccessGrantsReplaceSchema.parse(input);
  return withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [OWNER_INVARIANT_LOCK_KEY]);
    const user = (await client.query<any>("SELECT * FROM admin_users WHERE id = $1 FOR UPDATE", [userId])).rows[0];
    if (!user) return null;
    validateUserGrants(user.role, parsed.grants);
    await validateHostScopes(client, parsed.grants);
    await client.query("DELETE FROM access_grants WHERE user_id = $1", [userId]);
    for (const grant of parsed.grants) {
      await client.query(
        `INSERT INTO access_grants
          (id, user_id, role, scope_type, host_id, host_tag, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          uuid(), userId, grant.role, grant.scopeType,
          grant.scopeType === "host" ? grant.scopeId : null,
          grant.scopeType === "host_tag" ? grant.scopeId : null,
          changedBy
        ]
      );
    }
    // Permission changes apply immediately to every browser session.
    await client.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    const next = await client.query<any>("SELECT * FROM access_grants WHERE user_id = $1 ORDER BY created_at, id", [userId]);
    const mapped = next.rows.map(mapGrant);
    await onChanged?.(client, mapped);
    return mapped;
  });
}
