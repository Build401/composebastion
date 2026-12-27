import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAgentEnvironment } from "../src/config.js";
import { localAgentUrl, startOutboundAgentClient } from "../src/outboundClient.js";

const localToken = "outbound-local-agent-token-that-is-long-enough";
const enrollmentId = "00000000-0000-4000-8000-000000000001";
const agentId = "00000000-0000-4000-8000-000000000002";
const enrollmentToken = `cbe_${enrollmentId}.${"a".repeat(43)}`;
const credential = `cba_${agentId}.${"b".repeat(43)}`;

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  sent: string[] = [];
  listeners = new Map<string, Array<(event: any) => void>>();

  constructor(public readonly url: string) {
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.emit("open", {}));
  }

  addEventListener(event: string, listener: (event: any) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  send(value: string) {
    this.sent.push(value);
  }

  close() {
    this.readyState = 3;
    this.emit("close", {});
  }

  emit(event: string, value: any) {
    for (const listener of this.listeners.get(event) ?? []) listener(value);
  }
}

describe("outbound agent client", () => {
  let stateDirectory = "";

  beforeEach(async () => {
    stateDirectory = await mkdtemp(path.join(os.tmpdir(), "composebastion-outbound-test-"));
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(stateDirectory, { recursive: true, force: true });
  });

  it("constructs only supported routes under the configured loopback authority", () => {
    const port = 18090;
    for (const route of ["api/health", "api/host-stats", "api/operations/" + "a".repeat(64),
      "api/containers/usage", "api/containers/usage-stream", "api/containers/web-1/logs-stream?tail=25"]) {
      expect(localAgentUrl(port, "GET", route)?.href).toBe(`http://127.0.0.1:${port}/${route}`);
    }
    for (const route of ["api/run", "api/files/write"]) {
      expect(localAgentUrl(port, "POST", route)?.pathname).toBe("/" + route);
      expect(localAgentUrl(port, "GET", route)).toBeNull();
    }
    const name = "/tmp/composebastion/app/file with spaces";
    const file = localAgentUrl(port, "GET", "api/files/read?path=" + encodeURIComponent(name));
    expect(file?.searchParams.get("path")).toBe(name);
    const dir = localAgentUrl(port, "GET", "api/files/stat?path=" + encodeURIComponent(name + "/"));
    expect(dir?.searchParams.get("path")).toBe(name);
    for (const route of ["api/files/writer", "api/files/stat?path=a&other=b", "api/health#fragment",
      "api/containers/web/logs-stream?tail=5001", "https://example.test/api/health"]) {
      expect(localAgentUrl(port, "GET", route)).toBeNull();
    }
    expect(localAgentUrl(port, "POST", "api/files/writer")).toBeNull();
  });

  it("checks the state directory before consuming a single-use enrollment", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await chmod(stateDirectory, 0o770);
    const env = parseAgentEnvironment({
      AGENT_TOKEN: localToken,
      OUTBOUND_MANAGER_URL: "https://manager.example.test",
      OUTBOUND_ENROLLMENT_TOKEN: enrollmentToken,
      OUTBOUND_AGENT_STATE_DIR: stateDirectory
    });
    await expect(startOutboundAgentClient(env, "1.3.0-beta.1")).rejects.toThrow(/trusted private directory/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("journals concurrent commands, rejects redirects and replays only a matching result", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ credential }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const env = parseAgentEnvironment({
      AGENT_TOKEN: localToken,
      OUTBOUND_MANAGER_URL: "https://manager.example.test",
      OUTBOUND_ENROLLMENT_TOKEN: enrollmentToken,
      OUTBOUND_AGENT_STATE_DIR: stateDirectory
    });
    const client = await startOutboundAgentClient(env, "1.3.0-beta.1");
    const socket = FakeWebSocket.instances[0]!;
    const invoke = (commandId: string, route = "api/health") => {
      const payload = { method: "GET", path: route, timeoutMs: 3_000 };
      socket.emit("message", { data: JSON.stringify({
        protocolVersion: 1, type: "command", commandId, messageId: randomUUID(),
        sentAt: new Date().toISOString(), remoteOperationId: null, deadline: null,
        commandType: "GET " + route, payload,
        payloadDigest: createHash("sha256").update(JSON.stringify(payload)).digest("hex")
      }) });
    };
    const results = () => socket.sent.map((raw) => JSON.parse(raw)).filter((m) => m.type === "result");
    try {
      const ids = [randomUUID(), randomUUID()];
      ids.forEach((id) => invoke(id));
      await vi.waitFor(() => expect(results()).toHaveLength(2));
      const saved = JSON.parse(await readFile(path.join(stateDirectory, "outbound-state.json"), "utf8"));
      expect(Object.keys(saved.operations).sort()).toEqual([...ids].sort());
      expect(fetchMock).toHaveBeenCalledWith(new URL("http://127.0.0.1:8090/api/health"),
        expect.objectContaining({ redirect: "error", method: "GET" }));
      invoke(ids[0]!);
      invoke(ids[1]!, "api/host-stats");
      await vi.waitFor(() => expect(results()).toHaveLength(4));
      expect(results()[2].payload.ok).toBe(true);
      expect(results()[3].payload.code).toBe("COMMAND_IDENTITY_MISMATCH");
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      client.stop();
    }
  });

  it("enrolls once, persists a mode-0600 credential, and reconnects over WSS", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ credential }), {
      status: 201,
      headers: { "Content-Type": "application/json" }
    }));
    vi.stubGlobal("fetch", fetchMock);
    const env = parseAgentEnvironment({
      NODE_ENV: "production",
      AGENT_TOKEN: localToken,
      OUTBOUND_MANAGER_URL: "https://manager.example.test/base",
      OUTBOUND_ENROLLMENT_TOKEN: enrollmentToken,
      OUTBOUND_AGENT_STATE_DIR: stateDirectory
    });
    const client = await startOutboundAgentClient(env, "1.3.0-beta.1");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances[0]?.url).toBe("wss://manager.example.test/api/v1/agents/connect");
    const hello = JSON.parse(FakeWebSocket.instances[0]!.sent[0] ?? "{}") as { type?: string; payload?: Record<string, unknown> };
    expect(hello).toMatchObject({ type: "hello", payload: { credential, agentVersion: "1.3.0-beta.1" } });
    const persistedPath = path.join(stateDirectory, "outbound-state.json");
    expect(JSON.parse(await readFile(persistedPath, "utf8"))).toMatchObject({ credential, operations: {} });
    expect((await stat(persistedPath)).mode & 0o777).toBe(0o600);
    client.stop();

    fetchMock.mockClear();
    const restarted = await startOutboundAgentClient(parseAgentEnvironment({
      NODE_ENV: "production",
      AGENT_TOKEN: localToken,
      OUTBOUND_MANAGER_URL: "https://manager.example.test",
      OUTBOUND_AGENT_STATE_DIR: stateDirectory
    }), "1.3.0-beta.1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(2);
    restarted.stop();
  });

  it("loads existing command journals and records interrupted work without replay", async () => {
    const commandId = "00000000-0000-4000-8000-000000000003";
    const journal = path.join(stateDirectory, "outbound-state.json");
    await writeFile(journal, JSON.stringify({
      credential,
      operations: {
        [commandId]: {
          commandId, payloadDigest: "d".repeat(64), remoteOperationId: null,
          status: "running", result: null, updatedAt: new Date().toISOString()
        }
      }
    }), { mode: 0o600 });
    const client = await startOutboundAgentClient(parseAgentEnvironment({
      NODE_ENV: "production", AGENT_TOKEN: localToken,
      OUTBOUND_MANAGER_URL: "https://manager.example.test", OUTBOUND_AGENT_STATE_DIR: stateDirectory
    }), "1.3.0-beta.1");
    try {
      const state = JSON.parse(await readFile(journal, "utf8"));
      expect(state.operations[commandId]).toMatchObject({
        status: "failed", result: { code: "AGENT_RESTARTED_DURING_COMMAND" }
      });
      expect((await stat(journal)).mode & 0o777).toBe(0o600);
    } finally {
      client.stop();
    }
  });

  it("refuses plaintext manager transport in production", async () => {
    const env = parseAgentEnvironment({
      NODE_ENV: "production",
      AGENT_TOKEN: localToken,
      OUTBOUND_MANAGER_URL: "http://manager.example.test",
      OUTBOUND_ENROLLMENT_TOKEN: enrollmentToken,
      OUTBOUND_AGENT_STATE_DIR: stateDirectory
    });
    await expect(startOutboundAgentClient(env, "1.3.0-beta.1")).rejects.toThrow(/requires an HTTPS manager URL/);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});
