# Installation Guide

This guide gets ComposeBastion running locally first, then hardens it for a
server deployment.

## Requirements

- Linux host, VM, NAS app platform, or Proxmox Docker guest for the
  ComposeBastion manager.
- Docker Engine and Docker Compose v2, with the current user able to run
  `docker info` without an interactive password prompt.
- `curl`, OpenSSL, and `sed` for the image installer. The optional manual
  verification procedure also uses `sha256sum`.
- Network access from the manager to each Docker host you plan to manage.
- Git only when building from source.
- Node.js 24 and npm 11.19 or newer within npm 11 when running source or
  release checks outside the provided Docker build.

The published images support `linux/amd64` and `linux/arm64`, which covers most
Proxmox Docker VMs, Synology/QNAP-style NAS devices with native Docker support,
Unraid, TrueNAS SCALE Docker-compatible setups, and standard Linux servers.
Older ARMv7 NAS devices are not a release target unless Docker, Compose v2, and
the base images all support the device.

## Which Install Should I Use?

- Use the image install for NAS devices, Proxmox Docker VMs/LXCs, Portainer
  stacks, home servers, and normal production hosts.
- Use the source build install when developing ComposeBastion or intentionally
  customizing the repository checkout.
- Use the agent image install on remote Docker hosts that should report
  heartbeats, live logs, host stats, and run queued Docker work locally.

## Private image access

The 1.3.0 release files are public. The app and agent images are private.
Ask a Build401 package administrator for read access to the app package on
the manager and the agent package on each agent host. For each host, sign in
as the account that will run Docker Compose and run `docker login ghcr.io`.
Use your GitHub username and a [personal access token (classic)](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry)
with `read:packages` at the password prompt. Keep registry credentials out of
Compose files, installer arguments and `.env`.

Check access with `docker pull ghcr.io/build401/composebastion-app:1.3.0` on
the manager or `docker pull ghcr.io/build401/composebastion-agent:1.3.0`
on agent hosts. If a pull is denied, check the account and package grant
before retrying the installer. For SSH updates, the remote account running
Docker must also have access.

## Current Published Release

The most recent published stable release is `v1.3.0`.

- App image: `ghcr.io/build401/composebastion-app`
- Agent image: `ghcr.io/build401/composebastion-agent`
- Exact release tags: `1.3.0` and `v1.3.0`
- Moving `main`, stable-only `latest`, and full-commit `sha-*` indexes are
  available for explicitly selected update and verification workflows.

Use `main` only when you intentionally test protected-branch candidates.

Runtime app and agent images include ComposeBastion license, notice, trademark,
and third-party notice files under `/licenses`.

## Image Install

Use this path when you want to run ComposeBastion without cloning or building the
full repository.

Install and start ComposeBastion:

```bash
curl -fsSL https://github.com/Build401/composebastion/releases/download/v1.3.0/composebastion-install.sh | sh
```

The installer creates a private `~/composebastion` directory, verifies the
release assets against `SHA256SUMS`, generates unique `APP_SECRET` and URL-safe
`POSTGRES_PASSWORD` values, writes a mode-`0600` environment, uses
`~/composebastion/backups`, pulls the images, and waits up to three minutes for
the readiness endpoint. No Node.js, npm, Git checkout, or manual environment
editing is required.

The installer records its completed stage without storing secrets in the state
file. If a pull, startup, or readiness check fails, fix the reported problem and
run the same command again. Matching partial installs resume without replacing
the database password or app secret. Customized, corrupt, manual, and
different-version installs fail closed and are never overwritten.

It defaults to `SECURE_COOKIES=false` for a trusted direct-HTTP homelab install.
When HTTPS is already configured, enable secure cookies in the same command:

```bash
curl -fsSL https://github.com/Build401/composebastion/releases/download/v1.3.0/composebastion-install.sh \
  | COMPOSEBASTION_SECURE_COOKIES=true sh
```

Optional first-install settings can be placed before `sh` in the pipeline:

| Setting | Default | Purpose |
|---|---|---|
| `COMPOSEBASTION_INSTALL_DIR` | `~/composebastion` | Private installation and backup directory. |
| `COMPOSEBASTION_HTTP_PORT` | `8080` | Manager port published by Docker. |
| `COMPOSEBASTION_HTTP_BIND_ADDRESS` | `0.0.0.0` | Host IPv4 address that receives the published port. |
| `COMPOSEBASTION_SECURE_COOKIES` | `false` | Set `true` when the browser-facing URL already uses HTTPS. |

