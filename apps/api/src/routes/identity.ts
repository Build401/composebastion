import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { requireRole, setSessionCookie } from "../services/auth.js";
import { auditContextFromRequest, auditPrincipalFromRequest, writeAuditEvent } from "../services/audit.js";
import {
  beginOidcLogin,
  completeOidcLogin,
  discoverOidcProvider,
  getOidcProvider,
  getOidcPublicStatus,
  OidcLoginError,
  saveOidcProvider
} from "../services/oidc.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";

const startQuerySchema = z.object({ returnPath: z.string().max(2_048).optional() });
const callbackQuerySchema = z.object({
  code: z.string().min(1).max(8_192).optional(),
  state: z.string().min(32).max(1_024).optional(),
  error: z.string().max(255).optional()
});

function requestOrigin(request: FastifyRequest) {
  const configured = env.CORS_ORIGINS[0];
  if (configured) return new URL(configured).origin;
  const origin = `${request.protocol}://${request.headers.host ?? request.hostname}`;
  if (env.NODE_ENV === "production" && !origin.startsWith("https://")) {
    throw Object.assign(new Error("OIDC requires HTTPS in production. Configure CORS_ORIGINS and TRUST_PROXY for the public manager URL."), { statusCode: 503 });
  }
  return new URL(origin).origin;
}

function errorRedirect(reason: string) {
  const value = encodeURIComponent(reason.replace(/[^a-z0-9_-]/gi, "_").slice(0, 80));
  return `/?oidc_error=${value}`;
}

export async function registerIdentityRoutes(app: FastifyInstance) {
  const admin = requireRole(["owner", "admin"]);

  app.get("/api/auth/oidc/status", {
    config: { rateLimit: authenticatedReadRateLimit }
  }, async () => getOidcPublicStatus());

  app.get("/api/auth/oidc/start", {
    config: { rateLimit: { max: 20, timeWindow: "5 minutes" } }
  }, async (request, reply) => {
    const { returnPath } = startQuerySchema.parse(request.query);
    const callbackUrl = `${requestOrigin(request)}/api/auth/oidc/callback`;
    return reply.redirect(await beginOidcLogin(callbackUrl, returnPath));
  });

  app.get("/api/auth/oidc/callback", {
    config: { rateLimit: { max: 30, timeWindow: "5 minutes" } }
  }, async (request, reply) => {
    const callback = callbackQuerySchema.parse(request.query);
    if (callback.error || !callback.code || !callback.state) {
      await writeAuditEvent({
        action: "identity.oidc.denied",
        targetKind: "authentication",
        details: { reason: callback.error ?? "incomplete_callback" },
        ...auditContextFromRequest(request)
      });
      return reply.redirect(errorRedirect(callback.error ?? "incomplete_callback"));
    }
    try {
      const result = await completeOidcLogin(
        callback.state,
        callback.code,
        auditContextFromRequest(request),
        async (client, user) => {
          await writeAuditEvent({
            userId: user.id,
            principalType: "user",
            principalId: user.id,
            action: "identity.oidc.login",
            targetKind: "user",
            targetId: user.id,
            ...auditContextFromRequest(request)
          }, client);
        }
      );
      setSessionCookie(reply, result.session.token, result.session.expiresAt);
      return reply.redirect(result.returnPath);
    } catch (error) {
      const reason = error instanceof OidcLoginError ? error.reason : "provider_error";
      await writeAuditEvent({
        action: "identity.oidc.denied",
        targetKind: "authentication",
        details: { reason },
        ...auditContextFromRequest(request)
      });
      request.log.warn({ reason }, "OIDC login denied");
      return reply.redirect(errorRedirect(reason));
    }
  });

  app.get("/api/identity/oidc", {
    preHandler: admin,
    config: { rateLimit: authenticatedReadRateLimit, allowBearerAuth: true }
  }, async () => ({ provider: await getOidcProvider() }));

  app.put("/api/identity/oidc", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request) => {
    const principal = request.authPrincipal!;
    const provider = await saveOidcProvider(
      request.body,
      principal.type === "user" ? principal.id : null,
      async (client, saved) => {
        const audit = {
          ...auditPrincipalFromRequest(request),
          targetKind: "oidc_provider",
          targetId: saved.id,
          details: {
            issuerUrl: saved.issuerUrl,
            enabled: saved.enabled,
            allowJit: saved.allowJit,
            groupClaim: saved.groupClaim,
            mappings: saved.mappings.map(({ groupValue, role, scopeType, scopeId }) => ({ groupValue, role, scopeType, scopeId }))
          },
          ...auditContextFromRequest(request)
        } as const;
        await writeAuditEvent({ ...audit, action: "identity.oidc.configure" }, client);
        await writeAuditEvent({ ...audit, action: "identity.oidc.mapping.update" }, client);
      }
    );
    return { provider };
  });

  app.post("/api/identity/oidc/test", {
    preHandler: admin,
    config: { rateLimit: sensitiveMutationRateLimit, allowBearerAuth: true }
  }, async (request, reply) => {
    const provider = await getOidcProvider();
    if (!provider) {
      reply.code(404);
      return { error: "OIDC provider is not configured" };
    }
    const discovery = await discoverOidcProvider(provider.issuerUrl);
    await writeAuditEvent({
      ...auditPrincipalFromRequest(request),
      action: "identity.oidc.test",
      targetKind: "oidc_provider",
      targetId: provider.id,
      details: { issuerUrl: discovery.issuer },
      ...auditContextFromRequest(request)
    });
    return { ok: true, issuer: discovery.issuer };
  });
}
