import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../services/auth.js";
import { getFleetSummary } from "../services/fleet.js";
import { authenticatedReadRateLimit } from "../services/rateLimits.js";

const filtersSchema = z.object({
  tag: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["online", "stale", "offline", "unknown"]).optional()
});

export async function registerFleetRoutes(app: FastifyInstance) {
  app.get("/api/fleet/summary", {
    preHandler: requireRole(["owner", "admin", "operator", "viewer"], { allowAnyScoped: true }),
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async (request) => getFleetSummary(filtersSchema.parse(request.query), request.authPrincipal));
}
