import { z } from "zod";
import { platformIdSchema, platformTimestampSchema } from "./platformPrimitives.js";

export const outboundAgentStatusSchema = z.enum([
  "connected",
  "reconnecting",
  "offline",
  "incompatible",
  "revoked"
]);

export const agentEnrollmentSchema = z.object({
  id: platformIdSchema,
  hostId: platformIdSchema,
  expiresAt: platformTimestampSchema,
  consumedAt: platformTimestampSchema.nullable(),
  revokedAt: platformTimestampSchema.nullable(),
  createdAt: platformTimestampSchema
});

export const agentEnvelopeTypeSchema = z.enum([
  "hello",
  "heartbeat",
  "command",
  "chunk",
  "result",
  "cancel",
  "resume"
]);

export const agentProtocolEnvelopeSchema = z.object({
  protocolVersion: z.literal(1),
  type: agentEnvelopeTypeSchema,
  messageId: z.string().uuid(),
  commandId: z.string().uuid().nullable(),
  remoteOperationId: z.string().uuid().nullable(),
  deadline: platformTimestampSchema.nullable(),
  payloadDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  payload: z.record(z.unknown()),
  sentAt: platformTimestampSchema
});

export type OutboundAgentStatus = z.infer<typeof outboundAgentStatusSchema>;
export type AgentEnrollment = z.infer<typeof agentEnrollmentSchema>;
export type AgentProtocolEnvelope = z.infer<typeof agentProtocolEnvelopeSchema>;
