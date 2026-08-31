import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { FastifyReply, FastifyRequest } from "fastify";
import { v4 as uuid } from "uuid";
import type { AdminUser } from "@composebastion/shared";
import type { PoolClient } from "pg";
import { env } from "../config/env.js";
import { query, withTransaction } from "../db/pool.js";
import { sendApiError } from "./apiError.js";
import { seedDemoWorkspace } from "./demo.js";
import { mapAdmin } from "./mappers.js";
import { authenticateApiToken } from "./serviceAccounts.js";
import {
  effectiveAnyScopedRole,
  effectiveGlobalRole,
  effectiveHostRole,
  getAuthorizationHost,
  loadUserPrincipal,
  roleRank,
  roleIsAllowed,
  type PlatformRole
} from "./authorization.js";

const SESSION_COOKIE = "cb_session";
const SESSION_DAYS = 7;
// Keep unknown-account login attempts on the same bcrypt work factor as real
// accounts so response timing does not disclose whether an identifier exists.
const UNKNOWN_ACCOUNT_PASSWORD_HASH =
  "$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6Ttx1KnmK2w2S7tVY6B7cXWVCI0e.";
// Serialize bootstrap with account mutations that can change the active-owner
// invariant. The transaction-scoped lock is shared by every API replica.
export const OWNER_INVARIANT_LOCK_KEY = 763_291_407;

type SessionContext = {
  ipAddress?: string | null;
  userAgent?: string | null;
};

type InitialAdminInput = {
  email?: string;
  username?: string;
  password: string;
  name?: string;
};

async function prepareInitialAdmin(input: InitialAdminInput) {
  const username = input.username?.trim().toLowerCase() || null;
  const email = input.email?.trim().toLowerCase()
    || (username ? `${username}@local.composebastion` : null);
  if (!email) throw new Error("Username or email is required");
  return {
    username,
    email,
    name: input.name ?? null,
    passwordHash: await bcrypt.hash(input.password, 12)
  };
}

async function insertInitialAdmin(
  client: PoolClient,
  prepared: Awaited<ReturnType<typeof prepareInitialAdmin>>,
  onChanged?: (
    client: PoolClient,
    user: ReturnType<typeof mapAdmin>
  ) => Promise<void>
) {
  await client.query("SELECT pg_advisory_xact_lock($1)", [OWNER_INVARIANT_LOCK_KEY]);
  const existing = await client.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM admin_users"
  );
  if (Number(existing.rows[0]?.count ?? 0) > 0) {
    throw Object.assign(new Error("Initial admin already exists"), { statusCode: 409 });
  }

  const result = await client.query(
    `INSERT INTO admin_users (id, name, username, email, password_hash, role)
     VALUES ($1, $2, $3, $4, $5, 'owner')
     RETURNING id, name, username, email, role, is_active, created_at`,
    [
      uuid(),
      prepared.name,
      prepared.username,
      prepared.email,
      prepared.passwordHash
    ]
  );
  const user = mapAdmin(result.rows[0]);
  await client.query(
    `INSERT INTO access_grants (id, user_id, role, scope_type, created_by)
     VALUES ($1, $2, 'owner', 'global', $2)`,
    [uuid(), user.id]
  );
  await onChanged?.(client, user);
  return user;
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function adminCount() {
  const result = await query<{ count: string }>("SELECT count(*) FROM admin_users");
  return Number(result.rows[0]?.count ?? 0);
}

export async function createAdmin(
  input: InitialAdminInput,
  onChanged?: (
    client: PoolClient,
    user: ReturnType<typeof mapAdmin>
  ) => Promise<void>,
  transactionClient?: PoolClient
) {
  const prepared = await prepareInitialAdmin(input);
  const create = (client: PoolClient) =>
    insertInitialAdmin(client, prepared, onChanged);
  return transactionClient ? create(transactionClient) : withTransaction(create);
}

export async function verifyAdmin(identifier: string, password: string) {
  const normalized = identifier.trim().toLowerCase();
  const result = await query<any>(
    "SELECT * FROM admin_users WHERE is_active = true AND local_login_enabled = true AND (lower(email) = $1 OR lower(username) = $1)",
    [normalized]
  );
  const row = result.rows[0];
  const valid = await bcrypt.compare(
    password,
    row?.password_hash ?? UNKNOWN_ACCOUNT_PASSWORD_HASH
  );
  return row && valid ? mapAdmin(row) : null;
}

