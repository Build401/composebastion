import { z } from "zod";
import { platformIdSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const gitProviderSchema = z.enum(["github", "gitlab", "gitea"]);

export const gitTriggerSchema = z.object({
  id: platformIdSchema,
  sourceId: platformIdSchema,
  provider: gitProviderSchema,
  deliveryId: z.string().min(1).max(255),
  repository: z.string().min(1),
  ref: z.string().min(1),
  commitSha: z.string().regex(/^[a-fA-F0-9]{40}([a-fA-F0-9]{24})?$/),
  state: z.enum(["received", "accepted", "ignored", "duplicate", "failed"]),
  deploymentRunId: platformIdSchema.nullable(),
  receivedAt: platformTimestampSchema
});

export const deploymentSourceAutomationSchema = z.object({
  provider: gitProviderSchema.nullable(),
  repositoryIdentity: z.string().nullable(),
  refPattern: z.string().nullable(),
  autoDeploy: z.boolean().default(false),
  pollingIntervalSeconds: z.number().int().min(60).max(86_400).default(300)
});

export type GitProvider = z.infer<typeof gitProviderSchema>;
export type GitTrigger = z.infer<typeof gitTriggerSchema>;
