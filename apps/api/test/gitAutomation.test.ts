import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
const createDeploymentAnalysis = vi.hoisted(() => vi.fn());
const emitProductEvent = vi.hoisted(() => vi.fn());

vi.mock("../src/db/pool.js", () => ({ query, withTransaction: vi.fn() }));
vi.mock("../src/services/crypto.js", () => ({ decryptSecret: () => "webhook-secret-1234" }));
vi.mock("../src/services/deployments.js", () => ({ createDeploymentAnalysis }));
vi.mock("../src/services/deploymentRuns.js", () => ({ approveDeploymentRun: vi.fn(), planDeploymentRunFromAnalysis: vi.fn() }));
vi.mock("../src/services/productEvents.js", () => ({ emitProductEvent }));
vi.mock("../src/services/audit.js", () => ({ writeAuditEvent: vi.fn() }));

const sourceId = "00000000-0000-4000-8000-000000000001";
const hostId = "00000000-0000-4000-8000-000000000002";
const analysisId = "00000000-0000-4000-8000-000000000003";
const jobId = "00000000-0000-4000-8000-000000000004";
const commitSha = "a".repeat(40);

describe("signed Git automation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createDeploymentAnalysis.mockResolvedValue({ analysis: { id: analysisId }, job: { id: jobId } });
    emitProductEvent.mockResolvedValue(undefined);
  });

  it.each([
    ["github", "x-github-delivery", "delivery-github", "x-hub-signature-256"],
    ["gitlab", "x-gitlab-event-uuid", "delivery-gitlab", "x-gitlab-token"],
    ["gitea", "x-gitea-delivery", "delivery-gitea", "x-gitea-signature"]
  ] as const)("validates %s and queues an exact-revision fenced analysis", async (provider, deliveryHeader, deliveryId, signatureHeader) => {
    const payload = Buffer.from(JSON.stringify(provider === "gitlab"
      ? { project: { path_with_namespace: "acme/app" }, ref: "refs/heads/main", checkout_sha: commitSha }
      : { repository: { full_name: "acme/app" }, ref: "refs/heads/main", after: commitSha }));
    const signature = provider === "gitlab"
      ? "webhook-secret-1234"
      : createHmac("sha256", "webhook-secret-1234").update(payload).digest("hex");
    const headers = {
      [deliveryHeader]: deliveryId,
      [signatureHeader]: provider === "github" ? `sha256=${signature}` : signature
    };
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT * FROM deployment_sources")) return { rows: [{
        id: sourceId, source_type: "git", git_provider: provider,
        webhook_secret_encrypted: "encrypted", repository_identity: "acme/app",
        source_locator: "https://example.test/acme/app.git", ref_pattern: "main", branch: "main",
        compose_path: "compose.yaml", default_host_id: hostId
      }] };
      if (sql.includes("INSERT INTO git_webhook_deliveries")) return { rows: [{ id: "delivery-row", status: "received" }] };
      if (sql.includes("SELECT COALESCE")) return { rows: [{ host_id: hostId }] };
      if (sql.includes("UPDATE git_webhook_deliveries") && sql.includes("deployment_analysis_id")) {
        return { rows: [{ id: "delivery-row", status: "accepted", received_at: new Date() }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });
    const { receiveGitWebhook } = await import("../src/services/gitAutomation.js");
    const result = await receiveGitWebhook(sourceId, payload, headers);
    expect(result.delivery.status).toBe("accepted");
    expect(createDeploymentAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      sourceId,
      requestedSourceRevision: commitSha
    }), null);
  });

  it("rejects an invalid signature before parsing or enqueueing", async () => {
    query.mockResolvedValueOnce({ rows: [{
      id: sourceId, source_type: "git", git_provider: "github",
      webhook_secret_encrypted: "encrypted"
    }] });
    const { receiveGitWebhook } = await import("../src/services/gitAutomation.js");
    await expect(receiveGitWebhook(sourceId, Buffer.from("{}"), {
      "x-github-delivery": "bad",
      "x-hub-signature-256": `sha256=${"0".repeat(64)}`
    })).rejects.toMatchObject({ statusCode: 401 });
    expect(createDeploymentAnalysis).not.toHaveBeenCalled();
  });
});
