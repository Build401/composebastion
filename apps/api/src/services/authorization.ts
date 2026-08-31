import type { AdminUser, AuthPrincipal } from "@composebastion/shared";
import { query } from "../db/pool.js";

export const roleRank = { viewer: 1, operator: 2, admin: 3, owner: 4 } as const;
export type PlatformRole = keyof typeof roleRank;

type HostIdentity = { id: string; tags: string[] };

function cappedRole(role: PlatformRole, maximumRole: PlatformRole) {
  return roleRank[role] <= roleRank[maximumRole] ? role : maximumRole;
}

function highestRole(roles: PlatformRole[]): PlatformRole | null {
  return roles.reduce<PlatformRole | null>((current, role) => (
    !current || roleRank[role] > roleRank[current] ? role : current
  ), null);
}

export function effectiveGlobalRole(principal: AuthPrincipal): PlatformRole | null {
  return highestRole(principal.grants
    .filter((grant) => grant.scopeType === "global")
    .map((grant) => cappedRole(grant.role, principal.maximumRole)));
}

export function effectiveHostRole(principal: AuthPrincipal, host: HostIdentity): PlatformRole | null {
  return highestRole(principal.grants
    .filter((grant) => (
      grant.scopeType === "global"
      || (grant.scopeType === "host" && grant.scopeId === host.id)
      || (grant.scopeType === "host_tag" && grant.scopeId !== null && host.tags.includes(grant.scopeId))
    ))
    .map((grant) => cappedRole(grant.role, principal.maximumRole)));
}

export function effectiveAnyScopedRole(principal: AuthPrincipal): PlatformRole | null {
  return highestRole(principal.grants.map((grant) => cappedRole(grant.role, principal.maximumRole)));
}

export function roleIsAllowed(role: PlatformRole | null, allowed: AdminUser["role"][]) {
  return role !== null && allowed.includes(role);
}

function mapPrincipalGrant(row: any) {
  return {
    id: row.id,
    role: row.role as PlatformRole,
    scopeType: row.scope_type as "global" | "host" | "host_tag",
    scopeId: row.host_id ?? row.host_tag ?? null
  };
}

export async function loadUserPrincipal(user: AdminUser): Promise<AuthPrincipal> {
  const grants = await query<any>(
    "SELECT * FROM access_grants WHERE user_id = $1 ORDER BY created_at, id",
    [user.id]
  );
  return {
    id: user.id,
    type: "user",
    displayName: user.name ?? user.username ?? user.email,
    maximumRole: user.role,
    grants: grants.rows.map(mapPrincipalGrant)
  };
}

export async function getAuthorizationHost(
  hostId: string,
  options: { includeDeleted?: boolean } = {}
): Promise<HostIdentity | null> {
  const result = await query<{ id: string; tags: string[] }>(
    `SELECT id, tags FROM docker_hosts
     WHERE id = $1${options.includeDeleted ? "" : " AND deleted_at IS NULL"}`,
    [hostId]
  );
  return result.rows[0] ? { id: result.rows[0].id, tags: result.rows[0].tags ?? [] } : null;
}

export type HostScopeSql = { sql: string; params: unknown[] };

/**
 * Build a parameterized host predicate from the already-authenticated grants.
 * Services use this in their own queries so list filtering cannot be bypassed
 * by a route or a future internal caller that forgets to filter in memory.
 */
export function hostScopeSql(
  principal: AuthPrincipal,
  alias: string,
  firstParameter: number,
  minimumRole: PlatformRole = "viewer"
): HostScopeSql {
  const grants = principal.grants.filter((grant) => (
    roleRank[cappedRole(grant.role, principal.maximumRole)] >= roleRank[minimumRole]
  ));
  if (grants.some((grant) => grant.scopeType === "global")) return { sql: "TRUE", params: [] };
  const hostIds = [...new Set(grants.filter((grant) => grant.scopeType === "host").map((grant) => grant.scopeId).filter((value): value is string => Boolean(value)))];
  const hostTags = [...new Set(grants.filter((grant) => grant.scopeType === "host_tag").map((grant) => grant.scopeId).filter((value): value is string => Boolean(value)))];
  if (hostIds.length === 0 && hostTags.length === 0) return { sql: "FALSE", params: [] };
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (hostIds.length > 0) {
    clauses.push(`${alias}.id = ANY($${firstParameter + params.length}::uuid[])`);
    params.push(hostIds);
  }
  if (hostTags.length > 0) {
    clauses.push(`${alias}.tags && $${firstParameter + params.length}::text[]`);
    params.push(hostTags);
  }
  return { sql: `(${clauses.join(" OR ")})`, params };
}

export async function listAuthorizedHostIds(
  principal: AuthPrincipal,
  minimumRole: PlatformRole = "viewer"
) {
  const scope = hostScopeSql(principal, "hosts", 1, minimumRole);
  const result = await query<{ id: string }>(
    `SELECT hosts.id FROM docker_hosts AS hosts
     WHERE hosts.deleted_at IS NULL AND ${scope.sql}
     ORDER BY hosts.id`,
    scope.params
  );
  return result.rows.map((row) => row.id);
}
