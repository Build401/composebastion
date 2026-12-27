import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../services/auth.js";
import { auditContextFromRequest, auditPrincipalFromRequest, writeAuditEvent } from "../services/audit.js";
import { listAccessGrants, replaceUserAccessGrants } from "../services/accessGrants.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";

const listQuerySchema = z.object({
  principalType: z.enum(["user", "service_account"]).optional(),
  principalId: z.string().uuid().optional()
});
const userParamsSchema = z.object({ userId: z.string().uuid() });

export async function registerAccessGrantRoutes(app: FastifyInstance) {
  const admin = requireRole(["owner", "admin"]);

  app.get("/api/access-grants", {
    preHandler: admin,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request) => ({ grants: await listAccessGrants(listQuerySchema.parse(request.query)) }));

  app.put("/api/access-grants/users/:userId", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const { userId } = userParamsSchema.parse(request.params);
    const principal = request.authPrincipal!;
    const grants = await replaceUserAccessGrants(
      userId,
      request.body,
      principal.type === "user" ? principal.id : null,
      async (client, changed) => {
        await writeAuditEvent({
          ...auditPrincipalFromRequest(request),
          action: "access_grant.update",
          targetKind: "user",
          targetId: userId,
          details: { grants: changed.map(({ role, scopeType, scopeId }) => ({ role, scopeType, scopeId })) },
          ...auditContextFromRequest(request)
        }, client);
      }
    );
    if (!grants) {
      reply.code(404);
      return { error: "User not found." };
    }
    return { grants };
  });
}
