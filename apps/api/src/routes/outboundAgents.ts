import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { agentEnrollmentCreateSchema } from "@composebastion/shared";
import { z } from "zod";
import { env } from "../config/env.js";
import { bearerIdempotencyKey, requireRole } from "../services/auth.js";
import { auditContextFromRequest, auditPrincipalFromRequest, writeAuditEvent } from "../services/audit.js";
import {
  attachOutboundAgentSocket,
  consumeAgentEnrollment,
  createAgentEnrollment,
  listAgentEnrollments,
  listOutboundAgents,
  revokeOutboundAgent,
  rotateOutboundAgentCredential
} from "../services/outboundAgents.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";

const idParamsSchema = z.object({ id: z.string().uuid() });

function managerUrl(request: { protocol: string; hostname: string; headers: Record<string, unknown> }) {
  const host = typeof request.headers.host === "string" ? request.headers.host : request.hostname;
  return `${request.protocol}://${host}`;
}

export async function registerOutboundAgentRoutes(app: FastifyInstance) {
  const viewer = requireRole(["owner", "admin", "operator", "viewer"]);
  const admin = requireRole(["owner", "admin"]);

  app.get("/api/agent-enrollments", {
    preHandler: admin,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async () => ({ enrollments: await listAgentEnrollments() }));

  app.post("/api/agent-enrollments", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const body = agentEnrollmentCreateSchema.parse(request.body);
    const principal = request.authPrincipal!;
    const created = await createAgentEnrollment(
      body,
      principal.type === "user" ? principal.id : null,
      async (client, result) => {
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        hostId: result.hostId,
        action: "agent.enrollment.create",
        targetKind: "agent_enrollment",
        targetId: result.enrollmentId,
        ...auditContextFromRequest(request)
      }, client);
      }
    );
    reply.code(201);
    return { ...created, managerUrl: managerUrl(request) };
  });

  const consume = async (request: FastifyRequest, reply: FastifyReply) => {
    if (env.NODE_ENV === "production" && request.protocol !== "https") {
      reply.code(400);
      return { error: "Production outbound-agent enrollment requires HTTPS." };
    }
    const consumed = await consumeAgentEnrollment(request.body);
    reply.code(201);
    return consumed;
  };
  app.post("/api/agent-enrollments/consume", { config: { rateLimit: sensitiveMutationRateLimit } }, consume);
  app.post("/api/v1/agent-enrollments/consume", { config: { rateLimit: sensitiveMutationRateLimit } }, consume);

  const requireSecureAgentTransport = async (request: FastifyRequest, reply: FastifyReply) => {
    if (env.NODE_ENV === "production" && request.protocol !== "https") {
      reply.code(400).send({ error: "Production outbound agents require WSS." });
    }
  };

  app.get("/api/agents", {
    preHandler: viewer,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async () => ({ agents: await listOutboundAgents() }));

  app.post("/api/agents/:id/rotate-credential", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    bearerIdempotencyKey(request, reply);
    if (reply.sent) return;
    const { id } = idParamsSchema.parse(request.params);
    const rotated = await rotateOutboundAgentCredential(id);
    if (!rotated) {
      reply.code(404);
      return { error: "Outbound agent not found." };
    }
    await writeAuditEvent({
      ...auditPrincipalFromRequest(request),
      hostId: rotated.hostId,
      action: "agent.credential.rotate",
      targetKind: "outbound_agent",
      targetId: id,
      details: { overlapEndsAt: rotated.overlapEndsAt },
      ...auditContextFromRequest(request)
    });
    return rotated;
  });

  app.post("/api/agents/:id/revoke", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const revoked = await revokeOutboundAgent(id);
    if (!revoked) {
      reply.code(404);
      return { error: "Outbound agent not found." };
    }
    await writeAuditEvent({
      ...auditPrincipalFromRequest(request),
      hostId: revoked.hostId,
      action: "agent.revoke",
      targetKind: "outbound_agent",
      targetId: id,
      ...auditContextFromRequest(request)
    });
    return { agent: revoked };
  });

  app.get("/api/v1/agents/connect", {
    websocket: true,
    preHandler: requireSecureAgentTransport,
    config: { rateLimit: sensitiveMutationRateLimit }
  }, (socket) => {
    attachOutboundAgentSocket(socket);
  });
}
