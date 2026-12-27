<p align="center">
  <img src="apps/web/public/brand/composebastion-lockup.svg" alt="ComposeBastion" width="420">
</p>

<h1 align="center">ComposeBastion</h1>

<p align="center">
  A self-hosted control room for Docker hosts, Compose apps, recovery points,
  guided app deploys, alerts, and day-two operations.
</p>

<p align="center">
  <a href="https://github.com/composebastion-admin/composebastion/releases"><img alt="Release" src="https://img.shields.io/badge/release-v1.2.1-e0a23f"></a>
  <a href="https://github.com/composebastion-admin/composebastion/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/composebastion-admin/composebastion/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/composebastion-admin/composebastion/pkgs/container/composebastion-app"><img alt="Container image" src="https://img.shields.io/badge/ghcr.io-composebastion--app-2496ed"></a>
  <a href="https://discord.gg/g25tEafYDX"><img alt="Discord" src="https://img.shields.io/badge/Discord-Join%20the%20community-5865F2?logo=discord&amp;logoColor=white"></a>
  <a href="LICENSE.md"><img alt="License" src="https://img.shields.io/badge/license-source--available-df7d27"></a>
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D24-3f7f5f">
  <img alt="Docker" src="https://img.shields.io/badge/docker-compose-2496ed">
</p>

ComposeBastion gives you one private web console for operating multiple Docker
servers. Add hosts over SSH or the optional host agent, see what is running,
deploy Git, Compose, or image-based apps, create recovery points, test restores, and keep
operators out of raw shell work for routine actions.

ComposeBastion can be installed either from published container images or from a
full source checkout. The published image path is the simplest option for NAS
devices, Proxmox Docker VMs/LXCs, Portainer stacks, and any native Docker host on
`linux/amd64` or `linux/arm64`.

## Published Release

Latest published stable release: `v1.2.1`.

Current beta candidate: `v1.3.0-beta.1`.

- Package and OpenAPI version: `1.3.0-beta.1`.
- GitHub stable release images: `1.2.1` and `v1.2.1`.
- GitHub beta images: `beta` for both app and agent.
- Published platforms: `linux/amd64` and `linux/arm64` for both app and agent.
- Release gates include CI/OpenAPI, per-workspace coverage, separate
  mocked and live browser suites, the full dependency audit, Compose contracts,
  live-stack acceptance, and exact four-variant image scans.
- `main` publishes the moving `main` alias plus a full-commit
  `sha-<40-character-sha>` index. The `latest` alias moves only after an
  authorized stable `v*` tag passes the release rescans.

## Product Screenshots

![ComposeBastion Home with direct app URLs](docs/assets/screenshots/dashboard-overview.png)

| Services and recovery | Containers and image cleanup |
|-----------------------|------------------------------|
| ![Apps catalog with direct addresses and connection actions](docs/assets/screenshots/services-inventory.png) | ![Container inventory with live usage, web links, and console actions](docs/assets/screenshots/containers-console.png) |
| ![Recovery Center with completed, partial, and failed recovery points](docs/assets/screenshots/recovery-center.png) | ![Image cleanup preview with removable and blocked image candidates](docs/assets/screenshots/images-cleanup.png) |

| Deploy and operations | Security and observability |
|-----------------------|----------------------------|
| ![Recovery-backed Safe Deploy planning](docs/assets/screenshots/safe-deploy.png) | ![Scoped service accounts and API tokens](docs/assets/screenshots/access-control.png) |
| ![Managed Traefik ingress](docs/assets/screenshots/managed-ingress.png) | ![Outbound agents for NAT-friendly hosts](docs/assets/screenshots/outbound-agents.png) |

| Recovery workflows | Admin controls |
|--------------------|----------------|
| ![App migration planning and execution options](docs/assets/screenshots/recovery-move.png) | ![Operations dashboard with readiness, backup health, and failed job guidance](docs/assets/screenshots/admin-operations.png) |
| ![Recovery backup storage targets](docs/assets/screenshots/backup-storage.png) | ![Users, sessions, and host settings](docs/assets/screenshots/users-and-sessions.png) |

## Apps-first daily use

