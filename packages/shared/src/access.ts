import { z } from "zod";
import { platformIdSchema, platformRoleSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const principalTypeSchema = z.enum(["user", "service_account"]);
export const accessScopeTypeSchema = z.enum(["global", "host", "host_tag"]);

export const authPrincipalSchema = z.object({
  id: platformIdSchema,
  type: principalTypeSchema,
  displayName: z.string().min(1),
  maximumRole: platformRoleSchema,
  grants: z.array(z.object({
    id: platformIdSchema,
    role: platformRoleSchema,
    scopeType: accessScopeTypeSchema,
    scopeId: z.string().nullable()
  }))
});

export const accessGrantSchema = z.object({
  id: platformIdSchema,
  principalType: principalTypeSchema,
  principalId: platformIdSchema,
  role: platformRoleSchema,
  scopeType: accessScopeTypeSchema,
  scopeId: z.string().nullable(),
  createdAt: platformTimestampSchema
});

export const serviceAccountSchema = z.object({
  id: platformIdSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(500).nullable(),
  maximumRole: z.enum(["admin", "operator", "viewer"]),
  active: z.boolean(),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export const apiTokenSummarySchema = z.object({
  id: platformIdSchema,
  tokenId: z.string().min(8).max(64),
  serviceAccountId: platformIdSchema,
  name: z.string().min(1).max(120),
  expiresAt: platformTimestampSchema,
  lastUsedAt: platformTimestampSchema.nullable(),
  revokedAt: platformTimestampSchema.nullable(),
  createdAt: platformTimestampSchema
});

export type AuthPrincipal = z.infer<typeof authPrincipalSchema>;
export type AccessGrant = z.infer<typeof accessGrantSchema>;
export type ServiceAccount = z.infer<typeof serviceAccountSchema>;
export type ApiTokenSummary = z.infer<typeof apiTokenSummarySchema>;