Normal installations should use the pinned command above. Release engineering
and installer tests may override `COMPOSEBASTION_RELEASE_REF`,
`COMPOSEBASTION_IMAGE_VERSION`, `COMPOSEBASTION_DOWNLOAD_BASE`, or
`COMPOSEBASTION_START_TIMEOUT_SECONDS`; these are advanced test controls, not
an upgrade path. A normal user must follow the [upgrade guide](upgrade-guide.md)
instead of pointing the installer at another release.

For example, bind a reverse-proxied install to loopback on port 9080:

```bash
curl -fsSL https://github.com/Build401/composebastion/releases/download/v1.3.0/composebastion-install.sh \
  | COMPOSEBASTION_HTTP_BIND_ADDRESS=127.0.0.1 \
    COMPOSEBASTION_HTTP_PORT=9080 \
    COMPOSEBASTION_SECURE_COOKIES=true sh
```

For a checksum-verified manual bootstrap:

```bash
mkdir composebastion-installer && cd composebastion-installer
curl -fsSLO https://github.com/Build401/composebastion/releases/download/v1.3.0/composebastion-install.sh
curl -fsSLO https://github.com/Build401/composebastion/releases/download/v1.3.0/SHA256SUMS
grep ' composebastion-install.sh$' SHA256SUMS | sha256sum --check
sh composebastion-install.sh
```

### Start, Stop, Logs, And Removal

Stop services without removing containers or persistent data:

```bash
cd ~/composebastion
docker compose --env-file .env -f docker-compose.image.yml stop
```

Start or recreate the release definition:

```bash
cd ~/composebastion
docker compose --env-file .env -f docker-compose.image.yml up -d
```

Remove application containers while preserving the PostgreSQL, Redis, and
upgrade-state volumes:

```bash
cd ~/composebastion
docker compose --env-file .env -f docker-compose.image.yml down --remove-orphans
```

Inspect startup and service health:

```bash
cd ~/composebastion
docker compose --env-file .env -f docker-compose.image.yml ps
docker compose --env-file .env -f docker-compose.image.yml logs --tail=100 app worker postgres
curl -fsS http://127.0.0.1:8080/api/health/ready
```

### Irreversible Factory Reset

The following command permanently deletes the Compose-managed PostgreSQL,
Redis, and upgrade-state volumes. Export any required configuration and verify
backups before running it. Never use it for an ordinary stop, update, or
rollback:

```bash
cd ~/composebastion
docker compose --env-file .env -f docker-compose.image.yml down -v --remove-orphans
```

The installer-managed `~/composebastion/backups` bind directory is retained by
that command. Remove it separately only when those archives are no longer
needed.

The app and worker images run as numeric UID/GID `1000:1000`. The one-shot
`storage-init` service runs before both services and safely brings an existing
backup tree to that identity. Pre-creating the bind-mounted directory remains
recommended so its host-side location and mode are explicit:

```bash
sudo install -d -m 0750 -o 1000 -g 1000 /srv/composebastion/backups
```

If the directory or historical recovery files are root-owned, `storage-init`
repairs them automatically without deleting or rewriting backup contents. It
fails closed with an actionable log if the mount cannot be prepared, such as a
root-squashed remote filesystem.

The companion `database-init` one-shot preserves real explicit/external URLs.
For only the exact repository-managed legacy URL, it verifies
`POSTGRES_PASSWORD` and rotates the old managed role credential when required
before the app and worker start.

Open `http://<Docker-host-IP>:8080` from another machine, or
`http://localhost:8080` on the Docker host, create the first owner account, then add a
Docker host. The `SECURE_COOKIES=false` setting is only for this trusted
direct-HTTP evaluation path; do not expose it to an untrusted network, and set
it back to `true` when HTTPS is configured. For production change control,
resolve one reviewed release record to its full commit and pin
`COMPOSEBASTION_VERSION` to the corresponding
`sha-<40-character-sha>` index instead of `latest` or a moving version alias.
For a deployment that also runs the agent, pin both images to that same
revision. App and agent moving aliases live in separate GHCR repositories and
cannot change atomically.