function mapSession(row: any) {
  return {
    id: row.id,
    ipAddress: row.ip_address ?? null,
    userAgent: row.user_agent ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
    expiresAt: new Date(row.expires_at).toISOString(),
    current: Boolean(row.current)
  };
}

export async function createSession(userId: string, context: SessionContext = {}) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, ip_address, user_agent, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())`,
    [uuid(), userId, hashToken(token), expiresAt, context.ipAddress ?? null, context.userAgent ?? null]
  );
  return { token, expiresAt };
}

export async function createLoginSession(
  userId: string,
  context: SessionContext = {},
  onCreated?: (client: PoolClient) => Promise<void>,
  transactionClient?: PoolClient
) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const create = async (client: PoolClient) => {
    await client.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, ip_address, user_agent, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())`,
      [uuid(), userId, hashToken(token), expiresAt, context.ipAddress ?? null, context.userAgent ?? null]
    );
    await client.query(
      "UPDATE admin_users SET last_login_at = now() WHERE id = $1",
      [userId]
    );
    await onCreated?.(client);
    return { token, expiresAt };
  };
  return transactionClient ? create(transactionClient) : withTransaction(create);
}

export async function setupInitialAdmin(
  input: InitialAdminInput & {
    includeDemoData?: boolean;
  },
  context: SessionContext = {},
  onCreated?: (
    client: PoolClient,
    user: ReturnType<typeof mapAdmin>
  ) => Promise<void>
) {
  // Password hashing deliberately completes before BEGIN so bootstrap does not
  // hold a scarce database connection during bcrypt's CPU-bound work.
  const prepared = await prepareInitialAdmin(input);
  return withTransaction(async (client) => {
    const user = await insertInitialAdmin(client, prepared, onCreated);
    if (input.includeDemoData) {
      await seedDemoWorkspace(user.id, {
        ...context,
        source: "setup"
      }, client);
    }
    const session = await createLoginSession(user.id, context, undefined, client);
    return { user, session };
  });
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: env.SECURE_COOKIES,
    expires: expiresAt
  });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

export async function readSession(
  request: FastifyRequest,
  options: { touch?: boolean } = {}
) {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = hashToken(token);

  const result = await query(
    `SELECT admin_users.id, admin_users.name, admin_users.username, admin_users.email, admin_users.role,
            admin_users.is_active, admin_users.last_login_at, admin_users.created_at
     FROM sessions
     JOIN admin_users ON admin_users.id = sessions.user_id
     WHERE sessions.token_hash = $1 AND sessions.expires_at > now() AND admin_users.is_active = true`,
    [tokenHash]
  );
  if (!result.rows[0]) return null;
  if (options.touch !== false) {
    await query(
      "UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '60 seconds')",
      [tokenHash]
    );
  }
  return mapAdmin(result.rows[0]);
}

export async function destroySession(
  token?: string,
  onChanged?: (client: PoolClient, userId: string) => Promise<void>
) {
  if (!token) return false;
  return withTransaction(async (client) => {
    const deleted = await client.query<{ user_id: string }>(
      "DELETE FROM sessions WHERE token_hash = $1 RETURNING user_id",
      [hashToken(token)]
    );
    const userId = deleted.rows[0]?.user_id;
    if (!userId) return false;
    await onChanged?.(client, userId);
    return true;
  });
}

export async function destroyAllSessionsForUser(
  userId: string,
  onChanged?: (client: PoolClient) => Promise<void>
) {
  return withTransaction(async (client) => {
    await client.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    await onChanged?.(client);
  });
}

export async function listSessionsForUser(userId: string, currentTokenHash: string) {
  const result = await query(
    `SELECT id, ip_address, user_agent, created_at, last_seen_at, expires_at, (token_hash = $2) AS current
     FROM sessions
     WHERE user_id = $1 AND expires_at > now()
     ORDER BY last_seen_at DESC NULLS LAST, created_at DESC`,
    [userId, currentTokenHash]
  );
  return result.rows.map(mapSession);
}

