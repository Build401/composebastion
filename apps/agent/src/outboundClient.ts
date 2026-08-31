import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  agentProtocolEnvelopeSchema,
  outboundAgentCredentialSchema,
  type AgentProtocolEnvelope
} from "@composebastion/shared";
import type { parseAgentEnvironment } from "./config.js";

type AgentEnvironment = ReturnType<typeof parseAgentEnvironment>;

type JournalEntry = {
  commandId: string;
  payloadDigest: string;
  remoteOperationId: string | null;
  status: "running" | "completed" | "failed" | "cancelled";
  result: Record<string, unknown> | null;
  updatedAt: string;
};

type OutboundState = {
  credential: string | null;
  operations: Record<string, JournalEntry>;
};

type LocalRequest = {
  method: "GET" | "POST";
  path: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  stream?: boolean;
};

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function makeEnvelope(input: Omit<AgentProtocolEnvelope, "protocolVersion" | "messageId" | "sentAt">) {
  return agentProtocolEnvelopeSchema.parse({
    protocolVersion: 1,
    messageId: randomUUID(),
    sentAt: new Date().toISOString(),
    ...input
  });
}

function safeManagerUrl(value: string, nodeEnv: string) {
  const url = new URL(value);
  if (!url.username && !url.password && !url.search && !url.hash && ["https:", "http:"].includes(url.protocol)) {
    if (nodeEnv === "production" && url.protocol !== "https:") {
      throw new Error("Production outbound-agent mode requires an HTTPS manager URL.");
    }
    return url;
  }
  throw new Error("Outbound manager URL must be credential-free HTTP(S) without a query or fragment.");
}

function websocketUrl(managerUrl: URL) {
  const url = new URL("/api/v1/agents/connect", managerUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

function stateFile(env: AgentEnvironment) {
  return path.join(env.OUTBOUND_AGENT_STATE_DIR, "outbound-state.json");
}

async function loadState(env: AgentEnvironment): Promise<OutboundState> {
  try {
    const parsed = JSON.parse(await readFile(stateFile(env), "utf8")) as Partial<OutboundState>;
    const credential = typeof parsed.credential === "string"
      && outboundAgentCredentialSchema.safeParse(parsed.credential).success
      ? parsed.credential
      : null;
    const operations = parsed.operations && typeof parsed.operations === "object" ? parsed.operations : {};
    return { credential, operations: operations as Record<string, JournalEntry> };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { credential: null, operations: {} };
  }
}

async function saveState(env: AgentEnvironment, state: OutboundState) {
  await mkdir(env.OUTBOUND_AGENT_STATE_DIR, { recursive: true, mode: 0o700 });
  const entries = Object.values(state.operations)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 1_000);
  state.operations = Object.fromEntries(entries.map((entry) => [entry.commandId, entry]));
  const target = stateFile(env);
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, target);
}

async function enroll(env: AgentEnvironment, agentVersion: string, managerUrl: URL, state: OutboundState) {
  if (state.credential) return;
  if (!env.OUTBOUND_ENROLLMENT_TOKEN) {
    throw new Error("OUTBOUND_ENROLLMENT_TOKEN is required until this agent has enrolled once.");
  }
  const response = await fetch(new URL("/api/v1/agent-enrollments/consume", managerUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: env.OUTBOUND_ENROLLMENT_TOKEN, agentVersion }),
    signal: AbortSignal.timeout(30_000)
  });
  const body = await response.json() as { credential?: string; error?: string };
  if (!response.ok || !body.credential) throw new Error(body.error ?? `Agent enrollment failed with ${response.status}.`);
  state.credential = outboundAgentCredentialSchema.parse(body.credential);
  await saveState(env, state);
}

