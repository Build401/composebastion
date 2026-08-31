import { z } from "zod";

export const REPOSITORY_AGENT_TOKEN_PLACEHOLDERS = Object.freeze([
  "change-this-to-a-long-random-token",
  "replace-this-with-a-long-random-token",
  "replace-with-a-long-random-token",
  "composebastion-agent-token",
  "your-composebastion-agent-token",
  "ci-test-agent-token-which-is-at-least-32-chars-long",
  "compose-contract-agent-token-0123456789abcdef",
  "9f6fef649ab34306b881ec545f728771"
]);
const knownPlaceholderTokens = new Set(REPOSITORY_AGENT_TOKEN_PLACEHOLDERS);

export function isKnownPlaceholderAgentToken(value: string) {
  return knownPlaceholderTokens.has(value.trim().toLowerCase());
}

export const agentTokenSchema = z.string()
  .trim()
  .min(24, "AGENT_TOKEN must contain at least 24 characters")
  .refine((value) => !isKnownPlaceholderAgentToken(value), "AGENT_TOKEN must not use a documented placeholder value");

export const AGENT_RATE_LIMIT_DEFAULTS = Object.freeze({
  read: 120,
  run: 30,
  file: 60,
  stream: 10
});

function agentRateLimitSchema(name: string, defaultValue: number) {
  const message = `${name} must be a positive safe integer (requests per minute); leave it blank to use ${defaultValue}`;
  return z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
    z.union([
      z.string().trim().regex(/^\d+$/, message).transform(Number),
      z.number()
    ])
      .pipe(z.number().int(message).min(1, message).max(Number.MAX_SAFE_INTEGER, message))
      .default(defaultValue)
  );
}

function blankToUndefined(value: unknown) {
  return typeof value === "string" && value.trim() === "" ? undefined : value;
}

export function parseAgentEnvironment(source: NodeJS.ProcessEnv) {
  return z.object({
    NODE_ENV: z.string().default("development"),
    AGENT_HOST: z.string().default("0.0.0.0"),
    AGENT_PORT: z.coerce.number().int().min(1).max(65535).default(8090),
    AGENT_TOKEN: agentTokenSchema,
    AGENT_READ_RATE_LIMIT: agentRateLimitSchema("AGENT_READ_RATE_LIMIT", AGENT_RATE_LIMIT_DEFAULTS.read),
    AGENT_RUN_RATE_LIMIT: agentRateLimitSchema("AGENT_RUN_RATE_LIMIT", AGENT_RATE_LIMIT_DEFAULTS.run),
    AGENT_FILE_RATE_LIMIT: agentRateLimitSchema("AGENT_FILE_RATE_LIMIT", AGENT_RATE_LIMIT_DEFAULTS.file),
    AGENT_STREAM_RATE_LIMIT: agentRateLimitSchema("AGENT_STREAM_RATE_LIMIT", AGENT_RATE_LIMIT_DEFAULTS.stream),
    OUTBOUND_MANAGER_URL: z.preprocess(blankToUndefined, z.string().url().optional()),
    OUTBOUND_ENROLLMENT_TOKEN: z.preprocess(blankToUndefined, z.string().min(40).optional()),
    OUTBOUND_AGENT_STATE_DIR: z.string().default("/data/composebastion-agent"),
    OUTBOUND_RECONNECT_MAX_MS: z.coerce.number().int().min(1_000).max(60_000).default(30_000)
  }).parse(source);
}

export function resolveAgentVersion(configuredVersion: string | undefined, packageVersion: string | undefined) {
  const configured = configuredVersion?.trim();
  if (configured && !["source", "unknown"].includes(configured.toLowerCase())) return configured;
  return packageVersion?.trim() || "unknown";
}
