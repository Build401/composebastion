import { z } from "zod";
import { platformIdSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const ingressGatewaySchema = z.object({
  id: platformIdSchema,
  hostId: platformIdSchema,
  name: z.string().min(1).max(120),
  provider: z.literal("traefik_v3"),
  managementMode: z.enum(["existing", "managed"]),
  status: z.enum(["pending", "ready", "warning", "failed", "disabled"]),
  config: z.record(z.unknown()),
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
  status: z.enum(["pending", "active", "warning", "failed", "disabled"]),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export type IngressGateway = z.infer<typeof ingressGatewaySchema>;
export type IngressRoute = z.infer<typeof ingressRouteSchema>;
