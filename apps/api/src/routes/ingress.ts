import type { FastifyInstance } from "fastify";
import { idSchema } from "@composebastion/shared";
import { bearerIdempotencyKey, requireRole } from "../services/auth.js";
import { auditContextFromRequest, auditPrincipalFromRequest, writeAuditEvent } from "../services/audit.js";
import {
  createIngressGateway,
  createIngressRoute,
  disableIngressRoute,
  listIngressGateways,
  listIngressRoutes
} from "../services/ingress.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";

export async function registerIngressRoutes(app: FastifyInstance) {
  const viewer = requireRole(["owner", "admin", "operator", "viewer"], { allowAnyScoped: true });
  const operator = requireRole(["owner", "admin", "operator"], { allowAnyScoped: true });

  app.get("/api/ingress/gateways", {
    preHandler: viewer,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request) => ({ gateways: await listIngressGateways(request.authPrincipal!) }));

  app.post("/api/ingress/gateways", {
    preHandler: operator,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const principal = request.authPrincipal!;
    const idempotencyKey = bearerIdempotencyKey(request, reply);
    if (idempotencyKey === undefined) return;
    const created = await createIngressGateway(request.body, { type: principal.type, id: principal.id }, idempotencyKey, async (client, gateway) => {
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        hostId: gateway.hostId,
        action: "ingress.gateway.create",
        targetKind: "ingress_gateway",
        targetId: gateway.id,
        details: { managementMode: gateway.managementMode, provider: gateway.provider },
        ...auditContextFromRequest(request)
      }, client);
    });
    reply.code(201);
    return created;
  });

  app.get("/api/ingress/routes", {
    preHandler: viewer,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request) => ({ routes: await listIngressRoutes(request.authPrincipal!) }));

  app.post("/api/ingress/routes", {
    preHandler: operator,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const principal = request.authPrincipal!;
    const idempotencyKey = bearerIdempotencyKey(request, reply);
    if (idempotencyKey === undefined) return;
    const created = await createIngressRoute(request.body, { type: principal.type, id: principal.id }, idempotencyKey, async (client, route) => {
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        hostId: route.hostId,
        action: "ingress.route.create",
        targetKind: "ingress_route",
        targetId: route.id,
        details: { stackId: route.stackId, domain: route.domain, path: route.path, tlsEnabled: route.tlsEnabled },
        ...auditContextFromRequest(request)
      }, client);
    });
    reply.code(201);
    return created;
  });

  app.delete("/api/ingress/routes/:id", {
    preHandler: operator,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    const principal = request.authPrincipal!;
    const idempotencyKey = bearerIdempotencyKey(request, reply);
    if (idempotencyKey === undefined) return;
    const disabled = await disableIngressRoute(id, { type: principal.type, id: principal.id }, idempotencyKey, async (client, route) => {
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        hostId: route.hostId,
        action: "ingress.route.disable",
        targetKind: "ingress_route",
        targetId: route.id,
        details: { stackId: route.stackId, configurationLabelsRemoved: true },
        ...auditContextFromRequest(request)
      }, client);
    });
    if (!disabled) {
      reply.code(404);
      return { error: "Ingress route not found" };
    }
    return disabled;
  });
}