export async function revokeSessionForUser(
  sessionId: string,
  userId: string,
  currentTokenHash = "",
  onChanged?: (
    client: PoolClient,
    result: { revoked: true; wasCurrent: boolean }
  ) => Promise<void>
) {
  return withTransaction(async (client) => {
    const result = await client.query<{ token_hash: string }>(
      "DELETE FROM sessions WHERE id = $1 AND user_id = $2 RETURNING token_hash",
      [sessionId, userId]
    );
    const tokenHash = result.rows[0]?.token_hash;
    if (!tokenHash) return { revoked: false, wasCurrent: false } as const;
    const revoked = {
      revoked: true,
      wasCurrent: tokenHash === currentTokenHash
    } as const;
    await onChanged?.(client, revoked);
    return revoked;
  });
}

export async function deleteExpiredSessions() {
  await query("DELETE FROM sessions WHERE expires_at < now()");
}

export async function touchLastLogin(userId: string) {
  await query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [userId]);
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer ")) {
    if (!request.routeOptions.config.allowBearerAuth) {
      sendApiError(reply, 403, "FORBIDDEN", "API tokens cannot call this endpoint");
      return;
    }
    const authenticated = await authenticateApiToken(authorization.slice("Bearer ".length));
    if (!authenticated) {
      sendApiError(reply, 401, "AUTH_REQUIRED", "Invalid or expired API token");
      return;
    }
    request.user = authenticated.user;
    request.authPrincipal = authenticated.principal;
    request.authMethod = "bearer";
    request.apiTokenId = authenticated.token.id;
    return;
  }
  const user = await readSession(request);
  if (!user) {
    sendApiError(reply, 401, "AUTH_REQUIRED", "Authentication required");
    return;
  }
  request.user = user;
  request.authPrincipal = await loadUserPrincipal(user);
  request.authMethod = "session";
}

async function requestHostIds(request: FastifyRequest): Promise<string[]> {
  const params = (request.params ?? {}) as Record<string, unknown>;
  const body = request.body && typeof request.body === "object" ? request.body as Record<string, unknown> : {};
  const queryInput = request.query && typeof request.query === "object" ? request.query as Record<string, unknown> : {};
  const relatedHostIds = [body.sourceHostId, body.targetHostId, body.destinationHostId]
    .filter((value): value is string => typeof value === "string");
  const scoped = (hostIds: string[] = []) => [...new Set([...hostIds, ...relatedHostIds])];
  if (typeof params.hostId === "string") return scoped([params.hostId]);
  if (typeof body.hostId === "string") return scoped([body.hostId]);
  if (typeof queryInput.hostId === "string") return scoped([queryInput.hostId]);
  const route = request.routeOptions.url ?? "";
  if (route.includes("/hosts/:id") && typeof params.id === "string") return scoped([params.id]);
  if (typeof body.stackId === "string") {
    const stack = await query<{ host_id: string }>("SELECT host_id FROM compose_stacks WHERE id = $1", [body.stackId]);
    return scoped(stack.rows[0]?.host_id ? [stack.rows[0].host_id] : []);
  }
  if (route.includes("/deployment-runs/:id") && typeof params.id === "string") {
    const run = await query<{ host_id: string }>("SELECT host_id FROM deployment_runs WHERE id = $1", [params.id]);
    return scoped(run.rows[0]?.host_id ? [run.rows[0].host_id] : []);
  }
  if (route.includes("/deployment-sources/:id") && typeof params.id === "string") {
    const source = await query<{ host_id: string }>(
      "SELECT DISTINCT host_id FROM compose_stacks WHERE deployment_source_id = $1 ORDER BY host_id",
      [params.id]
    );
    return scoped(source.rows.map((row) => row.host_id));
  }
  if (route.includes("/deployment-sources/:sourceId") && typeof params.sourceId === "string") {
    const source = await query<{ host_id: string }>(
      "SELECT DISTINCT host_id FROM compose_stacks WHERE deployment_source_id = $1 ORDER BY host_id",
      [params.sourceId]
    );
    return scoped(source.rows.map((row) => row.host_id));
  }
  if (route.includes("/ingress/gateways/:id") && typeof params.id === "string") {
    const gateway = await query<{ host_id: string }>("SELECT host_id FROM ingress_gateways WHERE id = $1", [params.id]);
    return scoped(gateway.rows[0]?.host_id ? [gateway.rows[0].host_id] : []);
  }
  if (route.includes("/ingress/routes/:id") && typeof params.id === "string") {
    const ingressRoute = await query<{ host_id: string }>("SELECT host_id FROM ingress_routes WHERE id = $1", [params.id]);
    return scoped(ingressRoute.rows[0]?.host_id ? [ingressRoute.rows[0].host_id] : []);
  }
  if (route.includes("/jobs/:id") && typeof params.id === "string") {
    const job = await query<{ host_id: string }>("SELECT host_id FROM operation_jobs WHERE id = $1", [params.id]);
    return scoped(job.rows[0]?.host_id ? [job.rows[0].host_id] : []);
  }
  if (route.includes("/backups/:id") && typeof params.id === "string") {
    const backup = await query<{ host_id: string }>("SELECT host_id FROM backups WHERE id = $1", [params.id]);
    return scoped(backup.rows[0]?.host_id ? [backup.rows[0].host_id] : []);
  }
  if (route.includes("/apps/:appId") && typeof params.appId === "string") {
    const [kind, identity] = decodeURIComponent(params.appId).split(":", 2);
    if (!identity) return scoped();
    if (kind === "stack") {
      const stack = await query<{ host_id: string }>("SELECT host_id FROM compose_stacks WHERE id = $1", [identity]);
      return scoped(stack.rows[0]?.host_id ? [stack.rows[0].host_id] : []);
    }
    if (kind === "container") {
      const container = await query<{ host_id: string }>("SELECT host_id FROM resource_snapshots WHERE id = $1", [identity]);
      return scoped(container.rows[0]?.host_id ? [container.rows[0].host_id] : []);
    }
    if (kind === "git") {
      const repository = await query<{ default_host_id: string }>("SELECT default_host_id FROM github_repositories WHERE id = $1", [identity]);
      return scoped(repository.rows[0]?.default_host_id ? [repository.rows[0].default_host_id] : []);
    }
  }
  if (route.includes("/recovery/points/:id") && typeof params.id === "string") {
    const point = await query<{ host_id: string }>("SELECT host_id FROM recovery_points WHERE id = $1", [params.id]);
    return scoped(point.rows[0]?.host_id ? [point.rows[0].host_id] : []);
  }
  return scoped();
}

