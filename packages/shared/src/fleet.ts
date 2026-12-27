import { z } from "zod";
import { deploymentRunStateSchema } from "./deploymentRuns.js";
import { outboundAgentStatusSchema } from "./outboundAgents.js";
import { platformIdSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const fleetHostSummarySchema = z.object({
  hostId: platformIdSchema,
  name: z.string(),
  tags: z.array(z.string()),
  connectivity: z.enum(["online", "stale", "offline", "unknown"]),
  agentStatus: outboundAgentStatusSchema.nullable(),
  versionCompatible: z.boolean().nullable(),
  resources: z.record(z.string(), z.number()),
  healthyContainers: z.number().int().nonnegative(),
  unhealthyContainers: z.number().int().nonnegative(),
  healthyStacks: z.number().int().nonnegative(),
  unhealthyStacks: z.number().int().nonnegative(),
  imageUpdates: z.number().int().nonnegative(),
  recoveryReady: z.boolean(),
  activeAlerts: z.number().int().nonnegative(),
  latestDeploymentState: deploymentRunStateSchema.nullable(),
  observedAt: platformTimestampSchema,
  stale: z.boolean()
});

export const fleetSummarySchema = z.object({
  generatedAt: platformTimestampSchema,
  hosts: z.array(fleetHostSummarySchema),
  totals: z.object({
    hosts: z.number().int().nonnegative(),
    online: z.number().int().nonnegative(),
    stale: z.number().int().nonnegative(),
    offline: z.number().int().nonnegative(),
    activeAlerts: z.number().int().nonnegative()
  })
});

export type FleetHostSummary = z.infer<typeof fleetHostSummarySchema>;
export type FleetSummary = z.infer<typeof fleetSummarySchema>;
