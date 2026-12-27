import { z } from "zod";
import { platformIdSchema, platformRoleSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const principalTypeSchema = z.enum(["user", "service_account"]);
export const accessScopeTypeSchema = z.enum(["global", "host", "host_tag"]);

const serviceAccountRoleSchema = z.enum(["admin", "operator", "viewer"]);
const userRoleSchema = platformRoleSchema;

export const accessGrantInputSchema = z.object({
  role: serviceAccountRoleSchema,
  scopeType: accessScopeTypeSchema.default("global"),
  scopeId: z.string().trim().min(1).max(255).nullable().default(null)
}).superRefine((value, ctx) => {
  if (value.scopeType === "global" && value.scopeId !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Global grants cannot name a host or tag" });
  }
  if (value.scopeType !== "global" && value.scopeId === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Host and host-tag grants require a scope ID" });
  }
  if (value.scopeType === "host" && value.scopeId !== null && !platformIdSchema.safeParse(value.scopeId).success) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Host scopes require a host UUID" });
  }
});

export const userAccessGrantInputSchema = z.object({
  role: userRoleSchema,
  scopeType: accessScopeTypeSchema.default("global"),
  scopeId: z.string().trim().min(1).max(255).nullable().default(null)
}).superRefine((value, ctx) => {
  if (value.scopeType === "global" && value.scopeId !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Global grants cannot name a host or tag" });
  }
  if (value.scopeType !== "global" && value.scopeId === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Host and host-tag grants require a scope ID" });
  }
  if (value.scopeType === "host" && value.scopeId !== null && !platformIdSchema.safeParse(value.scopeId).success) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Host scopes require a host UUID" });
  }
  if (value.role === "owner" && value.scopeType !== "global") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeType"], message: "Owner grants must be global" });
  }
});

export const userAccessGrantsReplaceSchema = z.object({
  grants: z.array(userAccessGrantInputSchema).min(1).max(100)
}).superRefine((value, ctx) => {
  const keys = value.grants.map((grant) => `${grant.role}:${grant.scopeType}:${grant.scopeId ?? ""}`);
  if (new Set(keys).size !== keys.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["grants"], message: "Duplicate access grants are not allowed" });
  }
});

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
  maximumRole: serviceAccountRoleSchema,
  active: z.boolean(),
  grants: z.array(accessGrantSchema).default([]),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export const serviceAccountCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().default(null),
  maximumRole: serviceAccountRoleSchema,
  grants: z.array(accessGrantInputSchema).min(1).max(100)
});

export const serviceAccountUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  maximumRole: serviceAccountRoleSchema.optional(),
  active: z.boolean().optional(),
  grants: z.array(accessGrantInputSchema).min(1).max(100).optional()
}).refine((value) => Object.keys(value).length > 0, "At least one field is required");

export const apiTokenCreateSchema = z.object({
  serviceAccountId: platformIdSchema,
  name: z.string().trim().min(1).max(120),
  expiresInDays: z.number().int().min(1).max(365).default(90)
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
export type AccessGrantInput = z.infer<typeof accessGrantInputSchema>;
export type UserAccessGrantInput = z.infer<typeof userAccessGrantInputSchema>;
