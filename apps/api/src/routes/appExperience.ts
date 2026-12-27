import type { FastifyInstance, FastifyRequest } from "fastify";
import { appAccessInputSchema, appPreferenceInputSchema } from "@composebastion/shared";
import { requireAuth, requireRole } from "../services/auth.js";
import { auditContextFromRequest, writeAuditEvent } from "../services/audit.js";
import { getAppPreferences, getUiPreferences, saveAppAccess, saveAppPreference, saveUiPreferences } from "../services/appAccess.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";
import { fleetResourceQuerySchema, listFleetResources, listUnresolvedOperations, searchInventory, searchQuerySchema } from "../services/appInventory.js";

function userId(request: FastifyRequest) {
  if (!request.user || request.authPrincipal?.type !== "user") throw Object.assign(new Error("A user session is required"), { statusCode: 401 });
  return request.user.id;
}
export async function registerAppExperienceRoutes(app: FastifyInstance) {
  const viewer = requireRole(["owner", "admin", "operator", "viewer"], { allowAnyScoped: true });
  const read = { preHandler: viewer, config: { rateLimit: authenticatedReadRateLimit } };
  const write = { preHandler: viewer, config: { rateLimit: sensitiveMutationRateLimit } };
  app.put("/api/apps/:appId/access", { ...write, preHandler: viewer }, async (request) => {
    const { appId } = request.params as { appId: string };
    return saveAppAccess(appId, request.authPrincipal!, appAccessInputSchema.parse(request.body), async (client, target) => {
      await writeAuditEvent({ userId: request.user?.id, hostId: target.hostId, action: "app.access_update", targetKind: "app", targetId: target.id,
        details: { accessKey: target.accessKey }, ...auditContextFromRequest(request) }, client);
    });
  });
  app.get("/api/me/app-preferences", { ...read, preHandler: requireAuth }, async (request) => ({ preferences: await getAppPreferences(userId(request), request.authPrincipal!) }));
  app.put("/api/me/app-preferences/:appId", { ...write, preHandler: requireAuth }, async (request) => {
    const { appId } = request.params as { appId: string };
    return { preference: await saveAppPreference(userId(request), request.authPrincipal!, appId, appPreferenceInputSchema.parse(request.body)) };
  });
  app.get("/api/me/ui-preferences", { ...read, preHandler: requireAuth }, async (request) => ({ preferences: await getUiPreferences(userId(request), request.authPrincipal!) }));
  app.put("/api/me/ui-preferences", { ...write, preHandler: requireAuth }, async (request) => ({ preferences: await saveUiPreferences(userId(request), request.authPrincipal!, request.body) }));
  app.get("/api/fleet/resources", { ...read, preHandler: viewer }, async (request) => listFleetResources(fleetResourceQuerySchema.parse(request.query), request.authPrincipal!));
  app.get("/api/fleet/problems", { ...read, preHandler: viewer }, async (request) => ({ operations: await listUnresolvedOperations(request.authPrincipal!, fleetResourceQuerySchema.pick({ hostIds: true }).parse(request.query).hostIds) }));
  app.get("/api/search", { ...read, preHandler: viewer }, async (request) => searchInventory(searchQuerySchema.parse(request.query), request.authPrincipal!));
}
