import type { AdminUser, AuthPrincipal } from "@composebastion/shared";

declare module "fastify" {
  interface FastifyRequest {
    user?: AdminUser;
    authPrincipal?: AuthPrincipal;
    authMethod?: "session" | "bearer";
    apiTokenId?: string;
    rawBody?: Buffer;
    requestId?: string;
  }

  interface FastifyContextConfig {
    allowBearerAuth?: boolean;
  }
}