Firewall the manager's published TCP port (default `8080`) to trusted browser
clients or to the reverse proxy only. The manager also needs outbound HTTPS for
release, registry, and public source checks, plus SSH TCP `22` or the chosen
agent TCP port toward each managed host. An agent port must accept traffic only
from the manager; do not expose it to the public Internet.

## Source Build Install

Clone the repository:

```bash
git clone https://github.com/Build401/composebastion.git
cd composebastion
cp .env.example .env
```

Generate secrets:

```bash
openssl rand -base64 48 # APP_SECRET
openssl rand -hex 32    # POSTGRES_PASSWORD, URL-safe for DATABASE_URL
```

Edit `.env`:

```bash
APP_SECRET=<first generated value>
POSTGRES_PASSWORD=<second generated value>
DATABASE_URL=
```

The literal placeholder copied from `.env.example` is intentionally rejected
in production; replace it with the generated `APP_SECRET` before starting.
Leave `DATABASE_URL` blank for a new Compose-managed database.

Start the stack:

```bash
docker compose up -d --build
```

Open `http://localhost:8080`, create the first owner account, then add a Docker
host. For evaluation or a guided product tour, enable `Include demo workspace`
during owner setup. It seeds demo-tagged hosts, apps, alerts, backups, recovery
points, image intelligence, migration history, and catalog templates that use
simulated Docker actions.

Useful commands:

```bash
docker compose ps
docker compose logs -f app worker
docker compose down
```

## NAS And Proxmox Notes

- Use `docker-compose.image.yml` for NAS devices, Portainer stacks, and Proxmox
  guests where building from source is slow or storage-constrained.
- Store `COMPOSEBASTION_BACKUP_DIR` on persistent NAS or VM storage, not inside a
  temporary container filesystem.
- On Proxmox, prefer a small Docker VM. LXC can work only when Docker is already
  functioning correctly in that container with nesting and storage configured.
- If using a reverse proxy, keep `COMPOSEBASTION_HTTP_PORT` bound only to the
  trusted LAN or proxy network and keep the production `SECURE_COOKIES=true`
  default.
- Managed hosts still need native Docker support. SSH mode requires `docker`,
  `docker compose`, and Docker socket access for the configured SSH user.

## Production Install

Create a persistent backup directory on the manager host:

```bash
sudo install -d -m 0750 -o 1000 -g 1000 /srv/composebastion/backups
```

Set production environment values in `.env`:

```bash
APP_SECRET=<unique random value>
POSTGRES_PASSWORD=<URL-safe database password from: openssl rand -hex 32>
COMPOSEBASTION_BACKUP_DIR=/srv/composebastion/backups
COMPOSEBASTION_HTTP_BIND_ADDRESS=127.0.0.1
SECURE_COOKIES=true
CORS_ORIGINS=https://composebastion.example.com
BACKUP_HOST_PATH_ALLOWED_ROOTS=/srv,/home/docker
```

Validate the production Compose configuration:

```bash
docker compose -f docker-compose.image.yml config
```

Start production mode from published images:

```bash
docker compose -f docker-compose.image.yml pull
docker compose -f docker-compose.image.yml up -d
```

The manager image is non-root by default. To add a read-only root filesystem,
dropped capabilities, and the other optional controls, follow the
[container hardening guide](container-hardening.md). Prepare bind-mount
ownership before changing the overlay's `COMPOSEBASTION_UID` or
`COMPOSEBASTION_GID`.

