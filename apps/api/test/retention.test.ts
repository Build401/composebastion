import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("../src/db/pool.js", () => ({
  withTransaction: (callback: (client: { query: typeof query }) => Promise<unknown>) => callback({ query })
}));

describe("retention cleanup", () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [], rowCount: 1 });
  });

  it("uses each boundary and preserves unresolved or rollback evidence", async () => {
    const { runRetentionCleanup } = await import("../src/services/retention.js");
    await expect(runRetentionCleanup({
      metricsDays: 30,
      completedJobsDays: 31,
      webhookDeliveriesDays: 32,
      fleetHistoryDays: 7,
      deploymentRunsDays: 180,
      auditEventsDays: 365
    })).resolves.toEqual({
      metrics: 1,
      completedJobs: 1,
      outboundAgentOperations: 1,
      webhookDeliveries: 1,
      fleetHistory: 1,
      deploymentRuns: 1,
      notificationDeliveries: 1,
      auditEvents: 1
    });
    expect(query.mock.calls.map((call) => call[1]?.[0])).toEqual([30, 31, 31, 32, 7, 180, 32, 365]);
    const jobSql = String(query.mock.calls[1]?.[0]);
    const outboundAgentSql = String(query.mock.calls[2]?.[0]);
    const webhookSql = String(query.mock.calls[3]?.[0]);
    const fleetSql = String(query.mock.calls[4]?.[0]);
    const deploymentSql = String(query.mock.calls[5]?.[0]);
    expect(jobSql).not.toContain("'failed'");
    expect(outboundAgentSql).not.toContain("'failed'");
    expect(webhookSql).not.toContain("'failed'");
    expect(fleetSql).toContain("DISTINCT ON (latest.host_id)");
    expect(deploymentSql).toContain("state IN ('succeeded', 'cancelled')");
    expect(deploymentSql).toContain("reconciliation_state = 'reconciled'");
    expect(deploymentSql).toContain("rollback_evidence = '{}'::jsonb");
    expect(deploymentSql).not.toContain("'rolled_back'");
    expect(deploymentSql).not.toContain("'rollback_failed'");
  });
});
