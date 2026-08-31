import { createHmac, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductEvent } from "@composebastion/shared";

const postJsonWebhook = vi.hoisted(() => vi.fn());
vi.mock("../src/services/webhooks.js", () => ({
  postJsonWebhook,
  shouldAllowPrivateWebhookUrls: () => true
}));
vi.mock("../src/services/crypto.js", () => ({ decryptSecret: () => "test-signing-secret" }));

const { deliverNotification, mapNotificationDelivery, retryNotificationDelivery } = await import("../src/services/notifications.js");

const event: ProductEvent = {
  id: "11111111-1111-4111-8111-111111111111",
  eventType: "deployment.rollback_failed",
  severity: "critical",
  aggregateType: "deployment_run",
  aggregateId: "run-1",
  hostId: "22222222-2222-4222-8222-222222222222",
  actorType: "system",
  actorId: null,
  payload: { message: "Configuration rollback failed" },
  deduplicationKey: null,
  occurredAt: "2026-08-31T00:00:00.000Z",
  publishedAt: null,
  createdAt: "2026-08-31T00:00:00.000Z"
};

describe("notification delivery providers", () => {
  beforeEach(() => {
    postJsonWebhook.mockReset();
    postJsonWebhook.mockResolvedValue({ ok: true, statusCode: 202 });
  });

  it("signs the exact generic webhook payload with HMAC-SHA256", async () => {
    const deliveryId = randomUUID();
    await deliverNotification({
      type: "webhook",
      webhook_url: "https://hooks.example.test/events",
      signing_secret_encrypted: "encrypted"
    }, event, deliveryId);

    const [, payload, options] = postJsonWebhook.mock.calls[0]!;
    const expected = createHmac("sha256", "test-signing-secret").update(JSON.stringify(payload)).digest("hex");
    expect(options.headers).toEqual({
      "X-ComposeBastion-Delivery": deliveryId,
      "X-ComposeBastion-Signature": `sha256=${expected}`
    });
    expect(payload.event.data).toEqual({ message: "Configuration rollback failed" });
  });

  it.each([
    ["slack", "text"],
    ["discord", "content"],
    ["teams_workflow", "attachments"]
  ])("builds a provider-specific %s payload", async (provider, expectedField) => {
    await deliverNotification({ type: provider, webhook_url: "https://hooks.example.test/events" }, event, randomUUID());
    expect(postJsonWebhook.mock.calls[0]?.[1]).toHaveProperty(expectedField);
  });

  it("maps only redacted delivery summaries and resets failed deliveries for manual retry", async () => {
    const now = new Date("2026-08-31T00:00:00.000Z");
    const mapped = mapNotificationDelivery({
      id: randomUUID(), product_event_id: event.id, subscription_id: null, channel_id: randomUUID(),
      provider: "webhook", event_type: event.eventType, severity: event.severity, status: "failed",
      attempt_count: 5, next_attempt_at: now, request_summary: { eventType: event.eventType },
      response_summary: {}, last_error: "HTTP 500", delivered_at: null, created_at: now, updated_at: now,
      webhook_url: "https://secret.example.test/?token=secret"
    });
    expect(JSON.stringify(mapped)).not.toContain("secret.example");

    const client = { query: vi.fn().mockResolvedValue({ rows: [{ id: mapped.id }] }) } as any;
    await retryNotificationDelivery(mapped.id, client);
    expect(client.query.mock.calls[0]?.[0]).toContain("attempt_count = 0");
    expect(client.query.mock.calls[0]?.[0]).toContain("status = 'failed'");
  });
});
