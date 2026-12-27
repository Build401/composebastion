import { describe, expect, it } from "vitest";
import { deploymentHealthGateSchema } from "@composebastion/shared";
import { evaluateDeploymentHealthGate } from "../src/services/deploymentRuns.js";

describe("Safe Deploy health gate", () => {
  it("waits 30 seconds for services without Docker health checks", async () => {
    let clock = 0;
    const gate = deploymentHealthGateSchema.parse({ timeoutSeconds: 60 });
    const result = await evaluateDeploymentHealthGate("host", "project", gate, {
      now: () => clock,
      sleep: async (milliseconds) => { clock += milliseconds; },
      inspect: async () => [{ Id: "web", State: { Running: true, Status: "running" } }]
    });
    expect(result).toMatchObject({ ok: true, elapsedMs: 30_000, probeSuccesses: 0 });
  });

  it("requires three consecutive successful HTTP probes", async () => {
    let clock = 0;
    const statuses = [200, 503, 204, 302, 200];
    const gate = deploymentHealthGateSchema.parse({
      timeoutSeconds: 90,
      runningStabilitySeconds: 5,
      probeUrl: "https://app.example.test/health",
      probeSuccesses: 3,
      probeIntervalSeconds: 5
    });
    const result = await evaluateDeploymentHealthGate("host", "project", gate, {
      now: () => clock,
      sleep: async (milliseconds) => { clock += milliseconds; },
      inspect: async () => [{ Id: "web", State: { Running: true, Health: { Status: "healthy" } } }],
      probe: async () => statuses.shift() ?? 500
    });
    expect(result).toMatchObject({ ok: true, probeSuccesses: 3, probeStatus: 200 });
  });

  it("restarts the stability window when an unchecked container is replaced", async () => {
    let clock = 0;
    const gate = deploymentHealthGateSchema.parse({ timeoutSeconds: 60, probeIntervalSeconds: 5 });
    const result = await evaluateDeploymentHealthGate("host", "project", gate, {
      now: () => clock,
      sleep: async (milliseconds) => { clock += milliseconds; },
      inspect: async () => [{
        Id: "web",
        State: { Running: true, Status: "running", StartedAt: clock < 15_000 ? "first" : "replacement" }
      }]
    });
    expect(result).toMatchObject({ ok: true, elapsedMs: 45_000 });
  });

  it("passes the configured TLS-validation policy to the HTTP probe", async () => {
    let clock = 0;
    let observedTlsPolicy: boolean | null = null;
    const gate = deploymentHealthGateSchema.parse({
      timeoutSeconds: 30,
      probeUrl: "https://app.example.test/health",
      validateTls: false,
      probeSuccesses: 1
    });
    const result = await evaluateDeploymentHealthGate("host", "project", gate, {
      now: () => clock,
      sleep: async (milliseconds) => { clock += milliseconds; },
      inspect: async () => [{ Id: "web", State: { Running: true, Health: { Status: "healthy" } } }],
      probe: async (_url, validateTls) => {
        observedTlsPolicy = validateTls;
        return 200;
      }
    });
    expect(result.ok).toBe(true);
    expect(observedTlsPolicy).toBe(false);
  });

  it("fails closed when any service stays unhealthy", async () => {
    let clock = 0;
    const gate = deploymentHealthGateSchema.parse({ timeoutSeconds: 30, probeIntervalSeconds: 5 });
    const result = await evaluateDeploymentHealthGate("host", "project", gate, {
      now: () => clock,
      sleep: async (milliseconds) => { clock += milliseconds; },
      inspect: async () => [{ Id: "db", State: { Running: true, Health: { Status: "unhealthy" } } }]
    });
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("timed out") });
  });
});