Home puts pinned and recently used apps beside their full addresses, Open, and Connect actions. Apps provides the full searchable catalog. Configure a host's Browser address for LAN/VPN access, and save shared preferred URLs in app Connections. Runtime state and unverified address suggestions are shown separately. Personal layout, pins, and scope are saved per account.

![App connection addresses and shared URL settings](docs/assets/screenshots/app-connections.png)

See the [apps-first guide](docs/apps-first.md) for address priority, permissions, personalization, navigation, and older bookmarks. The [local verification report](docs/apps-first-verification.md) records the implementation checks and baseline findings.

## Install In 5 Minutes

The image installer supports Linux `amd64` and `arm64`. It requires Docker
Engine with Compose v2, access to the Docker daemon, `curl`, OpenSSL, and `sed`.
The optional manual checksum command also uses `sha256sum`. Git and Node.js are
needed only for source development.

### Option A: Pull The Published Image

```bash
curl -fsSL https://github.com/composebastion-admin/composebastion/releases/download/v1.2.1/composebastion-install.sh | sh
```

The checksummed installer creates `~/composebastion`, generates unique secrets,
downloads the immutable v1.2.1 Compose definition, pulls the images, waits for
the readiness endpoint, and prints local and remote browser addresses. A failed
pull or startup can be retried with the same command without replacing secrets.
It defaults to trusted direct HTTP for a simple homelab first install. When
HTTPS is already configured, run:

```bash
curl -fsSL https://github.com/composebastion-admin/composebastion/releases/download/v1.2.1/composebastion-install.sh \
  | COMPOSEBASTION_SECURE_COOKIES=true sh
```

To verify the installer before running it:

```bash
mkdir composebastion-installer && cd composebastion-installer
curl -fsSLO https://github.com/composebastion-admin/composebastion/releases/download/v1.2.1/composebastion-install.sh
curl -fsSLO https://github.com/composebastion-admin/composebastion/releases/download/v1.2.1/SHA256SUMS
grep ' composebastion-install.sh$' SHA256SUMS | sha256sum --check
sh composebastion-install.sh
```

Stop the services without removing containers or data:

```bash
cd ~/composebastion && docker compose --env-file .env -f docker-compose.image.yml stop
```

Remove containers while preserving database and Redis volumes:

```bash
cd ~/composebastion && docker compose --env-file .env -f docker-compose.image.yml down --remove-orphans
```

Do not use `down -v` for ordinary operation or upgrades; it permanently erases
the database and Redis volumes. The destructive factory-reset procedure is
separated in the [installation guide](docs/installation.md).

Open `http://<Docker-host-IP>:8080`, create the first owner account, and choose
`Include demo workspace` if you want a ready-made showcase. The demo seeds
multiple hosts, Compose apps, guided Git deployments, alerts, backups, recovery
points, storage targets, image scans, migration runs, and catalog templates.
You can remove it later like any other demo data.

For production installs with a reverse proxy and persistent backup storage, use
the [installation guide](docs/installation.md).

Use the published image install for NAS devices, Proxmox Docker VMs/LXCs,
Portainer stacks, and home servers. Use the source build only when you are
developing ComposeBastion or intentionally customizing the checkout.
Normal stable users should install the exact versioned release and follow the
upgrade guide for later versions. The moving `latest`, `main`, and `beta`
channels are opt-in testing or convenience channels; normal users should not
check out `dev` and compile the release toolchain on the server.

Published images:

- `ghcr.io/composebastion-admin/composebastion-app`
- `ghcr.io/composebastion-admin/composebastion-agent`

Image tags:

| Tag | Use |
|-----|-----|
| `latest` | Latest verified stable release for simple homelab/NAS updates. |
| `1.2.1` or `v1.2.1` | Exact stable release pin for controlled homelab deployments. |
| `main` | Latest fully scanned build from the protected main branch. |
| `beta` | Latest fully scanned beta candidate for app and agent testing. |
| `sha-*` | Immutable full-commit verification or rollback testing. |

Main and beta builds publish their branch alias and full-commit `sha-*` indexes
from the already scanned platform archives. Stable release tags rescan the
protected main indexes and then promote them to version tags such as `1.2.1`
and `v1.2.1`, the minor tag, and `latest`; they do not rebuild. The archived
[1.2 beta testing notes](docs/beta-release.md) describe the preceding beta.

### Option B: Build From Source

