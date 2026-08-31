import { z } from "zod";
import { platformIdSchema, platformSeveritySchema, platformTimestampSchema } from "./platformPrimitives.js";

export const notificationProviderSchema = z.enum([
  "email",
  "webhook",
  "slack",
  "discord",
  "teams_workflow"
]);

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
