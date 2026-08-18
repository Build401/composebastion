import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installer = path.join(repositoryRoot, "install.sh");

async function executable(file, contents) {
  await writeFile(file, contents, { mode: 0o700 });
  await chmod(file, 0o700);
}

test("image installer creates secrets and starts the published Compose stack", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "composebastion-installer-"));
  try {
    const bin = path.join(directory, "bin");
    const fixtures = path.join(directory, "fixtures");
    const installation = path.join(directory, "install");
    const dockerLog = path.join(directory, "docker.log");
    await Promise.all([mkdir(bin), mkdir(fixtures), writeFile(dockerLog, "")]);
    await Promise.all([
      writeFile(path.join(fixtures, "docker-compose.image.yml"), "services:\n  app:\n    image: example\n"),
      writeFile(path.join(fixtures, ".env.example"), [
        "APP_SECRET=placeholder",
        "POSTGRES_PASSWORD=placeholder",
        "DATABASE_URL=placeholder",
        "COMPOSEBASTION_VERSION=latest",
        "COMPOSEBASTION_BACKUP_DIR=/srv/composebastion/backups",
        "SECURE_COOKIES=true",
        ""
      ].join("\n"))
    ]);
    await executable(path.join(bin, "curl"), `#!/bin/sh
set -eu
output=
url=
while [ "$#" -gt 0 ]; do
  case "$1" in
    --output) output=$2; shift 2 ;;
    --*) shift ;;
    *) url=$1; shift ;;
  esac
done
cp "$MOCK_FIXTURES/$(basename "$url")" "$output"
`);
    await executable(path.join(bin, "openssl"), `#!/bin/sh
case "$*" in
  "rand -hex 48") printf '%096d\n' 0 ;;
  "rand -hex 32") printf '%064d\n' 0 ;;
  *) exit 1 ;;
esac
`);
    await executable(path.join(bin, "docker"), `#!/bin/sh
printf '%s\n' "$*" >> "$MOCK_DOCKER_LOG"
if [ "$*" = "compose version" ]; then printf '%s\n' 'Docker Compose version v2'; fi
`);

    const result = spawnSync("sh", [installer], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        COMPOSEBASTION_INSTALL_DIR: installation,
        COMPOSEBASTION_DOWNLOAD_BASE: "https://example.invalid/release",
        COMPOSEBASTION_IMAGE_VERSION: "1.2.0-test",
        MOCK_FIXTURES: fixtures,
        MOCK_DOCKER_LOG: dockerLog
      }
    });
    assert.equal(result.status, 0, result.stderr);
    const environment = await readFile(path.join(installation, ".env"), "utf8");
    assert.match(environment, /^APP_SECRET=0{96}$/m);
    assert.match(environment, /^POSTGRES_PASSWORD=0{64}$/m);
    assert.match(environment, /^DATABASE_URL=$/m);
    assert.match(environment, /^COMPOSEBASTION_VERSION=1\.2\.0-test$/m);
    assert.match(environment, /^SECURE_COOKIES=false$/m);
    const dockerCommands = await readFile(dockerLog, "utf8");
    assert.match(dockerCommands, /compose --env-file \.env -f docker-compose\.image\.yml pull/);
    assert.match(dockerCommands, /compose --env-file \.env -f docker-compose\.image\.yml up -d/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("image installer refuses to overwrite an existing environment", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "composebastion-installer-existing-"));
  try {
    const bin = path.join(directory, "bin");
    const installation = path.join(directory, "install");
    await Promise.all([mkdir(bin), mkdir(installation)]);
    await writeFile(path.join(installation, ".env"), "APP_SECRET=keep-me\n");
    await executable(path.join(bin, "curl"), "#!/bin/sh\nexit 99\n");
    await executable(path.join(bin, "openssl"), "#!/bin/sh\nexit 99\n");
    await executable(path.join(bin, "docker"), "#!/bin/sh\nexit 0\n");
    const result = spawnSync("sh", [installer], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        COMPOSEBASTION_INSTALL_DIR: installation,
        COMPOSEBASTION_DOWNLOAD_BASE: "https://example.invalid/release"
      }
    });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(await readFile(path.join(installation, ".env"), "utf8"), "APP_SECRET=keep-me\n");
    assert.match(result.stderr, /already configured/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