If you are building from source instead, validate and start with:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.example.yml config
docker compose -f docker-compose.yml -f docker-compose.prod.example.yml up -d --build
```

Watch startup:

```bash
docker compose -f docker-compose.image.yml logs -f app worker
```

## Reverse Proxy Notes

The published-image Compose file binds port `8080` to
`COMPOSEBASTION_HTTP_BIND_ADDRESS` (`0.0.0.0` by default for quick-start
compatibility). Set it to `127.0.0.1` for a reverse proxy on the manager host,
or to a trusted LAN address when the proxy is external. The source production
override resets the host port entirely, so a Compose-network proxy can be the
only entry point.

Your proxy should:

- Terminate HTTPS.
- Forward HTTP traffic to the `app` service on port `8080`.
- Preserve websocket upgrades for the host terminal route.
- Preserve standard forwarding headers.

Production Compose renders use `SECURE_COOKIES=true` by default. Set it to
`false` explicitly only for a trusted direct-HTTP evaluation; secure cookies
require the browser-facing URL to use HTTPS.

## First Live Test

1. Add one disposable Docker host.
2. Create a small test container with a named volume.
3. Create a recovery point.
4. Run a restore drill.
5. Restore the point as a clone.
6. Add an SMB or S3 backup target.
7. Repeat the verify and clone restore flow using that target.

## Updating Image Installs

Image installs can be updated in-app from Admin -> Operations ->
ComposeBastion self-update. Configure the manager host as the SSH-mode host
that runs ComposeBastion, set the Compose directory and file, choose `latest`
or a pinned release tag, then start the update handoff. The app writes
`.composebastion-self-update.sh` and `.composebastion-self-update.log` in the
Compose directory, starts the script detached from the worker, pulls the app and
worker images, and restarts those services. The browser may disconnect briefly
while the new app container starts.

Before upgrading, review the [new GHCR paths and bridge requirements](upgrade-guide.md).
Pre-1.2 installations still require the 1.1.6 bridge, which is unavailable on
GHCR. Stop if you cannot verify a preserved copy. Manual updates require the
matching target-release Compose file and `scripts/upgrade-image.sh`.

Following `latest` is a homelab convenience, not the production-qualified
paired update path. Until self-update consumes a durable signed app/agent
release-pair manifest, production updates must resolve one reviewed release
revision and pin every participating image to its `sha-<40-character-sha>`
index before pulling.

Use the manual commands below when the manager host is not managed over SSH,
when running a source checkout, or when you want to inspect each step yourself.

For an existing image install, save the reviewed target files under distinct
names and run the target release's wrapper:

```bash
cd ~/composebastion
chmod 755 upgrade-image.target.sh
./upgrade-image.target.sh --version 1.3.0 \
  --compose docker-compose.image.yml docker-compose.image.target.yml
```

Repeat `--compose CURRENT TARGET` for each overlay. The wrapper promotes the
target definitions only after candidate verification and performs
credential-first immutable rollback on failure. Keep its recovery directory if
the outcome says rollback is incomplete.

For a fresh install, or an update known not to involve a legacy transition, the
ordinary Compose startup remains:

```bash
cd ~/composebastion
docker compose -f docker-compose.image.yml pull
docker compose -f docker-compose.image.yml up -d
```

## Updating Source Installs

```bash
cd ~/composebastion
git pull --ff-only
npm ci
npm run upgrade:source
```

The wrapper preserves the running app/worker image IDs, runs the same 1.2
compatibility preparation as image updates, verifies the built candidate, and
uses an immutable `--no-deps` rollback overlay on failure. It leaves the Git
checkout unchanged and reports the exact source-revision rollback command.

Before updating a production deployment, export a config backup from
Admin -> Settings and confirm recent recovery points are usable.

## Release Verification

Before tagging or upgrading a production deployment, run:

```bash
RELEASE_APP_SECRET="$(openssl rand -hex 32)"
RELEASE_AGENT_TOKEN="$(openssl rand -hex 32)"
RELEASE_POSTGRES_PASSWORD="$(openssl rand -hex 32)"
npm run typecheck
npm run lint:migrations
npm run openapi:check --workspace @composebastion/api
npm test
npm run smoke:web
npm audit --audit-level=high
POSTGRES_PASSWORD="${RELEASE_POSTGRES_PASSWORD}" \
  APP_SECRET="${RELEASE_APP_SECRET}" \
  docker compose config
POSTGRES_PASSWORD="${RELEASE_POSTGRES_PASSWORD}" \
  APP_SECRET="${RELEASE_APP_SECRET}" \
  docker compose -f docker-compose.image.yml config
POSTGRES_PASSWORD="${RELEASE_POSTGRES_PASSWORD}" \
  APP_SECRET="${RELEASE_APP_SECRET}" \
  docker compose -f docker-compose.yml -f docker-compose.prod.example.yml config
AGENT_TOKEN="${RELEASE_AGENT_TOKEN}" \
  COMPOSEBASTION_AGENT_BIND_ADDRESS=127.0.0.1 \
  docker compose -f agent-compose.image.example.yml config
```

These validation credentials exist only in the current shell. Generate a new
set for every run, and never print, persist, or commit them.
