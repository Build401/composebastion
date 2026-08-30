import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installer = path.join(root, "install-agent.sh");
const realOpenSsl = spawnSync("sh", ["-c", "command -v openssl"], { encoding: "utf8" }).stdout.trim();

async function executable(file, contents) {
  await writeFile(file, contents, { mode: 0o700 });
  await chmod(file, 0o700);
}

async function harness(prefix = "composebastion-agent-installer-") {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  const bin = path.join(directory, "bin");
  const fixtures = path.join(directory, "fixtures");
  const installation = path.join(directory, "install");
  const dockerLog = path.join(directory, "docker.log");
  await Promise.all([mkdir(bin), mkdir(fixtures), writeFile(dockerLog, "")]);
  const compose = "services:\n  composebastion-agent:\n    image: example\n";
  await writeFile(path.join(fixtures, "agent-compose.image.yml"), compose);
  await writeFile(path.join(fixtures, "SHA256SUMS"), `${createHash("sha256").update(compose).digest("hex")}  agent-compose.image.yml\n`);
  await executable(path.join(bin, "curl"), `#!/bin/sh
set -eu
output=
url=
while [ "$#" -gt 0 ]; do
  case "$1" in
    --output) output=$2; shift 2 ;;
    --header) shift 2 ;;
    --*) shift ;;
    *) url=$1; shift ;;
  esac
done
if [ -n "$output" ]; then
  cp "$MOCK_FIXTURES/$(basename "$url")" "$output"
elif [ "\${MOCK_HEALTH_FAIL:-false}" = true ]; then
  exit 22
else
  printf '%s\n' '{"ok":true}'
fi
`);
  await executable(path.join(bin, "openssl"), `#!/bin/sh
if [ "$1" = dgst ]; then exec "$REAL_OPENSSL" "$@"; fi
case "$*" in
  "rand -hex 32") printf '%064d\n' 7 ;;
  *) exit 1 ;;
esac
`);
  await executable(path.join(bin, "docker"), `#!/bin/sh
printf '%s\n' "$*" >> "$MOCK_DOCKER_LOG"
case "$*" in
  "compose version") printf '%s\n' 'Docker Compose version v2' ;;
  "info") exit 0 ;;
  *" pull") [ "\${MOCK_FAIL_STAGE:-}" != pull ] || exit 19 ;;
  *" up -d") [ "\${MOCK_FAIL_STAGE:-}" != startup ] || exit 20 ;;
esac
`);
  return {
    directory,
    fixtures,
    installation,
    dockerLog,
    compose,
    baseEnv: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      COMPOSEBASTION_AGENT_INSTALL_DIR: installation,
      COMPOSEBASTION_DOWNLOAD_BASE: "https://example.invalid/release",
      COMPOSEBASTION_AGENT_VERSION: "1.2.1-test",
      COMPOSEBASTION_RELEASE_REF: "v1.2.1-test",
      MOCK_FIXTURES: fixtures,
      MOCK_DOCKER_LOG: dockerLog,
      REAL_OPENSSL: realOpenSsl
    }
  };
}

function run(environment, extra = {}) {
  const env = { ...environment, ...extra };
  for (const key of ["AGENT_TOKEN", "COMPOSEBASTION_AGENT_BIND_ADDRESS", "COMPOSEBASTION_ROTATE_AGENT_TOKEN"]) {
    if (extra[key] === undefined && environment[key] === undefined) delete env[key];
  }
  return spawnSync("sh", [installer], { encoding: "utf8", env });
}

