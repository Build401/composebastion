import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("../src/db/pool.js", () => ({ query }));
vi.mock("../src/services/hostMetrics.js", () => ({ getFleetHostSnapshot: vi.fn() }));

function hostRow(index: number) {
  return {
    host_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    name: `host-${index + 1}`,
    tags: index % 2 ? ["edge"] : ["core"],
    connectivity: index % 10 === 0 ? "offline" : "online",
    agent_status: null,
    version_compatible: true,
    resource_summary: { containers: 12, cpuPercent: 20, memoryPercent: 30, diskPercent: 40 },
    container_health: { healthy: 11, unhealthy: 1 },
    stack_health: { healthy: 3, unhealthy: 0 },
    image_updates: index % 3,
    recovery_ready: true,
    active_alerts: index % 10 === 0 ? 1 : 0,
    latest_deployment_state: "succeeded",
    observed_at: new Date()
  };
}

describe("fleet summary projection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query.mockResolvedValue({ rows: Array.from({ length: 100 }, (_, index) => hostRow(index)) });
  });

  it("returns 100 hosts from one bounded database query with stable filters", async () => {
    const { getFleetSummary } = await import("../src/services/fleet.js");
    const summary = await getFleetSummary({ tag: "core", status: "online" });
    expect(summary.hosts).toHaveLength(100);
    expect(summary.totals).toMatchObject({ hosts: 100, online: 90, offline: 10, activeAlerts: 10 });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("LEFT JOIN LATERAL"), ["core", "online"]);
  });

  it("keeps the synthetic 100-host summary p95 below 500ms", async () => {
    const { getFleetSummary } = await import("../src/services/fleet.js");
    const samples: number[] = [];
    for (let index = 0; index < 25; index += 1) {
      const started = performance.now();
      await getFleetSummary();
      samples.push(performance.now() - started);
    }
    samples.sort((left, right) => left - right);
    const p95 = samples[Math.floor(samples.length * 0.95)] ?? Infinity;
    expect(p95).toBeLessThan(500);
  });
});