```bash
git clone https://github.com/composebastion-admin/composebastion.git
cd composebastion
cp .env.example .env
```

Set `APP_SECRET` and `POSTGRES_PASSWORD` in `.env`, then start:

```bash
docker compose up -d --build
```

## Update Commands

Disposable evaluation and homelab image installs can update from Admin ->
Operations -> ComposeBastion self-update. Choose the SSH host that runs the
ComposeBastion stack, save the Compose directory and Compose file, then start
the handoff. ComposeBastion writes a short host-side update script, pulls the
selected app and worker images, restarts them, and shows the latest handoff job
so you can confirm the update completed.

The release-qualified in-app path is `1.0.6/1.1.2/1.1.3/1.1.4/1.1.5 -> 1.1.6 -> 1.2`. Update to
the compatibility-only 1.1.6 bridge first; direct pre-1.2-to-1.2 updates are not
qualified. The bridge can retain the pre-1.2 `docker-compose.image.yml`, pull
and prepare the 1.2 candidate, and start only app/worker with dependency
recreation disabled. Manual image updates must download the matching
target-release Compose file so its initializer services and durable transition
receipt volume are available, and must use the target release's
`scripts/upgrade-image.sh` so those files are promoted only after verification.

In-app self-update currently accepts `latest` or a SemVer tag; it does not
consume a durable signed app/agent release-pair manifest. Production updates
must instead resolve one reviewed release revision, pin every participating
app and agent image to that revision's `sha-<40-character-sha>` index, and use
the manual procedure in the [upgrade guide](docs/upgrade-guide.md).

Manual image update fallback:

```bash
cd ~/composebastion
export REVIEWED_REVISION="REPLACE_WITH_REVIEWED_40_CHARACTER_COMMIT"
chmod 755 upgrade-image.target.sh
./upgrade-image.target.sh \
  --version "sha-${REVIEWED_REVISION}" \
  --compose docker-compose.image.yml docker-compose.image.target.yml
```

Source install:

```bash
cd ~/composebastion
git pull --ff-only
npm ci
npm run upgrade:source
```

## Why Operators Use It

| Need | ComposeBastion gives you |
|------|------------------------|
| Multi-host visibility | Containers, images, networks, volumes, Compose stacks, host metrics, and job history across all connected hosts. |
| Safer Docker actions | Typed jobs for start, stop, restart, remove, pull, prune, deploy, backup, restore, and migration workflows. |
| Guided deploys | Paste or upload a Git, Compose, or image source, analyze it on the target host, review detected requirements, deploy it, and reuse it from My Library. |
| Recovery confidence | Recovery points, storage targets, backup health attention, readiness scoring, restore drills, profiles, clone restores, and migration runs. |
| Team operations | Owner/admin/operator/viewer roles, active sessions, audit logs, request IDs, rate limits, and alert history. |
| Practical security | Encrypted secrets, origin checks, credentialed CORS controls, Docker-only agent endpoints, and viewer-safe inspect output. |

## Core Workflows

1. Add a Docker host over SSH or the host agent.
2. Review inventory in Services, Containers, Images, Networks, and Volumes.
3. Analyze and deploy Git, Compose, or image sources, then reuse them from My Library.
4. Create recovery points and run clone-only restore drills.
5. Watch Admin -> Operations and Backup inventory for worker health, backup health attention, and failed jobs.
6. Add alert channels and metric thresholds for the services that matter.

## Product Demo Workspace

For screenshots, sales demos, or first-run evaluation, seed the demo workspace
during owner setup. It creates a full synthetic environment with online SSH and
agent hosts, a recovery target, stateful app stacks, source links, image update
intelligence, vulnerability scan summaries, alert history, backup schedules,
recovery drills, and migration examples. Demo hosts are tagged `demo` and use
simulated Docker actions, so you can click through workflows without needing
three real servers.

| Deploy and My Library | Catalog templates |
|------------------------|-------------------|
| ![Guided source analysis, deployment review, and My Library](docs/assets/screenshots/deploy-library.png) | ![Built-in and custom app catalog templates](docs/assets/screenshots/catalog-templates.png) |

