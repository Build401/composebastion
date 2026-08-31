import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("../src/db/pool.js", () => ({ query }));

describe("product event outbox", () => {
  beforeEach(() => query.mockReset());

  it("redacts secrets before persisting and returns the durable event", async () => {
    const now = new Date("2026-08-31T12:00:00.000Z");
    query.mockResolvedValue({
      rows: [{
        id: "00000000-0000-4000-8000-000000000001",
        event_type: "deployment.failed",
        severity: "critical",
        aggregate_type: "deployment_run",
        aggregate_id: "run-1",
        host_id: null,
        actor_type: "system",
        actor_id: null,
        payload: { reason: "health gate", webhookSecret: "[redacted]", nested: { token: "[redacted]" } },
        deduplication_key: "deployment.failed:run-1",
        occurred_at: now,
        published_at: null,
        created_at: now
      }]
    });
    const { emitProductEvent } = await import("../src/services/productEvents.js");
    const event = await emitProductEvent({
      eventType: "deployment.failed",
      severity: "critical",
      aggregateType: "deployment_run",
      aggregateId: "run-1",
      actorType: "system",
      payload: { reason: "health gate", webhookSecret: "must-not-leak", nested: { token: "hidden" } },
      deduplicationKey: "deployment.failed:run-1",
      occurredAt: now
    });
    expect(event.payload).toEqual({
      reason: "health gate",
      webhookSecret: "[redacted]",
      nested: { token: "[redacted]" }
    });
    expect(String(query.mock.calls[0]?.[0])).toContain("ON CONFLICT (deduplication_key)");
    expect(query.mock.calls[0]?.[1]?.[8]).toEqual({
      reason: "health gate",
      webhookSecret: "[redacted]",
      nested: { token: "[redacted]" }
    });
  });
});
