import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bearerIdempotencyKey, requireRole } from "../services/auth.js";
import { auditContextFromRequest, writeAuditEvent } from "../services/audit.js";
import {
  approveDeploymentRun,
  cancelDeploymentRun,
  getDeploymentRun,
  listDeploymentRuns,
  planDeploymentRun
} from "../services/deploymentRuns.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";

const idParamsSchema = z.object({ id: z.string().uuid() });
const listQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });

export async function registerDeploymentRunRoutes(app: FastifyInstance) {
  const viewer = requireRole(["owner", "admin", "operator", "viewer"]);
  const scopedViewer = requireRole(["owner", "admin", "operator", "viewer"], { allowAnyScoped: true });
  const operator = requireRole(["owner", "admin", "operator"]);

  app.get("/api/deployment-runs", {
    preHandler: scopedViewer,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request) => {
    const { limit } = listQuerySchema.parse(request.query);
    return { runs: await listDeploymentRuns(limit, request.authPrincipal) };
  });

  app.get("/api/deployment-runs/:id", {
    preHandler: viewer,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const detail = await getDeploymentRun(id, request.authPrincipal);
    if (!detail) {
      reply.code(404);
      return { error: "Deployment run not found" };
    }
    return detail;
  });

  app.post("/api/deployment-runs", {
    preHandler: operator,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const idempotencyKey = bearerIdempotencyKey(request, reply);
    if (reply.sent) return;
    const principal = request.authPrincipal!;
    const body = idempotencyKey
      ? { ...(request.body as Record<string, unknown>), idempotencyKey }
      : request.body;
    const run = await planDeploymentRun(body, principal, async (client, planned) => {
      await writeAuditEvent({
        userId: principal.type === "user" ? principal.id : null,
        principalType: principal.type,
        principalId: principal.id,
        serviceAccountId: principal.type === "service_account" ? principal.id : null,
        hostId: planned.hostId,
        action: "deployment_run.plan",
        targetKind: "deployment_run",
        targetId: planned.id,
        details: { stackId: planned.stackId, imageLockDigest: planned.imageLockDigest },
        ...auditContextFromRequest(request)
      }, client);
    });
    reply.code(201);
    return { run };
  });

  app.post("/api/deployment-runs/:id/approve", {
    preHandler: operator,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    bearerIdempotencyKey(request, reply);
    if (reply.sent) return;
    const principal = request.authPrincipal!;
    const result = await approveDeploymentRun(id, principal, async (client, run) => {
      await writeAuditEvent({
        userId: principal.type === "user" ? principal.id : null,
        principalType: principal.type,
        principalId: principal.id,
        serviceAccountId: principal.type === "service_account" ? principal.id : null,
        hostId: run.hostId,
        action: "deployment_run.approve",
        targetKind: "deployment_run",
        targetId: id,
        ...auditContextFromRequest(request)
      }, client);
    });
    reply.code(202);
    return result;
  });

  app.post("/api/deployment-runs/:id/cancel", {
    preHandler: operator,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const principal = request.authPrincipal!;
    const run = await cancelDeploymentRun(id, principal, async (client, cancelled) => {
      await writeAuditEvent({
        userId: principal.type === "user" ? principal.id : null,
        principalType: principal.type,
        principalId: principal.id,
        serviceAccountId: principal.type === "service_account" ? principal.id : null,
        hostId: cancelled.hostId,
        action: "deployment_run.cancel",
        targetKind: "deployment_run",
        targetId: id,
        details: { state: cancelled.state },
        ...auditContextFromRequest(request)
      }, client);
    });
    return { run };
  });
}