function permittedLocalPath(value: string) {
  if (!value || value.startsWith("/") || value.includes("..") || value.includes("\\")) return false;
  return [
    /^api\/health$/,
    /^api\/host-stats$/,
    /^api\/run$/,
    /^api\/operations\/[0-9a-f]+$/,
    /^api\/containers\/usage(?:-stream)?$/,
    /^api\/containers\/[^/?]+\/logs-stream\?tail=\d+$/,
    /^api\/files\/(?:write|read\?path=|stat\?path=)/
  ].some((pattern) => pattern.test(value));
}

function send(socket: WebSocket, message: AgentProtocolEnvelope) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

async function sendResult(
  socket: WebSocket,
  command: Pick<AgentProtocolEnvelope, "commandId" | "remoteOperationId" | "commandType">,
  result: Record<string, unknown>
) {
  const serialized = JSON.stringify(result);
  send(socket, makeEnvelope({
    type: "result",
    commandId: command.commandId,
    remoteOperationId: command.remoteOperationId,
    deadline: null,
    commandType: command.commandType,
    payloadDigest: digest(serialized),
    payload: result
  }));
}

export async function startOutboundAgentClient(env: AgentEnvironment, agentVersion: string) {
  if (!env.OUTBOUND_MANAGER_URL) return { stop: () => undefined };
  const managerUrl = safeManagerUrl(env.OUTBOUND_MANAGER_URL, env.NODE_ENV);
  const state = await loadState(env);
  for (const entry of Object.values(state.operations)) {
    if (entry.status === "running") {
      entry.status = "failed";
      entry.result = {
        ok: false,
        error: "Agent restarted before this command produced terminal evidence; the command was not replayed.",
        code: "AGENT_RESTARTED_DURING_COMMAND"
      };
      entry.updatedAt = new Date().toISOString();
    }
  }
  await enroll(env, agentVersion, managerUrl, state);
  await saveState(env, state);

  let stopped = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let reconnectDelay = 1_000;
  const controllers = new Map<string, AbortController>();

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, reconnectDelay);
    reconnectTimer.unref?.();
    reconnectDelay = Math.min(env.OUTBOUND_RECONNECT_MAX_MS, reconnectDelay * 2);
  };

  const execute = async (message: AgentProtocolEnvelope) => {
    if (!message.commandId || !message.payloadDigest) return;
    const existing = state.operations[message.commandId];
    if (existing && existing.payloadDigest !== message.payloadDigest) {
      await sendResult(socket!, message, { ok: false, error: "Duplicate command ID carried a different payload digest.", code: "COMMAND_IDENTITY_MISMATCH" });
      return;
    }
    if (existing?.status !== "running" && existing?.result) {
      await sendResult(socket!, message, existing.result);
      return;
    }
    if (existing?.status === "running") return;
    const request = message.payload as unknown as LocalRequest;
    if (digest(JSON.stringify(request)) !== message.payloadDigest) {
      await sendResult(socket!, message, { ok: false, error: "Command payload digest did not match.", code: "PAYLOAD_DIGEST_MISMATCH" });
      return;
    }
    if (message.deadline && new Date(message.deadline).getTime() <= Date.now()) {
      await sendResult(socket!, message, { ok: false, error: "Command deadline expired before dispatch.", code: "COMMAND_EXPIRED" });
      return;
    }
    const entry: JournalEntry = {
      commandId: message.commandId,
      payloadDigest: message.payloadDigest,
      remoteOperationId: message.remoteOperationId,
      status: "running",
      result: null,
      updatedAt: new Date().toISOString()
    };
    state.operations[message.commandId] = entry;
    await saveState(env, state);
    const controller = new AbortController();
    controllers.set(message.commandId, controller);
    const deadlineTimer = message.deadline
      ? setTimeout(() => controller.abort(), Math.max(0, new Date(message.deadline).getTime() - Date.now()))
      : null;
    deadlineTimer?.unref?.();
    try {
      if (message.commandType === "credential.rotate") {
        const body = JSON.parse(request.body ?? "{}") as { credential?: string };
        state.credential = outboundAgentCredentialSchema.parse(body.credential);
        const result = { ok: true, response: { ok: true, status: 200, body: "{}" } };
        entry.status = "completed";
        entry.result = result;
        entry.updatedAt = new Date().toISOString();
        await saveState(env, state);
        await sendResult(socket!, message, result);
        return;
      }
      if (!permittedLocalPath(request.path) || !["GET", "POST"].includes(request.method)) {
        throw new Error("Outbound command targeted an unsupported local agent endpoint.");
      }
      const headers = Object.fromEntries(
        Object.entries(request.headers ?? {}).filter(([name]) => name.toLowerCase() === "content-type")
      );
      headers.Authorization = `Bearer ${env.AGENT_TOKEN}`;
      const localUrl = `http://127.0.0.1:${env.AGENT_PORT}/${request.path}`;
      const response = await fetch(localUrl, {
        method: request.method,
        headers,
        body: request.method === "POST" ? request.body : undefined,
        signal: controller.signal
      });
      let body = "";
      if (request.stream && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let sequence = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (!chunk) continue;
          send(socket!, makeEnvelope({
            type: "chunk",
            commandId: message.commandId,
            remoteOperationId: message.remoteOperationId,
            deadline: message.deadline,
            commandType: message.commandType,
            payloadDigest: digest(chunk),
            payload: { sequence: sequence++, stream: "data", chunk }
          }));
        }
      } else {
        body = await response.text();
      }
      const result = { ok: true, response: { ok: response.ok, status: response.status, body } };
      entry.status = "completed";
      entry.result = result;
      entry.updatedAt = new Date().toISOString();
      await saveState(env, state);
      await sendResult(socket!, message, result);
    } catch (error) {
      const cancelled = controller.signal.aborted;
      const result = {
        ok: false,
        cancelled,
        error: cancelled ? "Agent command cancelled." : error instanceof Error ? error.message : String(error)
      };
      entry.status = cancelled ? "cancelled" : "failed";
      entry.result = result;
      entry.updatedAt = new Date().toISOString();
      await saveState(env, state);
      await sendResult(socket!, message, result);
    } finally {
      if (deadlineTimer) clearTimeout(deadlineTimer);
      controllers.delete(message.commandId);
    }
  };

  const handle = (event: MessageEvent) => {
    void (async () => {
      let raw: string;
      if (typeof event.data === "string") raw = event.data;
      else if (event.data instanceof ArrayBuffer) raw = Buffer.from(event.data).toString("utf8");
      else if (event.data && typeof (event.data as Blob).text === "function") raw = await (event.data as Blob).text();
      else return;
      const parsed = agentProtocolEnvelopeSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === "command" || message.type === "resume") await execute(message);
      if (message.type === "cancel" && message.commandId) controllers.get(message.commandId)?.abort();
    })().catch(() => socket?.close());
  };

  const connect = () => {
    if (stopped) return;
    socket = new WebSocket(websocketUrl(managerUrl));
    socket.addEventListener("open", () => {
      reconnectDelay = 1_000;
      send(socket!, makeEnvelope({
        type: "hello",
        commandId: null,
        remoteOperationId: null,
        deadline: null,
        commandType: null,
        payloadDigest: null,
        payload: { credential: state.credential, agentVersion }
      }));
      heartbeatTimer = setInterval(() => {
        if (!socket) return;
        send(socket, makeEnvelope({
          type: "heartbeat", commandId: null, remoteOperationId: null, deadline: null,
          commandType: null, payloadDigest: null, payload: { agentVersion }
        }));
      }, 15_000);
      heartbeatTimer.unref?.();
    });
    socket.addEventListener("message", handle);
    socket.addEventListener("close", () => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      socket = null;
      scheduleReconnect();
    });
    socket.addEventListener("error", () => socket?.close());
  };

  connect();
  return {
    stop: () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      for (const controller of controllers.values()) controller.abort();
      socket?.close();
    }
  };
}