function applyEffectiveRole(request: FastifyRequest, role: PlatformRole) {
  if (request.user) request.user = { ...request.user, role };
}

export function requireRole(
  roles: AdminUser["role"][],
  options: { allowAnyScoped?: boolean; includeDeletedHosts?: boolean } = {}
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(request, reply);
    if (reply.sent) return;
    const principal = request.authPrincipal!;
    const hostIds = [...new Set(await requestHostIds(request))];
    const hosts = await Promise.all(hostIds.map((hostId) => getAuthorizationHost(hostId, {
      includeDeleted: options.includeDeletedHosts
    })));
    const hostRoles = hosts.map((host) => host ? effectiveHostRole(principal, host) : null);
    const effectiveRole = hostIds.length > 0
      ? hostRoles.reduce<PlatformRole | null>((lowest, role) => (
          !role || (lowest && roleRank[lowest] <= roleRank[role]) ? lowest : role
        ), null)
      : options.allowAnyScoped
        ? effectiveAnyScopedRole(principal)
        : effectiveGlobalRole(principal);
    if (!request.user || hosts.some((host) => !host) || hostRoles.some((role) => !roleIsAllowed(role, roles)) || !roleIsAllowed(effectiveRole, roles)) {
      sendApiError(reply, 403, "FORBIDDEN", "Insufficient permissions");
      return;
    }
    applyEffectiveRole(request, effectiveRole!);
  };
}

/** Allow a scoped principal into a list endpoint whose service query applies a host predicate. */
export function requireAnyScopedRole(roles: AdminUser["role"][]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(request, reply);
    if (reply.sent) return;
    const effectiveRole = effectiveAnyScopedRole(request.authPrincipal!);
    if (!request.user || !roleIsAllowed(effectiveRole, roles)) {
      sendApiError(reply, 403, "FORBIDDEN", "Insufficient permissions");
      return;
    }
    applyEffectiveRole(request, effectiveRole!);
  };
}

export function bearerIdempotencyKey(request: FastifyRequest, reply: FastifyReply) {
  if (request.authMethod !== "bearer") return null;
  const value = request.headers["idempotency-key"];
  if (typeof value !== "string" || !value.trim() || value.trim().length > 255) {
    sendApiError(reply, 400, "VALIDATION_FAILED", "Bearer-authenticated work requests require an Idempotency-Key header");
    return undefined;
  }
  return value.trim();
}
