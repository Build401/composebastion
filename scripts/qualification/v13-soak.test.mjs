import assert from "node:assert/strict";
import { test } from "node:test";
import { composeArguments, redactSoakReport, validateSoakConfig, webhookFixture } from "./v13-soak-lib.mjs";

const root = "/tmp/composebastion-qualification-root";
const input = {
  baseUrl: "https://composebastion.example.test/",
  credentials: { username: "owner", passwordEnv: "SOAK_PASSWORD" },
  expiredTokenEnv: "SOAK_EXPIRED_TOKEN",
  docker: {
    projectName: "composebastion-soak",
    composeFiles: ["docker-compose.yml", "qualification/soak.yml"],
    workerService: "worker",
    agentService: "outbound-agent",
    unhealthyService: "unhealthy-app"
  },
  outboundAgent: {
    id: "11111111-1111-4111-8111-111111111111",
    hostId: "22222222-2222-4222-8222-222222222222"
  },
  webhook: {
    provider: "github",
    sourceId: "33333333-3333-4333-8333-333333333333",
    secretEnv: "SOAK_WEBHOOK_SECRET",
    repository: "example/qualification",
    ref: "refs/heads/main",
    commitSha: "a".repeat(40)
  },
  notification: { failingChannelId: "44444444-4444-4444-8444-444444444444" }
};
const environment = {
  SOAK_PASSWORD: "private-password",
  SOAK_EXPIRED_TOKEN: "cbt_expired.private-token",
  SOAK_WEBHOOK_SECRET: "private-webhook-secret"
};

test("validates an exact, repository-bound soak topology", () => {
  const config = validateSoakConfig(input, { repositoryRoot: root, environment });
  assert.equal(config.baseUrl, "https://composebastion.example.test");
  assert.deepEqual(config.docker.composeFiles, [`${root}/docker-compose.yml`, `${root}/qualification/soak.yml`]);
  assert.deepEqual(composeArguments(config, "restart", "worker"), [
    "compose", "-p", "composebastion-soak", "-f", `${root}/docker-compose.yml`, "-f", `${root}/qualification/soak.yml`, "restart", "worker"
  ]);
});

test("rejects Compose files outside the qualification checkout", () => {
  assert.throws(() => validateSoakConfig({ ...input, docker: { ...input.docker, composeFiles: ["../escape.yml"] } }, { repositoryRoot: root, environment }), /escapes/);
});

test("signs duplicate webhook fixtures without leaking the configured secret", () => {
  const config = validateSoakConfig(input, { repositoryRoot: root, environment });
  const request = webhookFixture(config, "delivery-1");
  assert.match(request.headers["x-hub-signature-256"], /^sha256=[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(request), /private-webhook-secret/);
});

test("redacts every configured secret from nested soak evidence", () => {
  const redacted = redactSoakReport({ error: `password=${environment.SOAK_PASSWORD}`, nested: [environment.SOAK_EXPIRED_TOKEN] }, Object.values(environment));
  assert.deepEqual(redacted, { error: "password=[redacted]", nested: ["[redacted]"] });
});
