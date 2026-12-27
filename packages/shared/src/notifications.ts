import { z } from "zod";
import { platformIdSchema, platformSeveritySchema, platformTimestampSchema } from "./platformPrimitives.js";

export const notificationProviderSchema = z.enum([
  "email",
  "webhook",
  "slack",
  "discord",
  "teams_workflow"
]);

export const notificationEventTypeSchema = z.string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+([._-][a-z0-9]+)*$/);

export const notificationSubscriptionInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  channelId: platformIdSchema,
  eventTypes: z.array(notificationEventTypeSchema).max(64).default([]),
  minimumSeverity: platformSeveritySchema.default("info"),
  hostIds: z.array(platformIdSchema).max(100).default([]),
  hostTags: z.array(z.string().trim().min(1).max(32)).max(100).default([]),
  enabled: z.boolean().default(true)
}).superRefine((value, ctx) => {
  for (const [key, values] of [["eventTypes", value.eventTypes], ["hostIds", value.hostIds], ["hostTags", value.hostTags]] as const) {
    if (new Set(values).size !== values.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} cannot contain duplicates` });
    }
  }
});

export const notificationDeliveryStatusSchema = z.enum(["pending", "delivering", "delivered", "failed"]);

export const notificationDeliverySchema = z.object({
  id: platformIdSchema,
  productEventId: platformIdSchema,
  subscriptionId: platformIdSchema.nullable(),
  channelId: platformIdSchema,
  provider: notificationProviderSchema,
  eventType: notificationEventTypeSchema,
  severity: platformSeveritySchema,
  status: notificationDeliveryStatusSchema,
  attemptCount: z.number().int().min(0).max(5),
  nextAttemptAt: platformTimestampSchema,
  requestSummary: z.record(z.string(), z.unknown()),
  responseSummary: z.record(z.string(), z.unknown()),
  lastError: z.string().nullable(),
  deliveredAt: platformTimestampSchema.nullable(),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export const notificationSubscriptionSchema = z.object({
  id: platformIdSchema,
  name: z.string().min(1).max(120),
  channelId: platformIdSchema,
  eventTypes: z.array(z.string()),
  minimumSeverity: platformSeveritySchema,
  hostIds: z.array(platformIdSchema),
  hostTags: z.array(z.string()),
  enabled: z.boolean(),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
});

export type NotificationProvider = z.infer<typeof notificationProviderSchema>;
export type NotificationSubscription = z.infer<typeof notificationSubscriptionSchema>;
export type NotificationSubscriptionInput = z.infer<typeof notificationSubscriptionInputSchema>;
export type NotificationDelivery = z.infer<typeof notificationDeliverySchema>;