| Hosts and files | Images and updates |
|-----------------|--------------------|
| ![Demo host inventory with SSH and agent connection modes](docs/assets/screenshots/hosts-inventory.png) | ![Image inventory and scanner status](docs/assets/screenshots/images-inventory.png) |
| ![Host file browser for Compose folders](docs/assets/screenshots/host-files.png) | ![Image update intelligence with affected services](docs/assets/screenshots/image-updates.png) |

The full screenshot tour is in the [how-to guide](docs/how-to.md).

## Community

Join the [ComposeBastion Discord community](https://discord.gg/g25tEafYDX) for
project discussion, questions, and updates.

## Guides

- [Installation and production setup](docs/installation.md)
- [Connect Docker hosts](docs/connect-hosts.md)
- [Deploy Compose apps from GitHub](docs/deploy-from-github.md)
- [Recovery, backups, and restore drills](docs/recovery-guide.md)
- [Daily operations runbook](docs/operations-runbook.md)
- [Security hardening checklist](docs/security-hardening.md)
- [Opt-in container hardening](docs/container-hardening.md)
- [API contract notes](docs/api-contracts.md)
- [OpenAPI summary](docs/openapi.md)
- [API and Git automation examples](docs/api-automation.md)

## Production Checklist

- Use a unique `APP_SECRET` and a URL-safe `POSTGRES_PASSWORD`.
- Mount recovery storage outside the container, for example
  `/srv/composebastion/backups`.
- Put ComposeBastion behind HTTPS and keep the production `SECURE_COOKIES=true`
  default; use `false` only for a trusted, direct-HTTP evaluation.
- Set `CORS_ORIGINS` when the UI and API are served from different origins.
- Restrict agent port `8090` to the manager network.
- The manager runs as UID/GID `1000:1000`; pre-create bind-mounted backup
  storage with that ownership. Consider the optional read-only/capability
  hardening overlay after preparing backup and scanner-cache ownership.
- Configure `BACKUP_HOST_PATH_ALLOWED_ROOTS` for production host-path recovery.
- Test at least one recovery point, verify, and clone restore drill before
  relying on a backup target.

## What Ships In V1

- Multi-host Docker inventory and management.
- SSH and optional host-agent connection modes.
- Guided Git, Compose, YAML upload, and image deployment with reusable My Library sources.
- Recovery points, recovery profiles, storage targets, backup health attention,
  restore drills, readiness scoring, and migration workflows.
- Host metrics, host metric alerts, email/webhook notifications, alert silences,
  and alert history.
- RBAC, active session management, audit events, route rate limits, request IDs,
  generated OpenAPI docs, and CI gates.
- Image-only install files and published GHCR images for NAS devices, Proxmox
  Docker guests, Portainer stacks, and native Docker hosts on `linux/amd64` or
  `linux/arm64`.
- Config backup/restore for hosts, tracked repos, registries, alerts, users,
  Compose stacks, recovery schedules, storage targets, and operator settings.
- Runtime image license and notice files are available under `/licenses`.
- V1 release verification guidance is in [docs/v1-readiness.md](docs/v1-readiness.md).

## License

ComposeBastion is source-available, not open source. Free use is allowed for home
labs, home use, private use, personal learning, and private non-commercial
testing.

Business, company, employer, client, customer, MSP, SaaS, hosted, government,
school, nonprofit, production, non-production, testing, staging,
proof-of-concept, evaluation, or organizational use requires prior written
approval or a purchased license.

Public forks, mirrors, republished copies, public derivative projects, package
republishing, and container image republishing require prior written approval or
a purchased license.

See [LICENSE.md](LICENSE.md), [LICENSING_SUMMARY.md](LICENSING_SUMMARY.md), and
[COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md). Third-party dependency notices
are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Commercial
licensing and written permission requests go to `support@composebastion.com`.

## Development

Source development and release checks require Node.js 24 and npm 11.19 or
newer within npm 11. Dependency install scripts are denied by default; the
reviewed, version-pinned exceptions are recorded in `package.json`.

```bash
npm ci
npm run typecheck
npm test
npm run smoke:web
```

If a development checkout has stale or duplicated ignored dependencies, remove
only that checkout's `node_modules` and run `npm ci` again under Node 24. Do not
reuse a dependency tree created by an older Node major version.

Useful checks:

```bash
npm run lint:migrations
npm run openapi:check
npm audit --audit-level=high
```
