import { hash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  agentEnrollmentConsumeSchema,
  agentEnrollmentSchema,
  agentProtocolEnvelopeSchema,
  outboundAgentSchema,
  outboundAgentCredentialSchema,
  type AgentProtocolEnvelope
} from "@composebastion/shared";
import type { PoolClient } from "pg";
import { v4 as uuid } from "uuid";
import { query, withTransaction } from "../db/pool.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { lockHostForMutation } from "./hosts.js";
import { lockHostIdentityScope } from "./hostIdentity.js";
import { emitProductEvent } from "./productEvents.js";

const PROTOCOL_VERSION = 1 as const;
const HEARTBEAT_STALE_MS = 45_000;
const OFFLINE_AFTER_MS = 120_000;
const COMMAND_POLL_MS = 100;

type OutboundSocket = {
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  on: (event: string, handler: (...args: any[]) => void) => void;
};

export type OutboundAgentRequest = {
  method: "GET" | "POST";
  path: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  stream?: boolean;
};

export type OutboundAgentResponse = {
  ok: boolean;
  status: number;
  body: string;
};

// The v1 agent wire protocol requires the SHA-256 checksum of the exact JSON
// payload. Include unique randomness inside the encrypted request so stored
// checksums cannot identify repeated commands or predictable command bodies.
function serializeAgentRequest(request: OutboundAgentRequest) {
  return JSON.stringify({ ...request, nonce: randomBytes(32).toString("base64url") });
}

function protocolDigest(value: string) {
  return hash("sha256", value, "hex");
}

// Enrollment and agent tokens are randomly generated 256-bit credentials.
function tokenFingerprint(value: string) {
  return hash("sha256", value, "hex");
}

function iso(value: Date | string | null | undefined) {
  return value ? new Date(value).toISOString() : null;
}

function mapEnrollment(row: any) {
  return agentEnrollmentSchema.parse({
    id: row.id,
    hostId: row.host_id,
    expiresAt: iso(row.expires_at),
    consumedAt: iso(row.consumed_at),
    revokedAt: iso(row.revoked_at),
    createdAt: iso(row.created_at)
  });
}

function tokenParts(value: string, prefix: "cbe" | "cba") {
  const match = new RegExp(`^${prefix}_([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\\.([A-Za-z0-9_-]{32,128})$`, "i").exec(value.trim());
  return match ? { id: match[1]!.toLowerCase(), secret: match[2]! } : null;
}

