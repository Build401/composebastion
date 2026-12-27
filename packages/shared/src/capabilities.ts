import { z } from "zod";

export const capabilityKeySchema = z.enum([
  "safe_deploy",
  "git_automation",
  "outbound_agent",
  "fleet",
  "oidc",
  "notifications",
  "managed_ingress"
]);

export const capabilitySchema = z.object({
  key: capabilityKeySchema,
  enabled: z.boolean(),
  maturity: z.enum(["beta", "stable"]),
  usageCount: z.number().int().nonnegative(),
  usageTrackedLocally: z.literal(true)
});

export const capabilitiesResponseSchema = z.object({
  capabilities: z.array(capabilitySchema),
  telemetryEnabled: z.literal(false)
});

export type CapabilityKey = z.infer<typeof capabilityKeySchema>;
export type Capability = z.infer<typeof capabilitySchema>;
