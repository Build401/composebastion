import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../services/auth.js";
import { auditContextFromRequest, auditPrincipalFromRequest, writeAuditEvent } from "../services/audit.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";
import {
  createApiToken,
  createServiceAccount,
  getServiceAccount,
  listApiTokens,
  listServiceAccounts,
  revokeApiToken,
  updateServiceAccount
} from "../services/serviceAccounts.js";

const idParamsSchema = z.object({ id: z.string().uuid() });
const tokenListQuerySchema = z.object({ serviceAccountId: z.string().uuid().optional() });

export async function registerServiceAccountRoutes(app: FastifyInstance) {
  const admin = requireRole(["owner", "admin"]);

  app.get("/api/service-accounts", {
    preHandler: admin,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async () => ({ serviceAccounts: await listServiceAccounts() }));

  app.get("/api/service-accounts/:id", {
    preHandler: admin,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const serviceAccount = await getServiceAccount(id);
    if (!serviceAccount) {
      reply.code(404);
      return { error: "Service account not found" };
    }
    return { serviceAccount };
  });

  app.post("/api/service-accounts", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const principal = request.authPrincipal!;
    const serviceAccount = await createServiceAccount(
      request.body,
      principal.type === "user" ? principal.id : null,
      async (client, created) => {
        await writeAuditEvent({
          ...auditPrincipalFromRequest(request),
          action: "service_account.create",
          targetKind: "service_account",
          targetId: created.id,
          details: { maximumRole: created.maximumRole, grants: created.grants },
          ...auditContextFromRequest(request)
        }, client);
      }
    );
    reply.code(201);
    return { serviceAccount };
  });

  app.patch("/api/service-accounts/:id", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const principal = request.authPrincipal!;
    const serviceAccount = await updateServiceAccount(
      id,
      request.body,
      principal.type === "user" ? principal.id : null,
      async (client, updated) => {
        await writeAuditEvent({
          ...auditPrincipalFromRequest(request),
          action: "service_account.update",
          targetKind: "service_account",
          targetId: id,
          details: { active: updated.active, maximumRole: updated.maximumRole, grants: updated.grants },
          ...auditContextFromRequest(request)
        }, client);
      }
    );
    if (!serviceAccount) {
      reply.code(404);
      return { error: "Service account not found" };
    }
    return { serviceAccount };
  });

  app.get("/api/api-tokens", {
    preHandler: admin,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request) => {
    const { serviceAccountId } = tokenListQuerySchema.parse(request.query);
    return { tokens: await listApiTokens(serviceAccountId) };
  });

  app.post("/api/api-tokens", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const principal = request.authPrincipal!;
    const created = await createApiToken(
      request.body,
      principal.type === "user" ? principal.id : null,
      async (client, token) => {
        await writeAuditEvent({
          ...auditPrincipalFromRequest(request),
          action: "api_token.create",
          targetKind: "api_token",
          targetId: token.id,
          details: { serviceAccountId: token.serviceAccountId, expiresAt: token.expiresAt },
          ...auditContextFromRequest(request)
        }, client);
      }
    );
    reply.code(201);
    return created;
  });

  app.delete("/api/api-tokens/:id", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const token = await revokeApiToken(id, async (client, revoked) => {
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        action: "api_token.revoke",
        targetKind: "api_token",
        targetId: id,
        details: { serviceAccountId: revoked.serviceAccountId },
        ...auditContextFromRequest(request)
      }, client);
    });
    if (!token) {
      reply.code(404);
      return { error: "API token not found" };
    }
    return { token };
  });
}
