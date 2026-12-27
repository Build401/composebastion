import { z } from "zod";
import { platformIdSchema, platformTimestampSchema } from "./platformPrimitives.js";

const ingressDomainSchema = z.string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(253)
  .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/, "Enter a lowercase DNS hostname");

export const ingressGatewayCreateSchema = z.object({
  hostId: platformIdSchema,
  name: z.string().trim().min(1).max(120),
  managementMode: z.enum(["existing", "managed"]),
  networkName: z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/).default("composebastion-ingress"),
  httpPort: z.coerce.number().int().min(1).max(65535).default(80),
  httpsPort: z.coerce.number().int().min(1).max(65535).default(443),
  acmeEmail: z.string().trim().email().optional()
}).superRefine((value, ctx) => {
  if (value.managementMode === "managed" && !value.acmeEmail) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["acmeEmail"], message: "ACME email is required for a managed gateway" });
  }
  if (value.httpPort === value.httpsPort) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["httpsPort"], message: "HTTP and HTTPS ports must be different" });
  }
});

export const ingressRouteCreateSchema = z.object({
  gatewayId: platformIdSchema,
  stackId: platformIdSchema,
  serviceName: z.string().trim().min(1).max(120),
  domain: ingressDomainSchema,
  path: z.string().trim().startsWith("/").max(512)
    .regex(/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/, "Path contains characters that cannot be represented safely in a Traefik rule")
    .default("/"),
  targetPort: z.coerce.number().int().min(1).max(65535),
  tlsEnabled: z.boolean().default(true),
  certificateResolver: z.string().trim().min(1).max(120).nullable().optional()
}).transform((value) => ({
  ...value,
  certificateResolver: value.tlsEnabled ? (value.certificateResolver ?? "letsencrypt") : null
}));

export const ingressValidationEvidenceSchema = z.object({
  checkedAt: platformTimestampSchema,
  blockers: z.array(z.string()),
  warnings: z.array(z.string()),
  checks: z.record(z.string(), z.unknown()).default({})
});

export const ingressGatewaySchema = z.object({
  id: platformIdSchema,
  hostId: platformIdSchema,
  name: z.string().min(1).max(120),
  provider: z.literal("traefik_v3"),
  managementMode: z.enum(["existing", "managed"]),
  status: z.enum(["pending", "ready", "warning", "failed", "disabled"]),
  composeStackId: platformIdSchema.nullable(),
  config: z.record(z.string(), z.unknown()),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export const ingressRouteSchema = z.object({
  id: platformIdSchema,
  gatewayId: platformIdSchema,
  hostId: platformIdSchema,
  stackId: platformIdSchema,
  serviceName: z.string().min(1),
  domain: z.string().min(1),
  path: z.string().startsWith("/").default("/"),
  targetPort: z.number().int().min(1).max(65535),
  tlsEnabled: z.boolean(),
  certificateResolver: z.string().nullable(),
  healthProbeUrl: z.string().url().nullable(),
  managedLabelKeys: z.array(z.string()),
  status: z.enum(["pending", "active", "warning", "failed", "disabled"]),
  validationEvidence: ingressValidationEvidenceSchema,
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export type IngressGateway = z.infer<typeof ingressGatewaySchema>;
export type IngressRoute = z.infer<typeof ingressRouteSchema>;
export type IngressGatewayCreate = z.input<typeof ingressGatewayCreateSchema>;
export type IngressRouteCreate = z.input<typeof ingressRouteCreateSchema>;
export type IngressValidationEvidence = z.infer<typeof ingressValidationEvidenceSchema>;
