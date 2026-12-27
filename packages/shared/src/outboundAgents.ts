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

export const outboundAgentSchema = z.object({
  id: platformIdSchema,
  hostId: platformIdSchema,
  hostName: z.string().min(1),
  status: outboundAgentStatusSchema,
  protocolVersion: z.number().int().positive(),
  agentVersion: z.string().nullable(),
  lastHeartbeatAt: platformTimestampSchema.nullable(),
  connectedAt: platformTimestampSchema.nullable(),
  revokedAt: platformTimestampSchema.nullable(),
  createdAt: platformTimestampSchema,
  updatedAt: platformTimestampSchema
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
  remoteOperationId: z.string().min(1).max(128).nullable(),
  deadline: platformTimestampSchema.nullable(),
  commandType: z.string().min(1).max(120).nullable(),
  payloadDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  payload: z.record(z.string(), z.unknown()),
  sentAt: platformTimestampSchema
});

export const agentEnrollmentCreateSchema = z.union([
  z.object({ hostId: platformIdSchema }),
  z.object({
    name: z.string().trim().min(1).max(80),
    tags: z.array(z.string().trim().min(1).max(32)).max(50).default([])
  })
]);

export const agentEnrollmentConsumeSchema = z.object({
  token: z.string().trim().regex(/^cbe_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{32,128}$/i),
  agentVersion: z.string().trim().min(1).max(120)
});

export const outboundAgentCredentialSchema = z.string()
  .regex(/^cba_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{32,128}$/i);

export type OutboundAgentStatus = z.infer<typeof outboundAgentStatusSchema>;
export type AgentEnrollment = z.infer<typeof agentEnrollmentSchema>;
export type OutboundAgent = z.infer<typeof outboundAgentSchema>;
export type AgentProtocolEnvelope = z.infer<typeof agentProtocolEnvelopeSchema>;
