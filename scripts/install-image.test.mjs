import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installer = path.join(root, "install.sh");
const realOpenSsl = spawnSync("sh", ["-c", "command -v openssl"], { encoding: "utf8" }).stdout.trim();

async function executable(file, contents) {
  await writeFile(file, contents, { mode: 0o700 });
  await chmod(file, 0o700);
}

async function harness(prefix = "composebastion-installer-") {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  const bin = path.join(directory, "bin");
  const fixtures = path.join(directory, "fixtures");
  const installation = path.join(directory, "install");
  const dockerLog = path.join(directory, "docker.log");
  await Promise.all([mkdir(bin), mkdir(fixtures), writeFile(dockerLog, "")]);
  const compose = "services:\n  app:\n    image: example\n";
  const environment = [
    "APP_SECRET=placeholder",
    "POSTGRES_PASSWORD=placeholder",
    "DATABASE_URL=placeholder",
    "COMPOSEBASTION_VERSION=latest",
    "COMPOSEBASTION_HTTP_PORT=8080",
    "COMPOSEBASTION_HTTP_BIND_ADDRESS=0.0.0.0",
    "COMPOSEBASTION_BACKUP_DIR=/srv/composebastion/backups",
    "SECURE_COOKIES=true",
    ""
  ].join("\n");
  await Promise.all([
    writeFile(path.join(fixtures, "docker-compose.image.yml"), compose),
    writeFile(path.join(fixtures, "composebastion.env.example"), environment)
  ]);
  const checksums = [
    ["docker-compose.image.yml", compose],
    ["composebastion.env.example", environment]
  ].map(([name, value]) => `${createHash("sha256").update(value).digest("hex")}  ${name}`).join("\n");
  await writeFile(path.join(fixtures, "SHA256SUMS"), `${checksums}\n`);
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
  "rand -hex 48") printf '%096d\n' 0 ;;
  "rand -hex 32") printf '%064d\n' 0 ;;
  *) exit 1 ;;
esac
`);
  await executable(path.join(bin, "docker"), `#!/bin/sh
printf '%s\n' "$*" >> "$MOCK_DOCKER_LOG"
case "$*" in
  "compose version") printf '%s\n' 'Docker Compose version v2' ;;
  "info") exit "\${MOCK_DOCKER_INFO_EXIT:-0}" ;;
  *" pull") [ "\${MOCK_FAIL_STAGE:-}" != pull ] || exit 19 ;;
  *" up -d") [ "\${MOCK_FAIL_STAGE:-}" != startup ] || exit 20 ;;
