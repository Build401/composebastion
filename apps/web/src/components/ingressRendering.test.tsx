import { MemoryRouter } from "react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ComposeStack, DockerHost } from "@composebastion/shared";
import { ConfirmProvider } from "./ConfirmProvider.js";
import { ToastProvider } from "./ToastProvider.js";
import { IngressPanel } from "./panels/IngressPanel.js";

const host = {
  id: "00000000-0000-4000-8000-000000000001", name: "Production", hostname: "docker.example.test",
  port: 22, username: "docker", connectionMode: "ssh", sshAuthType: "key", agentUrl: null,
  dockerSocketPath: "/var/run/docker.sock", tags: ["production"], lastStatus: "online",
  lastSeenAt: null, lastError: null, dockerVersion: null, composeVersion: null, agentVersion: null,
  createdAt: "2026-08-31T00:00:00.000Z", updatedAt: "2026-08-31T00:00:00.000Z"
} satisfies DockerHost;

const stack = {
  id: "00000000-0000-4000-8000-000000000002", hostId: host.id, name: "Web", projectName: "web",
  composeYaml: "services:\n  web:\n    image: nginx\n    expose: [80]\n", env: "", status: "running",
  currentVersionId: null, currentVersionNumber: null, domains: [], exposedService: null, exposedPort: null,
  tlsDesired: false, updatePolicyEnabled: false, updatePolicyChannel: null, sourceType: "ui",
  sourceRepositoryUrl: null, sourceBranch: null, sourceWorkingDir: null, sourceComposePath: null,
  sourceCurrentCommitSha: null, sourceLatestCommitSha: null, deploymentSourceId: null, sourceCheckedAt: null,
  sourceCheckError: null, lastDeployError: null, createdAt: host.createdAt, updatedAt: host.updatedAt
} satisfies ComposeStack;

describe("ingress operations rendering", () => {
  it("renders managed gateway and structural route workflows", () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter><ConfirmProvider><ToastProvider><IngressPanel hosts={[host]} stacks={[stack]} canOperate /></ToastProvider></ConfirmProvider></MemoryRouter>
    );
    expect(markup).toContain("Traefik gateways");
    expect(markup).toContain("Install managed Traefik");
    expect(markup).toContain("Managed routes");
    expect(markup).toContain("Create a managed route");
    expect(markup).toContain("preserve every label not owned by ComposeBastion");
    expect(markup).toContain("Let&#x27;s Encrypt TLS");
  });
});
