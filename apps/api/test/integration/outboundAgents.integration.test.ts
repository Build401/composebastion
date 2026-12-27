import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentProtocolEnvelopeSchema, type AgentProtocolEnvelope } from "@composebastion/shared";
import { runMigrations } from "../../src/db/migrate.js";
import { pool } from "../../src/db/pool.js";
import {
  attachOutboundAgentSocket,
  consumeAgentEnrollment,
  createAgentEnrollment,
  requestOutboundAgent,
  revokeOutboundAgent,
  rotateOutboundAgentCredential
} from "../../src/services/outboundAgents.js";

const integrationEnabled = process.env.COMPOSEBASTION_INTEGRATION === "1";

class TestSocket {
  sent: AgentProtocolEnvelope[] = [];
  closed: { code?: number; reason?: string } | null = null;
  handlers = new Map<string, Array<(...args: any[]) => void>>();

  send(data: string) {
    this.sent.push(agentProtocolEnvelopeSchema.parse(JSON.parse(data)));
  }

  close(code?: number, reason?: string) {
    this.closed = { code, reason };
    this.emit("close");
  }

  on(event: string, handler: (...args: any[]) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }

  emit(event: string, ...args: any[]) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function envelope(input: Omit<AgentProtocolEnvelope, "protocolVersion" | "messageId" | "sentAt">) {
  return agentProtocolEnvelopeSchema.parse({
    protocolVersion: 1,
    messageId: randomUUID(),
    sentAt: new Date().toISOString(),
    ...input
  });
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for outbound-agent test state.");
}

describe.skipIf(!integrationEnabled)("outbound agent integration", () => {
  const hostName = `outbound-test-${randomUUID()}`;
  let hostId = "";

  beforeAll(async () => {
    await runMigrations();
  });

  afterAll(async () => {
    if (hostId) await pool.query("DELETE FROM docker_hosts WHERE id = $1", [hostId]);
  });

  it("hashes one-time secrets and relays a durable command across the WebSocket", async () => {
    const created = await createAgentEnrollment({ name: hostName, tags: ["edge"] }, null);
    hostId = created.enrollment.hostId;
    expect(created.token).toMatch(/^cbe_/);
    const enrollmentRow = (await pool.query("SELECT * FROM agent_enrollments WHERE id = $1", [created.enrollment.id])).rows[0];
    expect(enrollmentRow.token_sha256).toBe(digest(created.token));
    expect(JSON.stringify(enrollmentRow)).not.toContain(created.token);

    const consumed = await consumeAgentEnrollment({ token: created.token, agentVersion: "1.3.0-beta.1" });
    expect(consumed.credential).toMatch(/^cba_/);
    await expect(consumeAgentEnrollment({ token: created.token, agentVersion: "1.3.0-beta.1" })).rejects.toThrow(/already consumed/);
    const agentRow = (await pool.query("SELECT * FROM outbound_agents WHERE id = $1", [consumed.agentId])).rows[0];
    expect(agentRow.credential_sha256).toBe(digest(consumed.credential));
    expect(JSON.stringify(agentRow)).not.toContain(consumed.credential);

    const socket = new TestSocket();
    attachOutboundAgentSocket(socket);
    socket.emit("message", JSON.stringify(envelope({
      type: "hello",
      commandId: null,
      remoteOperationId: null,
      deadline: null,
      commandType: null,
      payloadDigest: null,
      payload: { credential: consumed.credential, agentVersion: "1.3.0-beta.1" }
    })));
    await waitFor(() => socket.sent.some((message) => message.type === "hello"));
    expect(socket.closed).toBeNull();

    const responsePromise = requestOutboundAgent(hostId, {
      method: "GET",
      path: "api/health",
      timeoutMs: 5_000
    });
    await waitFor(() => socket.sent.some((message) => message.type === "command"));
    const command = socket.sent.find((message) => message.type === "command")!;
    const stored = (await pool.query(
      "SELECT payload_digest, payload_encrypted FROM outbound_agent_operations WHERE command_id = $1",
      [command.commandId]
    )).rows[0];
    expect(stored.payload_digest).toBe(digest(stored.payload_encrypted));
    expect(stored.payload_digest).not.toBe(command.payloadDigest);
    expect(command.payloadDigest).toBe(digest(JSON.stringify(command.payload)));
    const result = { ok: true, response: { ok: true, status: 200, body: '{"ok":true}' } };
    const serialized = JSON.stringify(result);
    socket.emit("message", JSON.stringify(envelope({
      type: "result",
      commandId: command.commandId,
      remoteOperationId: command.remoteOperationId,
      deadline: null,
      commandType: command.commandType,
      payloadDigest: digest(serialized),
      payload: result
    })));
    await expect(responsePromise).resolves.toEqual({ ok: true, status: 200, body: '{"ok":true}' });

    const rotated = await rotateOutboundAgentCredential(consumed.agentId);
    expect(rotated).toMatchObject({ agentId: consumed.agentId, hostId });
    expect(rotated).not.toHaveProperty("credential");
    const rotation = (await pool.query(
      "SELECT payload_encrypted, payload_digest FROM outbound_agent_operations WHERE agent_id = $1 AND command_type = 'credential.rotate'",
      [consumed.agentId]
    )).rows[0];
    expect(rotation.payload_encrypted).not.toContain("cba_");
    expect(rotation.payload_digest).toBe(digest(rotation.payload_encrypted));

    await expect(revokeOutboundAgent(consumed.agentId)).resolves.toMatchObject({ status: "revoked", hostId });
  }, 15_000);
});
