import { createHmac } from "node:crypto";
import path from "node:path";

const providers = new Set(["github", "gitlab", "gitea"]);

function requiredString(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

function uuid(value, label) {
  const parsed = requiredString(value, label);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parsed)) {
    throw new Error(`${label} must be a UUID`);
  }
  return parsed;
}

function environmentSecret(name, label, environment) {
  const key = requiredString(name, `${label}Env`);
  const value = environment[key];
  if (!value) throw new Error(`${label} environment variable ${key} is empty`);
  return value;
}

export function validateSoakConfig(input, { repositoryRoot, environment = process.env } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Soak config must be a JSON object");
  const baseUrl = new URL(requiredString(input.baseUrl, "baseUrl"));
  if (!/^https?:$/.test(baseUrl.protocol)) throw new Error("baseUrl must use HTTP or HTTPS");
  const composeFiles = input.docker?.composeFiles;
  if (!Array.isArray(composeFiles) || composeFiles.length === 0) throw new Error("docker.composeFiles must contain at least one Compose file");
  const root = path.resolve(requiredString(repositoryRoot, "repositoryRoot"));
  const resolvedFiles = composeFiles.map((file, index) => {
    const candidate = path.resolve(root, requiredString(file, `docker.composeFiles[${index}]`));
    if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
      throw new Error(`docker.composeFiles[${index}] escapes the repository root`);
    }
    return candidate;
  });
  const provider = requiredString(input.webhook?.provider, "webhook.provider");
  if (!providers.has(provider)) throw new Error("webhook.provider must be github, gitlab, or gitea");
  const commitSha = requiredString(input.webhook?.commitSha, "webhook.commitSha").toLowerCase();
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commitSha)) throw new Error("webhook.commitSha must be an exact 40- or 64-character commit SHA");
  return Object.freeze({
    baseUrl: baseUrl.toString().replace(/\/$/, ""),
    username: requiredString(input.credentials?.username, "credentials.username"),
    password: environmentSecret(input.credentials?.passwordEnv, "credentials.password", environment),
    expiredToken: environmentSecret(input.expiredTokenEnv, "expiredToken", environment),
    docker: Object.freeze({
      projectName: requiredString(input.docker?.projectName, "docker.projectName"),
      composeFiles: Object.freeze(resolvedFiles),
      workerService: requiredString(input.docker?.workerService, "docker.workerService"),
      agentService: requiredString(input.docker?.agentService, "docker.agentService"),
      unhealthyService: requiredString(input.docker?.unhealthyService, "docker.unhealthyService")
    }),
    outboundAgent: Object.freeze({
      id: uuid(input.outboundAgent?.id, "outboundAgent.id"),
      hostId: uuid(input.outboundAgent?.hostId, "outboundAgent.hostId")
    }),
    webhook: Object.freeze({
      provider,
      sourceId: uuid(input.webhook?.sourceId, "webhook.sourceId"),
      secret: environmentSecret(input.webhook?.secretEnv, "webhook.secret", environment),
      repository: requiredString(input.webhook?.repository, "webhook.repository"),
      ref: requiredString(input.webhook?.ref, "webhook.ref"),
      commitSha
    }),
    notification: Object.freeze({
      failingChannelId: uuid(input.notification?.failingChannelId, "notification.failingChannelId")
    }),
    timeouts: Object.freeze({
      recoverySeconds: Number.isInteger(input.timeouts?.recoverySeconds) ? input.timeouts.recoverySeconds : 180,
      pollSeconds: Number.isInteger(input.timeouts?.pollSeconds) ? input.timeouts.pollSeconds : 5
    })
  });
}

export function webhookFixture(config, deliveryId) {
  const payload = config.webhook.provider === "gitlab"
    ? { ref: config.webhook.ref, checkout_sha: config.webhook.commitSha, project: { path_with_namespace: config.webhook.repository } }
    : { ref: config.webhook.ref, after: config.webhook.commitSha, repository: { full_name: config.webhook.repository } };
  const body = JSON.stringify(payload);
  const headers = { "content-type": "application/json" };
  if (config.webhook.provider === "github") {
    headers["x-github-delivery"] = deliveryId;
    headers["x-hub-signature-256"] = `sha256=${createHmac("sha256", config.webhook.secret).update(body).digest("hex")}`;
  } else if (config.webhook.provider === "gitlab") {
    headers["x-gitlab-event-uuid"] = deliveryId;
    headers["x-gitlab-token"] = config.webhook.secret;
  } else {
    headers["x-gitea-delivery"] = deliveryId;
    headers["x-gitea-signature"] = createHmac("sha256", config.webhook.secret).update(body).digest("hex");
  }
  return { body, headers };
}

export function redactSoakReport(value, secrets) {
  const secretValues = [...new Set(secrets.filter((item) => typeof item === "string" && item.length > 0))];
  const visit = (current) => {
    if (Array.isArray(current)) return current.map(visit);
    if (current && typeof current === "object") return Object.fromEntries(Object.entries(current).map(([key, item]) => [key, visit(item)]));
    if (typeof current !== "string") return current;
    return secretValues.reduce((text, secret) => text.split(secret).join("[redacted]"), current);
  };
  return visit(value);
}

export function composeArguments(config, action, service) {
  return [
    "compose",
    "-p", config.docker.projectName,
    ...config.docker.composeFiles.flatMap((file) => ["-f", file]),
    action,
    service
  ];
}
