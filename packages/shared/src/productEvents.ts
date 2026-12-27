import { z } from "zod";
import { platformIdSchema, platformSeveritySchema, platformTimestampSchema } from "./platformPrimitives.js";

export const productEventSchema = z.object({
  id: platformIdSchema,
  eventType: z.string().min(3).max(160).regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/),
  severity: platformSeveritySchema,
  aggregateType: z.string().min(1).max(80),
  aggregateId: z.string().min(1).max(255),
  hostId: platformIdSchema.nullable(),
  actorType: z.enum(["user", "service_account", "system"]),
  actorId: platformIdSchema.nullable(),
  payload: z.record(z.string(), z.unknown()),
  deduplicationKey: z.string().max(255).nullable(),
  occurredAt: platformTimestampSchema,
  publishedAt: platformTimestampSchema.nullable(),
  createdAt: platformTimestampSchema
});

export type ProductEvent = z.infer<typeof productEventSchema>;