esac
`);
  const baseEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    COMPOSEBASTION_INSTALL_DIR: installation,
    COMPOSEBASTION_DOWNLOAD_BASE: "https://example.invalid/release",
    COMPOSEBASTION_IMAGE_VERSION: "1.2.1-test",
    COMPOSEBASTION_RELEASE_REF: "v1.2.1-test",
    MOCK_FIXTURES: fixtures,
    MOCK_DOCKER_LOG: dockerLog,
    REAL_OPENSSL: realOpenSsl
  };
  return { directory, bin, fixtures, installation, dockerLog, baseEnv, compose };
}

function run(environment, extra = {}) {
  return spawnSync("/bin/sh", [installer], { encoding: "utf8", env: { ...environment, ...extra } });
}

test("image installer creates protected configuration and waits for readiness", async () => {
  const h = await harness();
  try {
    const result = run(h.baseEnv, {
      COMPOSEBASTION_HTTP_PORT: "9080",
      COMPOSEBASTION_HTTP_BIND_ADDRESS: "192.0.2.10",
      COMPOSEBASTION_SECURE_COOKIES: "true"
    });
    assert.equal(result.status, 0, result.stderr);
    const environment = await readFile(path.join(h.installation, ".env"), "utf8");
    assert.match(environment, /^APP_SECRET=0{96}$/m);
    assert.match(environment, /^POSTGRES_PASSWORD=0{64}$/m);
    assert.match(environment, /^COMPOSEBASTION_VERSION=1\.2\.1-test$/m);
    assert.match(environment, /^COMPOSEBASTION_HTTP_PORT=9080$/m);
    assert.match(environment, /^SECURE_COOKIES=true$/m);
    assert.equal((await stat(path.join(h.installation, ".env"))).mode & 0o777, 0o600);
    assert.equal((await stat(path.join(h.installation, "docker-compose.image.yml"))).mode & 0o777, 0o600);
    assert.equal((await stat(path.join(h.installation, ".composebastion-install-state"))).mode & 0o777, 0o600);
    assert.equal((await stat(path.join(h.installation, "backups"))).mode & 0o777, 0o750);
    assert.match(await readFile(path.join(h.installation, ".composebastion-install-state"), "utf8"), /stage=ready/);
    assert.match(result.stdout, /Another machine: http:\/\/<Docker-host-IP>:9080/);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("image installer preserves secrets and resumes after a pull failure", async () => {
  const h = await harness();
  try {
    const failed = run(h.baseEnv, { MOCK_FAIL_STAGE: "pull" });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Retry safely/);
    const before = await readFile(path.join(h.installation, ".env"), "utf8");
    assert.match(await readFile(path.join(h.installation, ".composebastion-install-state"), "utf8"), /stage=configured/);
    const resumed = run(h.baseEnv);
    assert.equal(resumed.status, 0, resumed.stderr);
    assert.equal(await readFile(path.join(h.installation, ".env"), "utf8"), before);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("image installer resumes after startup failure without pulling again", async () => {
  const h = await harness();
  try {
    assert.equal(run(h.baseEnv, { MOCK_FAIL_STAGE: "startup" }).status, 1);
    await writeFile(h.dockerLog, "");
    assert.equal(run(h.baseEnv).status, 0);
    const log = await readFile(h.dockerLog, "utf8");
    assert.doesNotMatch(log, / pull$/m);
    assert.match(log, / up -d$/m);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("image installer reports readiness timeout without deleting configuration", async () => {
  const h = await harness();
  try {
    const result = run(h.baseEnv, { MOCK_HEALTH_FAIL: "true", COMPOSEBASTION_START_TIMEOUT_SECONDS: "1" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /readiness endpoint/);
    assert.match(await readFile(path.join(h.installation, ".env"), "utf8"), /^APP_SECRET=/m);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("image installer adopts an exact matching partial installation", async () => {
  const h = await harness();
  try {
    await mkdir(h.installation);
    await writeFile(path.join(h.installation, ".env"), "COMPOSEBASTION_VERSION=1.2.1-test\nCOMPOSEBASTION_HTTP_PORT=8080\nCOMPOSEBASTION_HTTP_BIND_ADDRESS=0.0.0.0\nSECURE_COOKIES=false\nAPP_SECRET=keep-me-safe-and-longer-than-thirty-two-characters\nPOSTGRES_PASSWORD=keep-database-password\n");
    await writeFile(path.join(h.installation, "docker-compose.image.yml"), h.compose);
    const result = run(h.baseEnv);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Adopted a matching partial/);
    assert.match(await readFile(path.join(h.installation, ".env"), "utf8"), /APP_SECRET=keep-me-safe/);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("image installer refuses customized and different-version installs", async () => {
  for (const [version, compose, expected] of [["1.2.1-test", "custom\n", /customized/], ["1.2.0", "services:\n  app:\n    image: example\n", /upgrade guide/]]) {
    const h = await harness("composebastion-installer-conflict-");
    try {
      await mkdir(h.installation);
      await writeFile(path.join(h.installation, ".env"), `COMPOSEBASTION_VERSION=${version}\n`);
      await writeFile(path.join(h.installation, "docker-compose.image.yml"), compose);
      const result = run(h.baseEnv);
      assert.equal(result.status, 1);
      assert.match(result.stderr, expected);
    } finally { await rm(h.directory, { recursive: true, force: true }); }
  }
});

test("image installer fails closed on checksum mismatch and Docker access failure", async () => {
  const checksumHarness = await harness("composebastion-installer-checksum-");
  try {
    await writeFile(path.join(checksumHarness.fixtures, "docker-compose.image.yml"), "tampered\n");
    const result = run(checksumHarness.baseEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checksum verification failed/);
  } finally { await rm(checksumHarness.directory, { recursive: true, force: true }); }
  const dockerHarness = await harness("composebastion-installer-docker-");
  try {
    const result = run(dockerHarness.baseEnv, { MOCK_DOCKER_INFO_EXIT: "1" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Docker daemon/);
  } finally { await rm(dockerHarness.directory, { recursive: true, force: true }); }
});

test("image installer reports a missing prerequisite before creating configuration", async () => {
  const h = await harness("composebastion-installer-prerequisite-");
  try {
    const result = run(h.baseEnv, { PATH: h.bin });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Required command is not installed: sed/);
    await assert.rejects(readFile(path.join(h.installation, ".env")), { code: "ENOENT" });
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});

test("image installer rejects invalid bind addresses and conflicting retry options", async () => {
  const invalid = await harness("composebastion-installer-bind-");
  try {
    const result = run(invalid.baseEnv, { COMPOSEBASTION_HTTP_BIND_ADDRESS: "999.0.2.10" });
    assert.equal(result.status, 64);
    assert.match(result.stderr, /valid IPv4 address/);
  } finally { await rm(invalid.directory, { recursive: true, force: true }); }

  const conflict = await harness("composebastion-installer-option-conflict-");
  try {
    assert.equal(run(conflict.baseEnv, { COMPOSEBASTION_HTTP_PORT: "9080" }).status, 0);
    const result = run(conflict.baseEnv, { COMPOSEBASTION_HTTP_PORT: "9081" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /differs from the persisted value/);
  } finally { await rm(conflict.directory, { recursive: true, force: true }); }
});

test("a retry accepts the protected backup directory after storage-init takes ownership", async () => {
  const h = await harness();
  try {
    const first = run(h.baseEnv);
    assert.equal(first.status, 0, first.stderr);
    const backup = path.join(h.installation, "backups");
    const config = await readFile(path.join(h.installation, ".env"), "utf8");
    const realChmod = spawnSync("sh", ["-c", "command -v chmod"], { encoding: "utf8" }).stdout.trim();
    // Linux rejects chmod by a non-owner even when the mode would be unchanged.
    await executable(path.join(h.bin, "chmod"), `#!/bin/sh
for name in "$@"; do
  case "$name" in backups|*/backups) echo "backup directory owned by runtime" >&2; exit 1 ;; esac
done
exec "$REAL_CHMOD" "$@"
`);
    const retry = run(h.baseEnv, { REAL_CHMOD: realChmod });
    assert.equal(retry.status, 0, retry.stderr);
    assert.equal((await stat(backup)).mode & 0o777, 0o750);
    assert.equal(await readFile(path.join(h.installation, ".env"), "utf8"), config);
    await chmod(backup, 0o777);
    const unsafe = run(h.baseEnv, { REAL_CHMOD: realChmod });
    assert.notEqual(unsafe.status, 0);
    assert.match(unsafe.stderr, /backup directory/);
    await rm(backup, { recursive: true });
    await symlink(h.directory, backup);
    const linked = run(h.baseEnv, { REAL_CHMOD: realChmod });
    assert.notEqual(linked.status, 0);
    assert.match(linked.stderr, /symbolic link/);
  } finally { await rm(h.directory, { recursive: true, force: true }); }
});
