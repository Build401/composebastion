import { describe, expect, it } from "vitest";
import { notificationSubscriptionInputSchema } from "./notifications.js";

describe("notification contracts", () => {
  it("accepts product-event, severity, host, and tag filters", () => {
    expect(notificationSubscriptionInputSchema.parse({
      name: "Production failures",
      channelId: "11111111-1111-4111-8111-111111111111",
      eventTypes: ["deployment.rollback_failed"],
      minimumSeverity: "error",
      hostIds: ["22222222-2222-4222-8222-222222222222"],
      hostTags: ["production"]
    })).toMatchObject({ enabled: true, minimumSeverity: "error" });
  });

  it("rejects duplicate filters and invalid event names", () => {
    expect(() => notificationSubscriptionInputSchema.parse({
      name: "Duplicate",
      channelId: "11111111-1111-4111-8111-111111111111",
      eventTypes: ["Deployment Failed", "Deployment Failed"]
    })).toThrow();
  });
});
