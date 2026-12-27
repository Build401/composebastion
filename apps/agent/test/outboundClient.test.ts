import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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

describe("local command routing", () => {
  it("keeps file queries and container streams on the configured loopback port", () => {
    const route = "api/files/read?path=%2Ftmp%2Fcomposebastion%2Fa%20b";
    expect(localAgentUrl(9077, "GET", route).href).toBe("http://127.0.0.1:9077/" + route);
    expect(localAgentUrl(9077, "GET", "api/containers/app-1/logs-stream?tail=50").origin)
      .toBe("http://127.0.0.1:9077");
    expect(localAgentUrl(9077, "POST", "api/run").pathname).toBe("/api/run");
  });

  it("requires an exact method, route and query shape", () => {
    expect(() => localAgentUrl(9077, "GET", "api/run")).toThrow(/unsupported/);
    expect(() => localAgentUrl(9077, "POST", "api/files/write-extra")).toThrow(/unsupported/);
    expect(() => localAgentUrl(9077, "GET", "api/files/stat?path=a&path=b")).toThrow(/unsupported/);
    expect(() => localAgentUrl(9077, "GET", "https://example.invalid")).toThrow(/unsupported/);
  });
});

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
