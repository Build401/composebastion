import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireRole } from "../services/auth.js";
import { listGitWebhookDeliveries, receiveGitWebhook } from "../services/gitAutomation.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";

const sourceParamsSchema = z.object({ sourceId: z.string().uuid() });
const deliveryQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });

async function captureRawBody(request: FastifyRequest, _reply: unknown, payload: AsyncIterable<Buffer | string>) {
  const chunks: Buffer[] = [];
  for await (const chunk of payload) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  request.rawBody = Buffer.concat(chunks);
  return Readable.from(request.rawBody);
}

function mapDelivery(row: any) {
  return {
    id: row.id,
    sourceId: row.source_id,
    provider: row.provider,
    deliveryId: row.provider_delivery_id,
    commitSha: row.commit_sha,
    repository: row.repository_identity,
    ref: row.ref,
    signatureValid: row.signature_valid,
    status: row.status,
    deploymentAnalysisId: row.deployment_analysis_id ?? null,
    deploymentRunId: row.deployment_run_id ?? null,
    operationJobId: row.operation_job_id ?? null,
    error: row.error ?? null,
    receivedAt: new Date(row.received_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null
  };
}

export async function registerGitAutomationRoutes(app: FastifyInstance) {
  const operator = requireRole(["owner", "admin", "operator"]);

  app.post("/api/v1/webhooks/deployments/:sourceId", {
    preParsing: captureRawBody,
    config: { rateLimit: sensitiveMutationRateLimit }
  }, async (request, reply) => {
    const { sourceId } = sourceParamsSchema.parse(request.params);
    const result = await receiveGitWebhook(sourceId, request.rawBody ?? Buffer.alloc(0), request.headers);
    reply.code(result.duplicate || result.delivery.status === "ignored" ? 200 : 202);
    return { delivery: mapDelivery(result.delivery), duplicate: result.duplicate };
  });

  app.get("/api/deployment-sources/:sourceId/webhook-deliveries", {
    preHandler: operator,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request) => {
    const { sourceId } = sourceParamsSchema.parse(request.params);
    const { limit } = deliveryQuerySchema.parse(request.query);
    return { deliveries: (await listGitWebhookDeliveries(sourceId, limit)).map(mapDelivery) };
  });
}
