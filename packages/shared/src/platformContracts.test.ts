import { describe, expect, it } from "vitest";
import {
  agentProtocolEnvelopeSchema,
  capabilitiesResponseSchema,
  deploymentHealthGateSchema,
  deploymentPolicySchema,
  deploymentRunSchema,
  ingressRouteSchema,
  serviceAccountSchema
} from "./index.js";

const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const timestamp = "2026-08-31T12:00:00.000Z";

describe("1.3 platform contracts", () => {
  it("publishes all beta capabilities without an outbound telemetry flag", () => {
    const response = capabilitiesResponseSchema.parse({
      telemetryEnabled: false,
      capabilities: [
        "safe_deploy",
        "git_automation",
        "outbound_agent",
        "fleet",
        "oidc",
        "notifications",
        "managed_ingress"
      ].map((key) => ({ key, enabled: true, maturity: "beta", usageCount: 0, usageTrackedLocally: true }))
    });
    expect(response.capabilities).toHaveLength(7);
    expect(() => capabilitiesResponseSchema.parse({ ...response, telemetryEnabled: true })).toThrow();
  });

  it("uses recovery-first deployment and health-gate defaults", () => {
    expect(deploymentPolicySchema.parse({})).toEqual({
      approvalMode: "manual",
      recoveryMode: "required",
      automaticConfigurationRollback: true
    });
    expect(deploymentHealthGateSchema.parse({})).toEqual({
      timeoutSeconds: 300,
      runningStabilitySeconds: 30,
      probeUrl: null,
      probeSuccesses: 3,
      probeIntervalSeconds: 5,
      validateTls: true
    });
  });

  it("requires an immutable exact source identity for deployment runs", () => {
    const base = {
      id: id("1"),
      stackId: id("2"),
      hostId: id("3"),
      targetKey: "sampleapp",
      sourceId: id("4"),
      state: "planned",
      sourceRevision: "a".repeat(40),
      uploadedSourceDigest: null,
      composeDigest: "b".repeat(64),
      environmentDigest: "c".repeat(64),
      imageLockDigest: "d".repeat(64),
      resolvedImages: { api: "example/api@sha256:" + "e".repeat(64) },
      previousStackVersionId: null,
      triggerPrincipalType: "user",
      triggerPrincipalId: id("5"),
      idempotencyKey: "deploy-1",
      recoveryPointId: null,
      policy: {},
      healthGate: {},
      plan: {},
      healthEvidence: {},
      rollbackEvidence: {},
      error: null,
      cancellationRequestedAt: null,
      mutationStartedAt: null,
      completedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    expect(deploymentRunSchema.parse(base).sourceRevision).toBe("a".repeat(40));
    expect(() => deploymentRunSchema.parse({ ...base, sourceRevision: null })).toThrow("exact Git revision");
  });

  it("prevents owner service accounts and keeps ingress ports bounded", () => {
    expect(() => serviceAccountSchema.parse({
      id: id("1"), name: "automation", description: null, maximumRole: "owner",
      active: true, createdAt: timestamp, updatedAt: timestamp
    })).toThrow();
    expect(() => ingressRouteSchema.parse({
      id: id("1"), gatewayId: id("2"), hostId: id("3"), stackId: id("4"),
      serviceName: "web", domain: "app.example.test", targetPort: 70_000,
      tlsEnabled: true, certificateResolver: "letsencrypt", healthProbeUrl: null,
      status: "pending", createdAt: timestamp, updatedAt: timestamp
    })).toThrow();
  });

  it("rejects protocol payloads without digest-bound command evidence", () => {
    expect(() => agentProtocolEnvelopeSchema.parse({
      protocolVersion: 1,
      type: "command",
      messageId: id("1"),
      commandId: id("2"),
      remoteOperationId: id("3"),
      deadline: timestamp,
      payloadDigest: "not-a-digest",
      payload: {},
      sentAt: timestamp
    })).toThrow();
  });
});
