import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AdminUser, DockerHost } from "@composebastion/shared";
import { ConfirmProvider } from "./ConfirmProvider.js";
import { AccessPanel } from "./panels/AccessPanel.js";
import { UserAccessGrantsPanel } from "./panels/UserAccessGrantsPanel.js";

const host = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Production",
  hostname: "docker.example.test",
  port: 22,
  username: "docker",
  connectionMode: "ssh",
  sshAuthType: "key",
  agentUrl: null,
  dockerSocketPath: "/var/run/docker.sock",
  tags: ["production"],
  lastStatus: "online",
  lastSeenAt: null,
  lastError: null,
  dockerVersion: null,
  composeVersion: null,
  agentVersion: null,
  createdAt: "2026-08-31T00:00:00.000Z",
  updatedAt: "2026-08-31T00:00:00.000Z"
} satisfies DockerHost;

const owner = {
  id: "00000000-0000-4000-8000-000000000002",
  name: "Owner",
  username: "owner",
  email: "owner@example.test",
  role: "owner",
  isActive: true,
  lastLoginAt: null,
  createdAt: "2026-08-31T00:00:00.000Z"
} satisfies AdminUser;

describe("identity and scoped-access rendering", () => {
  it("renders service-account scopes and complete OIDC administration fields", () => {
    const markup = renderToStaticMarkup(<ConfirmProvider><AccessPanel hosts={[host]} /></ConfirmProvider>);
    expect(markup).toContain("Service account scope");
    expect(markup).toContain("OpenID Connect");
    expect(markup).toContain("OIDC issuer URL");
    expect(markup).toContain("Create users just in time");
    expect(markup).toContain("Local owner sign-in stays available as break-glass access");
  });

  it("renders the scoped-user grant editor and role-ceiling explanation", () => {
    const markup = renderToStaticMarkup(<UserAccessGrantsPanel users={[owner]} currentUser={owner} />);
    expect(markup).toContain("Scoped user access");
    expect(markup).toContain("A user&#x27;s role is a ceiling");
    expect(markup).toContain("Owners always retain exactly one global owner grant");
  });
});
