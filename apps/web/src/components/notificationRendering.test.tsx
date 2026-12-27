import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DockerHost, NotificationChannel } from "@composebastion/shared";
import { NotificationSubscriptionsPanel } from "./panels/NotificationSubscriptionsPanel.js";

const channel = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Operations webhook",
  type: "webhook",
  emailTo: null,
  webhookUrl: "https://hooks.example.test/events",
  enabled: true,
  signingSecretConfigured: true,
  lastTestedAt: null,
  lastTestStatus: null,
  createdAt: "2026-08-31T00:00:00.000Z",
  updatedAt: "2026-08-31T00:00:00.000Z"
} satisfies NotificationChannel;

const host = {
  id: "00000000-0000-4000-8000-000000000002", name: "Production", hostname: "prod.example.test",
  port: 22, username: "docker", connectionMode: "ssh", sshAuthType: "key", agentUrl: null,
  dockerSocketPath: "/var/run/docker.sock", tags: ["production"], lastStatus: "online",
  lastSeenAt: null, lastError: null, dockerVersion: null, composeVersion: null, agentVersion: null,
  createdAt: "2026-08-31T00:00:00.000Z", updatedAt: "2026-08-31T00:00:00.000Z"
} satisfies DockerHost;

describe("notification operations rendering", () => {
  it("renders filters, provider selection, redacted history, and manual retry guidance", () => {
    const markup = renderToStaticMarkup(<NotificationSubscriptionsPanel channels={[channel]} hosts={[host]} />);
    expect(markup).toContain("Event subscriptions");
    expect(markup).toContain("Minimum severity");
    expect(markup).toContain("Subscription host tag");
    expect(markup).toContain("Delivery history");
    expect(markup).toContain("Failed deliveries remain available for manual retry");
  });
});