test("agent installer creates protected persistent configuration and prints its token once", async () => {
  const h = await harness();
  try {
    const result = run(h.baseEnv, {
      COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1",
      COMPOSEBASTION_AGENT_PORT: "9090",
      AGENT_RUN_RATE_LIMIT: "45"
    });
    assert.equal(result.status, 0, result.stderr);
    const environment = await readFile(path.join(h.installation, ".env"), "utf8");
    assert.match(environment, /^COMPOSEBASTION_AGENT_VERSION=1\.2\.1-test$/m);
    assert.match(environment, /^COMPOSEBASTION_AGENT_BIND_ADDRESS=127\.0\.0\.1$/m);
    assert.match(environment, /^COMPOSEBASTION_AGENT_PORT=9090$/m);
    assert.match(environment, /^AGENT_TOKEN=0{63}7$/m);
    assert.match(environment, /^AGENT_RUN_RATE_LIMIT=45$/m);
    assert.match(result.stdout, /Agent token/);
    assert.equal((await stat(path.join(h.installation, ".env"))).mode & 0o777, 0o600);
    assert.equal((await stat(path.join(h.installation, "agent-compose.yml"))).mode & 0o777, 0o600);
    assert.equal((await stat(path.join(h.installation, ".composebastion-agent-install-state"))).mode & 0o777, 0o600);
    const state = await readFile(path.join(h.installation, ".composebastion-agent-install-state"), "utf8");
    assert.match(state, /stage=ready/);
    assert.match(state, /token_pending=none/);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("agent installer requires an explicit non-wildcard bind address", async () => {
  const h = await harness();
  try {
    const missing = run(h.baseEnv);
    assert.equal(missing.status, 64);
    assert.match(missing.stderr, /BIND_ADDRESS is required/);
    const wildcard = run(h.baseEnv, { COMPOSEBASTION_AGENT_BIND_ADDRESS: "0.0.0.0" });
    assert.equal(wildcard.status, 64);
    assert.match(wildcard.stderr, /must not be a wildcard/);
    const invalid = run(h.baseEnv, { COMPOSEBASTION_AGENT_BIND_ADDRESS: "192.0.2.999" });
    assert.equal(invalid.status, 64);
    assert.match(invalid.stderr, /valid IPv4 address/);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("agent installer preserves its token across failure, retry, and version update", async () => {
  const h = await harness();
  try {
    const failed = run(h.baseEnv, { COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1", MOCK_FAIL_STAGE: "startup" });
    assert.equal(failed.status, 1);
    const firstEnvironment = await readFile(path.join(h.installation, ".env"), "utf8");
    const token = firstEnvironment.match(/^AGENT_TOKEN=(.+)$/m)?.[1];
    const resumed = run(h.baseEnv);
    assert.equal(resumed.status, 0, resumed.stderr);
    assert.match(resumed.stdout, /Agent token/);
    const updated = run(h.baseEnv, { COMPOSEBASTION_AGENT_VERSION: "1.2.2-test" });
    assert.equal(updated.status, 0, updated.stderr);
    assert.doesNotMatch(updated.stdout, /Agent token/);
    const finalEnvironment = await readFile(path.join(h.installation, ".env"), "utf8");
    assert.match(finalEnvironment, /^COMPOSEBASTION_AGENT_VERSION=1\.2\.2-test$/m);
    assert.equal(finalEnvironment.match(/^AGENT_TOKEN=(.+)$/m)?.[1], token);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("agent token changes only through explicit rotation", async () => {
  const h = await harness();
  try {
    assert.equal(run(h.baseEnv, { COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1" }).status, 0);
    const accidental = run(h.baseEnv, { AGENT_TOKEN: "different-token-that-is-long-enough" });
    assert.equal(accidental.status, 1);
    assert.match(accidental.stderr, /ROTATE_AGENT_TOKEN=true/);
    const rotated = run(h.baseEnv, {
      AGENT_TOKEN: "intentionally-rotated-token-value",
      COMPOSEBASTION_ROTATE_AGENT_TOKEN: "true",
      MOCK_FAIL_STAGE: "startup"
    });
    assert.equal(rotated.status, 1);
    assert.match(rotated.stdout, /rotation is persisted/);
    const recovered = run(h.baseEnv);
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.match(recovered.stdout, /token was rotated/);
    assert.match(recovered.stdout, /intentionally-rotated-token-value/);
    assert.match(await readFile(path.join(h.installation, ".env"), "utf8"), /^AGENT_TOKEN=intentionally-rotated-token-value$/m);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("agent installer refuses Compose customization and checksum mismatch", async () => {
  const customized = await harness("composebastion-agent-custom-");
  try {
    assert.equal(run(customized.baseEnv, { COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1" }).status, 0);
    await writeFile(path.join(customized.installation, "agent-compose.yml"), "customized\n");
    const result = run(customized.baseEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /customized/);
  } finally { await rm(customized.directory, { recursive: true, force: true }); }
  const checksum = await harness("composebastion-agent-checksum-");
  try {
    await writeFile(path.join(checksum.fixtures, "agent-compose.image.yml"), "tampered\n");
    const result = run(checksum.baseEnv, { COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checksum verification failed/);
  } finally { await rm(checksum.directory, { recursive: true, force: true }); }
});

test("agent installer preserves configuration after readiness timeout", async () => {
  const h = await harness();
  try {
    const result = run(h.baseEnv, {
      COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1",
      COMPOSEBASTION_AGENT_START_TIMEOUT_SECONDS: "1",
      MOCK_HEALTH_FAIL: "true"
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /authenticated health endpoint/);
    assert.match(await readFile(path.join(h.installation, ".env"), "utf8"), /^AGENT_TOKEN=/m);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("agent installer rejects invalid limits and conflicting persisted networking", async () => {
  const invalid = await harness("composebastion-agent-limit-");
  try {
    const result = run(invalid.baseEnv, {
      COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1",
      AGENT_STREAM_RATE_LIMIT: "0"
    });
    assert.equal(result.status, 64);
    assert.match(result.stderr, /rate limits must be positive integers/);
  } finally { await rm(invalid.directory, { recursive: true, force: true }); }

  const conflict = await harness("composebastion-agent-port-conflict-");
  try {
    assert.equal(run(conflict.baseEnv, {
      COMPOSEBASTION_AGENT_BIND_ADDRESS: "127.0.0.1",
      COMPOSEBASTION_AGENT_PORT: "9090"
    }).status, 0);
    const result = run(conflict.baseEnv, { COMPOSEBASTION_AGENT_PORT: "9091" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /differs from the persisted value/);
  } finally { await rm(conflict.directory, { recursive: true, force: true }); }
});
