import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  agentEnrollmentConsumeSchema,
  agentProtocolEnvelopeSchema,
  outboundAgentCredentialSchema
} from "./outboundAgents.js";

describe("outbound agent contracts", () => {
  it("accepts the versioned reconnect-safe envelope", () => {
    const commandId = randomUUID();
    expect(agentProtocolEnvelopeSchema.parse({
      protocolVersion: 1,
      type: "command",
      messageId: randomUUID(),
      commandId,
      remoteOperationId: "remote-proof-17",
      deadline: new Date(Date.now() + 60_000).toISOString(),
      commandType: "POST api/run",
      payloadDigest: "a".repeat(64),
      payload: { method: "POST", path: "api/run" },
      sentAt: new Date().toISOString()
    })).toMatchObject({ commandId, remoteOperationId: "remote-proof-17" });
  });

  it("rejects malformed enrollment and application credentials", () => {
    const id = randomUUID();
    const enrollment = `cbe_${id}.${"a".repeat(43)}`;
    const credential = `cba_${id}.${"b".repeat(43)}`;
    expect(agentEnrollmentConsumeSchema.parse({ token: enrollment, agentVersion: "1.3.0-beta.1" }).token).toBe(enrollment);
    expect(outboundAgentCredentialSchema.parse(credential)).toBe(credential);
    expect(() => outboundAgentCredentialSchema.parse(enrollment)).toThrow();
    expect(() => agentEnrollmentConsumeSchema.parse({ token: enrollment, agentVersion: "" })).toThrow();
  });
});