function hashMatches(left: string | null | undefined, right: string) {
  if (!left || !/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

function newCredential(prefix: "cbe" | "cba", id: string) {
  return `${prefix}_${id}.${randomBytes(32).toString("base64url")}`;
}

function envelope(input: Omit<AgentProtocolEnvelope, "protocolVersion" | "messageId" | "sentAt">): AgentProtocolEnvelope {
  return agentProtocolEnvelopeSchema.parse({
    protocolVersion: PROTOCOL_VERSION,
    messageId: uuid(),
    sentAt: new Date().toISOString(),
    ...input
  });
}

function sendEnvelope(socket: OutboundSocket, value: AgentProtocolEnvelope) {
  socket.send(JSON.stringify(value));
}

export async function createAgentEnrollment(
  input: { hostId?: string; name?: string; tags?: string[] },
  createdBy: string | null,
  onCreated?: (client: PoolClient, result: { hostId: string; enrollmentId: string }) => Promise<void>
) {
  const result = await withTransaction(async (client) => {
    await lockHostIdentityScope(client);
    let hostId = input.hostId ?? null;
    if (hostId) {
      const host = await lockHostForMutation(client, hostId);
      if (!host) throw Object.assign(new Error("Docker host not found."), { statusCode: 404 });
    } else {
      const name = input.name?.trim();
      if (!name) throw Object.assign(new Error("A host ID or outbound host name is required."), { statusCode: 400 });
      const duplicate = await client.query("SELECT id FROM docker_hosts WHERE deleted_at IS NULL AND lower(name) = lower($1)", [name]);
      if (duplicate.rows[0]) throw Object.assign(new Error("A host with this name already exists."), { statusCode: 409 });
      hostId = uuid();
      await client.query(
        `INSERT INTO docker_hosts
          (id, name, hostname, port, username, connection_mode, ssh_auth_type,
           docker_socket_path, tags, last_status)
         VALUES ($1, $2, $3, 443, 'composebastion-agent', 'outbound_agent', 'key',
                 '/var/run/docker.sock', $4, 'checking')`,
        [hostId, name, `outbound-${hostId}`, input.tags ?? []]
      );
    }

    await client.query(
      `UPDATE agent_enrollments SET revoked_at = now()
       WHERE host_id = $1 AND consumed_at IS NULL AND revoked_at IS NULL`,
      [hostId]
    );
    const id = uuid();
    const token = newCredential("cbe", id);
    const inserted = await client.query<any>(
      `INSERT INTO agent_enrollments (id, host_id, token_sha256, expires_at, created_by)
       VALUES ($1, $2, $3, now() + interval '15 minutes', $4)
       RETURNING *`,
      [id, hostId, tokenFingerprint(token), createdBy]
    );
    await onCreated?.(client, { hostId, enrollmentId: id });
    return { enrollment: mapEnrollment(inserted.rows[0]), token };
  });
  return result;
}

export async function consumeAgentEnrollment(input: unknown) {
  const parsed = agentEnrollmentConsumeSchema.parse(input);
  const token = tokenParts(parsed.token, "cbe");
  if (!token) throw Object.assign(new Error("Enrollment token is invalid."), { statusCode: 401 });
  return withTransaction(async (client) => {
    const enrollment = (
      await client.query<any>("SELECT * FROM agent_enrollments WHERE id = $1 FOR UPDATE", [token.id])
    ).rows[0];
    if (
      !enrollment
      || !hashMatches(enrollment.token_sha256, tokenFingerprint(parsed.token))
      || enrollment.consumed_at
      || enrollment.revoked_at
      || new Date(enrollment.expires_at).getTime() <= Date.now()
    ) {
      throw Object.assign(new Error("Enrollment token is invalid, expired, or already consumed."), { statusCode: 401 });
    }
    const existing = (
      await client.query<any>("SELECT * FROM outbound_agents WHERE host_id = $1 FOR UPDATE", [enrollment.host_id])
    ).rows[0];
    const agentId = existing?.id ?? uuid();
    const credential = outboundAgentCredentialSchema.parse(newCredential("cba", agentId));
    const credentialSha256 = tokenFingerprint(credential);
    if (existing) {
      await client.query(
        `UPDATE outbound_agents
         SET previous_credential_sha256 = credential_sha256,
             previous_credential_valid_until = now() + interval '10 minutes',
             credential_sha256 = $2, status = 'offline', protocol_version = 1,
             agent_version = $3, revoked_at = null, updated_at = now()
         WHERE id = $1`,
        [agentId, credentialSha256, parsed.agentVersion]
      );
    } else {
      await client.query(
        `INSERT INTO outbound_agents
          (id, host_id, credential_sha256, status, protocol_version, agent_version)
         VALUES ($1, $2, $3, 'offline', 1, $4)`,
        [agentId, enrollment.host_id, credentialSha256, parsed.agentVersion]
      );
    }
    await client.query("UPDATE agent_enrollments SET consumed_at = now() WHERE id = $1", [enrollment.id]);
    await client.query(
      `UPDATE docker_hosts
       SET connection_mode = 'outbound_agent', agent_url = null, agent_token_encrypted = null,
           ssh_key_encrypted = null, ssh_key_passphrase_encrypted = null, ssh_password_encrypted = null,
           last_status = 'checking', last_error = null, agent_version = $2, updated_at = now()
       WHERE id = $1`,
      [enrollment.host_id, parsed.agentVersion]
    );
    await emitProductEvent({
      eventType: "agent.enrolled",
      severity: "info",
      aggregateType: "outbound_agent",
      aggregateId: agentId,
      hostId: enrollment.host_id,
      actorType: "system",
      payload: { protocolVersion: PROTOCOL_VERSION, agentVersion: parsed.agentVersion },
      deduplicationKey: `agent.enrolled:${enrollment.id}`
    }, client);
    return { agentId, hostId: enrollment.host_id, credential };
  });
}

export async function listOutboundAgents() {
  const result = await query<any>(
    `SELECT agents.*, hosts.name AS host_name
     FROM outbound_agents AS agents
     JOIN docker_hosts AS hosts ON hosts.id = agents.host_id
     WHERE hosts.deleted_at IS NULL
     ORDER BY hosts.name, agents.id`
  );
  return result.rows.map((row) => outboundAgentSchema.parse({
    id: row.id,
    hostId: row.host_id,
    hostName: row.host_name,
    status: row.status,
    protocolVersion: Number(row.protocol_version),
    agentVersion: row.agent_version ?? null,
    lastHeartbeatAt: iso(row.last_heartbeat_at),
    connectedAt: iso(row.connected_at),
    revokedAt: iso(row.revoked_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  }));
}

export async function listAgentEnrollments() {
  const result = await query<any>(
    `SELECT enrollments.*, hosts.name AS host_name
     FROM agent_enrollments AS enrollments
     JOIN docker_hosts AS hosts ON hosts.id = enrollments.host_id
     WHERE hosts.deleted_at IS NULL
     ORDER BY enrollments.created_at DESC LIMIT 200`
  );
  return result.rows.map((row) => ({ ...mapEnrollment(row), hostName: row.host_name }));
}

async function authenticateAgentCredential(credential: string, agentVersion: string) {
  const parts = tokenParts(credential, "cba");
  if (!parts) return null;
  const credentialSha256 = tokenFingerprint(credential);
  return withTransaction(async (client) => {
    const row = (
      await client.query<any>("SELECT * FROM outbound_agents WHERE id = $1 FOR UPDATE", [parts.id])
    ).rows[0];
    const previousValid = hashMatches(row?.previous_credential_sha256, credentialSha256)
      && row.previous_credential_valid_until
      && new Date(row.previous_credential_valid_until).getTime() > Date.now();
    if (!row || row.revoked_at || (!hashMatches(row.credential_sha256, credentialSha256) && !previousValid)) return null;
    const compatible = Number(row.protocol_version) === PROTOCOL_VERSION;
    const updated = await client.query<any>(
      `UPDATE outbound_agents
       SET status = $2, agent_version = $3, last_heartbeat_at = now(), connected_at = now(), updated_at = now()
       WHERE id = $1 RETURNING *`,
      [row.id, compatible ? "connected" : "incompatible", agentVersion]
    );
    await client.query(
      `UPDATE docker_hosts SET last_status = $2, last_seen_at = now(), last_error = $3,
       agent_version = $4, updated_at = now() WHERE id = $1`,
      [row.host_id, compatible ? "online" : "offline", compatible ? null : "Outbound agent protocol is incompatible.", agentVersion]
    );
    return updated.rows[0];
  });
}

async function dispatchAgentQueue(
  agentId: string,
  socket: OutboundSocket,
  delivered: Map<string, "active" | "cancel">
) {
  const agent = (await query<any>("SELECT * FROM outbound_agents WHERE id = $1", [agentId])).rows[0];
  if (!agent || agent.revoked_at || agent.status === "revoked") {
    socket.close(4003, "Agent credential revoked");
    return;
  }
  await query(
    `UPDATE outbound_agent_operations
     SET status = 'expired', error = 'Agent command deadline expired.', completed_at = now(), updated_at = now()
     WHERE agent_id = $1 AND deadline <= now() AND status IN ('queued', 'sent', 'running', 'cancelling')`,
    [agentId]
  );
  const operations = await query<any>(
    `SELECT * FROM outbound_agent_operations
     WHERE agent_id = $1 AND deadline > now()
       AND status IN ('queued', 'sent', 'running', 'cancelling')
     ORDER BY created_at LIMIT 20`,
    [agentId]
  );
  for (const operation of operations.rows) {
    const cancel = operation.status === "cancelling";
    const deliveryState = cancel ? "cancel" : "active";
    if (delivered.get(operation.command_id) === deliveryState) continue;
    const payload = cancel ? {} : JSON.parse(decryptSecret(operation.payload_encrypted));
    sendEnvelope(socket, envelope({
      type: cancel ? "cancel" : operation.status === "queued" ? "command" : "resume",
      commandId: operation.command_id,
      remoteOperationId: operation.remote_operation_id ?? null,
      deadline: iso(operation.deadline),
      commandType: operation.command_type,
      payloadDigest: operation.payload_digest,
      payload
    }));
    delivered.set(operation.command_id, deliveryState);
    if (operation.status === "queued") {
      await query(
        "UPDATE outbound_agent_operations SET status = 'sent', updated_at = now() WHERE id = $1 AND status = 'queued'",
        [operation.id]
      );
    }
  }
}

async function acceptAgentEnvelope(agentId: string, message: AgentProtocolEnvelope) {
  if (!message.commandId) return;
  if (message.type === "chunk") {
    const sequence = Number(message.payload.sequence);
    const stream = String(message.payload.stream ?? "data");
    const chunk = String(message.payload.chunk ?? "");
    if (!Number.isSafeInteger(sequence) || sequence < 0 || !["stdout", "stderr", "data"].includes(stream)) return;
    if (message.payloadDigest !== protocolDigest(chunk)) return;
    await withTransaction(async (client) => {
      const operation = await client.query<any>(
        "SELECT id FROM outbound_agent_operations WHERE agent_id = $1 AND command_id = $2 FOR UPDATE",
        [agentId, message.commandId]
      );
      if (!operation.rows[0]) return;
      await client.query(
        `INSERT INTO outbound_agent_operation_chunks
          (operation_id, sequence, stream, payload_encrypted, payload_digest)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [operation.rows[0].id, sequence, stream, encryptSecret(chunk), message.payloadDigest]
      );
      await client.query(
        "UPDATE outbound_agent_operations SET status = 'running', started_at = COALESCE(started_at, now()), updated_at = now() WHERE id = $1 AND status IN ('sent', 'running')",
        [operation.rows[0].id]
      );
    });
    return;
  }
  if (message.type !== "result") return;
  const serialized = JSON.stringify(message.payload);
  if (message.payloadDigest !== protocolDigest(serialized)) return;
  const cancelled = message.payload.cancelled === true;
  const ok = message.payload.ok === true;
  await query(
    `UPDATE outbound_agent_operations
     SET status = $3, result_encrypted = $4, error = $5,
         started_at = COALESCE(started_at, now()), completed_at = now(), updated_at = now()
     WHERE agent_id = $1 AND command_id = $2
       AND status IN ('queued', 'sent', 'running', 'cancelling')`,
    [
      agentId,
      message.commandId,
      cancelled ? "cancelled" : ok ? "completed" : "failed",
      encryptSecret(serialized),
      ok ? null : String(message.payload.error ?? (cancelled ? "Agent command cancelled." : "Agent command failed."))
    ]
  );
}

export function attachOutboundAgentSocket(socket: OutboundSocket) {
  let agentId: string | null = null;
  let dispatchTimer: NodeJS.Timeout | null = null;
  let authTimer: NodeJS.Timeout | null = setTimeout(() => socket.close(4001, "Agent hello timed out"), 10_000);
  const delivered = new Map<string, "active" | "cancel">();
  let processing = Promise.resolve();

  const cleanup = () => {
    if (authTimer) clearTimeout(authTimer);
    if (dispatchTimer) clearInterval(dispatchTimer);
    if (agentId) {
      void query(
        `UPDATE outbound_agents SET status = 'reconnecting', updated_at = now()
         WHERE id = $1 AND status = 'connected' AND revoked_at IS NULL`,
        [agentId]
      );
    }
  };

  socket.on("message", (raw: Buffer | ArrayBuffer | Buffer[] | string) => {
    processing = processing.then(async () => {
      const text = typeof raw === "string"
        ? raw
        : Buffer.isBuffer(raw)
          ? raw.toString("utf8")
          : Array.isArray(raw)
            ? Buffer.concat(raw).toString("utf8")
            : Buffer.from(raw).toString("utf8");
      let value: unknown;
      try { value = JSON.parse(text); } catch { socket.close(4002, "Invalid JSON envelope"); return; }
      const parsed = agentProtocolEnvelopeSchema.safeParse(value);
      if (!parsed.success) { socket.close(4002, "Invalid protocol envelope"); return; }
      const message = parsed.data;
      if (!agentId) {
        if (message.type !== "hello") { socket.close(4001, "Agent hello required"); return; }
        const credential = String(message.payload.credential ?? "");
        const agentVersion = String(message.payload.agentVersion ?? "unknown");
        const authenticated = await authenticateAgentCredential(credential, agentVersion);
        if (!authenticated) { socket.close(4003, "Invalid agent credential"); return; }
        agentId = authenticated.id;
        const authenticatedAgentId = authenticated.id;
        if (authTimer) { clearTimeout(authTimer); authTimer = null; }
        sendEnvelope(socket, envelope({
          type: "hello", commandId: null, remoteOperationId: null, deadline: null,
          commandType: null, payloadDigest: null, payload: { accepted: true, protocolVersion: PROTOCOL_VERSION }
        }));
        await dispatchAgentQueue(authenticatedAgentId, socket, delivered);
        dispatchTimer = setInterval(() => {
          if (agentId) void dispatchAgentQueue(agentId, socket, delivered).catch(() => socket.close());
        }, 250);
        dispatchTimer.unref?.();
        return;
      }
      if (message.type === "heartbeat") {
        await withTransaction(async (client) => {
          const heartbeat = await client.query<any>(
            `UPDATE outbound_agents
             SET status = 'connected', last_heartbeat_at = now(), updated_at = now()
             WHERE id = $1 AND revoked_at IS NULL
             RETURNING host_id, agent_version`,
            [agentId]
          );
          if (heartbeat.rows[0]) {
            await client.query(
              `UPDATE docker_hosts
               SET last_status = 'online', last_seen_at = now(), last_error = null,
                   agent_version = $2, updated_at = now()
               WHERE id = $1`,
              [heartbeat.rows[0].host_id, heartbeat.rows[0].agent_version]
            );
          }
        });
        return;
      }
      await acceptAgentEnvelope(agentId, message);
      if (message.commandId && message.type === "result") delivered.delete(message.commandId);
    }).catch(() => socket.close());
  });
  socket.on("close", cleanup);
  socket.on("error", cleanup);
}

async function createOutboundOperation(hostId: string, request: OutboundAgentRequest, remoteOperationId?: string | null) {
  const agent = (await query<any>(
    "SELECT * FROM outbound_agents WHERE host_id = $1 AND revoked_at IS NULL",
    [hostId]
  )).rows[0];
  if (!agent) throw new Error("Outbound agent is not enrolled for this host.");
  if (agent.status === "incompatible" || agent.status === "revoked") {
    throw new Error(`Outbound agent is ${agent.status}.`);
  }
  const commandId = uuid();
  const serialized = serializeAgentRequest(request);
  const deadline = new Date(Date.now() + Math.max(1_000, request.timeoutMs));
  const inserted = await query<any>(
    `INSERT INTO outbound_agent_operations
      (id, agent_id, command_id, remote_operation_id, command_type, payload_digest,
       payload_encrypted, deadline)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      uuid(), agent.id, commandId, remoteOperationId ?? null,
      `${request.method} ${request.path}`.slice(0, 120), protocolDigest(serialized),
      encryptSecret(serialized), deadline
    ]
  );
  return inserted.rows[0];
}

export async function requestOutboundAgent(
  hostId: string,
  request: OutboundAgentRequest,
  options: { remoteOperationId?: string | null; signal?: AbortSignal } = {}
): Promise<OutboundAgentResponse> {
  const operation = await createOutboundOperation(hostId, request, options.remoteOperationId);
  while (Date.now() <= new Date(operation.deadline).getTime()) {
    if (options.signal?.aborted) {
      await query(
        "UPDATE outbound_agent_operations SET status = 'cancelling', updated_at = now() WHERE id = $1 AND status IN ('queued', 'sent', 'running')",
        [operation.id]
      );
      throw Object.assign(new Error("Outbound agent request was aborted."), { code: "ABORT_ERR" });
    }
    const current = (await query<any>("SELECT * FROM outbound_agent_operations WHERE id = $1", [operation.id])).rows[0];
    if (["completed", "failed", "cancelled", "expired"].includes(current.status)) {
      const result = current.result_encrypted
        ? JSON.parse(decryptSecret(current.result_encrypted))
        : null;
      if (current.status === "completed" && result) {
        return { ok: Boolean(result.response?.ok), status: Number(result.response?.status ?? 0), body: String(result.response?.body ?? "") };
      }
      throw new Error(current.error ?? `Outbound agent request ${current.status}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, COMMAND_POLL_MS));
  }
  await query(
    "UPDATE outbound_agent_operations SET status = 'expired', error = 'Agent command deadline expired.', completed_at = now(), updated_at = now() WHERE id = $1 AND status IN ('queued', 'sent', 'running', 'cancelling')",
    [operation.id]
  );
  throw new Error("Outbound agent request deadline expired while the agent was offline or unresponsive.");
}

export async function streamOutboundAgent(
  hostId: string,
  request: OutboundAgentRequest,
  onChunk: (chunk: string) => void,
  onError: (error: Error) => void,
  options: { remoteOperationId?: string | null; connectionTimeoutMs?: number } = {}
) {
  const operation = await createOutboundOperation(hostId, { ...request, stream: true }, options.remoteOperationId);
  const connectionDeadline = Date.now() + (options.connectionTimeoutMs ?? 15_000);
  while (Date.now() < connectionDeadline) {
    const current = (await query<any>("SELECT status FROM outbound_agent_operations WHERE id = $1", [operation.id])).rows[0];
    if (["sent", "running", "completed"].includes(current?.status)) break;
    if (["failed", "cancelled", "expired"].includes(current?.status)) throw new Error(`Outbound agent stream ${current.status}.`);
    await new Promise((resolve) => setTimeout(resolve, COMMAND_POLL_MS));
  }
  let sequence = -1;
  void (async () => {
    try {
      while (true) {
        const [current, chunks] = await Promise.all([
          query<any>("SELECT * FROM outbound_agent_operations WHERE id = $1", [operation.id]),
          query<any>(
            `SELECT * FROM outbound_agent_operation_chunks
             WHERE operation_id = $1 AND sequence > $2 ORDER BY sequence LIMIT 200`,
            [operation.id, sequence]
          )
        ]);
        for (const chunk of chunks.rows) {
          sequence = Number(chunk.sequence);
          onChunk(decryptSecret(chunk.payload_encrypted));
        }
        const status = current.rows[0]?.status;
        if (["completed", "cancelled"].includes(status)) return;
        if (["failed", "expired"].includes(status)) {
          onError(new Error(current.rows[0]?.error ?? `Outbound agent stream ${status}.`));
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, COMMAND_POLL_MS));
      }
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  })();
  return () => {
    void query(
      "UPDATE outbound_agent_operations SET status = 'cancelling', updated_at = now() WHERE id = $1 AND status IN ('queued', 'sent', 'running')",
      [operation.id]
    );
  };
}

export async function rotateOutboundAgentCredential(agentId: string) {
  return withTransaction(async (client) => {
    const agent = (await client.query<any>("SELECT * FROM outbound_agents WHERE id = $1 FOR UPDATE", [agentId])).rows[0];
    if (!agent || agent.revoked_at) return null;
    const credential = outboundAgentCredentialSchema.parse(newCredential("cba", agent.id));
    await client.query(
      `UPDATE outbound_agents
       SET previous_credential_sha256 = credential_sha256,
           previous_credential_valid_until = now() + interval '10 minutes',
           credential_sha256 = $2, updated_at = now()
       WHERE id = $1`,
      [agent.id, tokenFingerprint(credential)]
    );
    const request: OutboundAgentRequest = {
      method: "POST",
      path: "internal/credential-rotation",
      body: JSON.stringify({ credential }),
      timeoutMs: 9 * 60_000
    };
    const serialized = serializeAgentRequest(request);
    await client.query(
      `INSERT INTO outbound_agent_operations
        (id, agent_id, command_id, command_type, payload_digest, payload_encrypted, deadline)
       VALUES ($1, $2, $3, 'credential.rotate', $4, $5, now() + interval '9 minutes')`,
      [uuid(), agent.id, uuid(), protocolDigest(serialized), encryptSecret(serialized)]
    );
    return { agentId: agent.id, hostId: agent.host_id, overlapEndsAt: new Date(Date.now() + 10 * 60_000).toISOString() };
  });
}

export async function revokeOutboundAgent(agentId: string) {
  const result = await withTransaction(async (client) => {
    const revoked = await client.query<any>(
      `UPDATE outbound_agents SET status = 'revoked', revoked_at = now(),
       previous_credential_sha256 = null, previous_credential_valid_until = null, updated_at = now()
       WHERE id = $1 AND revoked_at IS NULL RETURNING *`,
      [agentId]
    );
    if (!revoked.rows[0]) return null;
    await client.query(
      "UPDATE docker_hosts SET last_status = 'offline', last_error = 'Outbound agent credential was revoked.', updated_at = now() WHERE id = $1",
      [revoked.rows[0].host_id]
    );
    return revoked.rows[0];
  });
  return result ? { id: result.id, hostId: result.host_id, status: "revoked" as const } : null;
}

export async function reconcileOutboundAgentStatuses() {
  const result = await query<any>(
    `UPDATE outbound_agents
     SET status = CASE
       WHEN last_heartbeat_at < now() - ($1 * interval '1 millisecond') THEN 'offline'
       ELSE 'reconnecting'
     END,
     updated_at = now()
     WHERE revoked_at IS NULL AND status IN ('connected', 'reconnecting')
       AND (last_heartbeat_at IS NULL OR last_heartbeat_at < now() - ($2 * interval '1 millisecond'))
     RETURNING id, host_id, status`,
    [OFFLINE_AFTER_MS, HEARTBEAT_STALE_MS]
  );
  for (const row of result.rows) {
    if (row.status === "offline") {
      await query(
        "UPDATE docker_hosts SET last_status = 'offline', last_error = 'Outbound agent heartbeat expired.', updated_at = now() WHERE id = $1",
        [row.host_id]
      );
    }
  }
  return { updated: result.rows.length };
}
