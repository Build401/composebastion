import type { FastifyInstance } from "fastify";
import { requireRole } from "../services/auth.js";
import { renderPrometheusMetrics } from "../services/prometheusMetrics.js";
import { authenticatedReadRateLimit } from "../services/rateLimits.js";

export async function registerPrometheusMetricRoutes(app: FastifyInstance) {
  const admin = requireRole(["owner", "admin"]);
  app.get("/api/metrics", { preHandler: admin, config: { rateLimit: authenticatedReadRateLimit } }, async (_request, reply) => {
    reply.type("text/plain; version=0.0.4; charset=utf-8");
    return renderPrometheusMetrics();
  });
}
