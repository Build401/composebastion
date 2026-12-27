import { z } from "zod";
import { platformIdSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const deploymentRunStateSchema = z.enum([
  "planned",
  "awaiting_approval",
  "preparing",
  "deploying",
  "verifying",
  "succeeded",
  "rolling_back",
  "rolled_back",
  "failed",
  "rollback_failed",
  "cancelled"
]);

export const deploymentPolicySchema = z.object({
  approvalMode: z.enum(["manual", "automatic"]).default("manual"),
  recoveryMode: z.enum(["required", "not_required"]).default("required"),
  automaticConfigurationRollback: z.boolean().default(true)
});

export const deploymentHealthGateSchema = z.object({
  timeoutSeconds: z.number().int().min(30).max(3600).default(300),
  runningStabilitySeconds: z.number().int().min(5).max(300).default(30),
  probeUrl: z.string().url().nullable().default(null),
  probeSuccesses: z.number().int().min(1).max(10).default(3),
  probeIntervalSeconds: z.number().int().min(1).max(60).default(5),
  validateTls: z.boolean().default(true)
});

export const deploymentRunSchema = z.object({
  id: platformIdSchema,
  stackId: platformIdSchema.nullable(),
  hostId: platformIdSchema,
  targetKey: z.string().min(1).max(255),
  sourceId: platformIdSchema.nullable(),
  state: deploymentRunStateSchema,
  sourceRevision: z.string().min(1).nullable(),
  uploadedSourceDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  composeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  environmentDigest: z.string().regex(/^[a-f0-9]{64}$/),
  imageLockDigest: z.string().regex(/^[a-f0-9]{64}$/),
  resolvedImages: z.record(z.string(), z.string()),
  previousStackVersionId: platformIdSchema.nullable(),
  triggerPrincipalType: z.enum(["user", "service_account", "system"]),
  triggerPrincipalId: platformIdSchema.nullable(),
  idempotencyKey: z.string().min(1).max(255),
  recoveryPointId: platformIdSchema.nullable(),
  policy: deploymentPolicySchema,
  healthGate: deploymentHealthGateSchema,
  plan: z.record(z.string(), z.unknown()),
  healthEvidence: z.record(z.string(), z.unknown()),
  rollbackEvidence: z.record(z.string(), z.unknown()),
  error: z.string().nullable(),
  cancellationRequestedAt: platformTimestampSchema.nullable(),
  mutationStartedAt: platformTimestampSchema.nullable(),
  completedAt: platformTimestampSchema.nullable(),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
}).superRefine((value, ctx) => {
  if (!value.sourceRevision && !value.uploadedSourceDigest) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["sourceRevision"],
      message: "A deployment run requires an exact Git revision or uploaded-source digest"
    });
  }
});

export type DeploymentRunState = z.infer<typeof deploymentRunStateSchema>;
export type DeploymentPolicy = z.infer<typeof deploymentPolicySchema>;
export type DeploymentHealthGate = z.infer<typeof deploymentHealthGateSchema>;
export type DeploymentRun = z.infer<typeof deploymentRunSchema>;
