import type { FastifyInstance } from "fastify";
import { requireRole } from "../services/auth.js";
import { listCapabilities } from "../services/capabilities.js";

export async function registerCapabilityRoutes(app: FastifyInstance) {
  app.get("/api/capabilities", {
    preHandler: requireRole(["owner", "admin", "operator", "viewer"]),
    config: { allowBearerAuth: true }
  }, async () => ({
    capabilities: await listCapabilities(),
    telemetryEnabled: false as const
  }));
}
