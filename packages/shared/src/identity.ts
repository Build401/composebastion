import { z } from "zod";
import { accessScopeTypeSchema } from "./access.js";
import { platformIdSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const oidcMappedRoleSchema = z.enum(["admin", "operator", "viewer"]);

const oidcGroupMappingShape = {
  groupValue: z.string().trim().min(1).max(255),
  role: oidcMappedRoleSchema,
  scopeType: accessScopeTypeSchema.default("global"),
  scopeId: z.string().trim().min(1).max(255).nullable().default(null)
};

export const oidcGroupMappingInputSchema = z.object(oidcGroupMappingShape).superRefine((value, ctx) => {
  if (value.scopeType === "global" && value.scopeId !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Global mappings cannot name a host or tag" });
  }
  if (value.scopeType !== "global" && value.scopeId === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Host and host-tag mappings require a scope ID" });
  }
  if (value.scopeType === "host" && value.scopeId !== null && !platformIdSchema.safeParse(value.scopeId).success) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scopeId"], message: "Host scopes require a host UUID" });
  }
});

export const oidcProviderUpdateSchema = z.object({
  issuerUrl: z.string().trim().url().max(2_048).refine((value) => value.startsWith("https://"), "OIDC issuer must use HTTPS"),
  clientId: z.string().trim().min(1).max(255),
  clientSecret: z.string().min(1).max(4_096).optional(),
  audience: z.string().trim().min(1).max(255),
  groupClaim: z.string().trim().min(1).max(255).regex(/^[A-Za-z0-9_.:-]+$/, "Group claim contains unsupported characters"),
  enabled: z.boolean(),
  allowJit: z.boolean(),
  mappings: z.array(oidcGroupMappingInputSchema).max(100)
}).superRefine((value, ctx) => {
  const keys = value.mappings.map((mapping) => `${mapping.groupValue}:${mapping.role}:${mapping.scopeType}:${mapping.scopeId ?? ""}`);
  if (new Set(keys).size !== keys.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["mappings"], message: "Duplicate OIDC group mappings are not allowed" });
  }
});

export const oidcGroupMappingSchema = z.object(oidcGroupMappingShape).extend({
  id: platformIdSchema
});

export const oidcProviderSummarySchema = z.object({
  id: platformIdSchema,
  issuerUrl: z.string().url(),
  clientId: z.string(),
  hasClientSecret: z.boolean(),
  audience: z.string(),
  groupClaim: z.string(),
  enabled: z.boolean(),
  allowJit: z.boolean(),
  mappings: z.array(oidcGroupMappingSchema),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export const oidcPublicStatusSchema = z.object({
  enabled: z.boolean(),
  issuerUrl: z.string().url().nullable()
});

export type OidcGroupMappingInput = z.infer<typeof oidcGroupMappingInputSchema>;
export type OidcGroupMapping = z.infer<typeof oidcGroupMappingSchema>;
export type OidcProviderUpdate = z.infer<typeof oidcProviderUpdateSchema>;
export type OidcProviderSummary = z.infer<typeof oidcProviderSummarySchema>;
export type OidcPublicStatus = z.infer<typeof oidcPublicStatusSchema>;
