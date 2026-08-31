# ComposeBastion 1.3 Beta Candidate

Beta version: `v1.3.0-beta.1`.

This candidate is prepared for qualification. It has not been published, no
Git tag has been created, and no `beta`, `latest`, or stable image alias should
move without explicit release approval.

The stable fallback remains `v1.2.1`. A future approved beta publication will
produce immutable app and agent images for `linux/amd64` and `linux/arm64` and
may then move only the prerelease `beta` aliases.

## What this beta proves

The primary workflow is:

> signed Git change → immutable plan → recovery point → digest-pinned deploy →
> health gate → configuration/image rollback or promotion

The candidate includes:

- Safe Deploy timelines with exact source and configuration digests, image-lock
  overrides, recovery evidence, health evidence, and controlled rollback.
- Service accounts, scoped API tokens, signed GitHub/GitLab/Gitea webhooks, and
  a five-minute polling fallback.
- Persisted fleet summaries for 5–100 hosts and bounded worker concurrency.
- Outbound WSS agents for Docker hosts behind NAT, with one-time enrollment,
  durable command evidence, reconnect reconciliation, rotation, and revocation.
- Generic OIDC, local break-glass ownership, and global/host/tag grants.
- Durable email, webhook, Slack, Discord, and Teams Workflow notifications,
  redacted delivery history, retries, and Prometheus metrics.
- Managed or registered Traefik v3 ingress with HTTP-01 certificates,
  structurally owned labels, and filtered Docker discovery.

## Exact-checkout qualification

Run release gates only from the committed candidate in a clean checkout:

```bash
npm ci --engine-strict --strict-allow-scripts \
  --dangerously-allow-all-scripts=false --ignore-scripts=false
npm run typecheck
npm run lint:migrations
npm run openapi:check
npm run test:acceptance-policy
npm test
npm run coverage
npm audit --audit-level=high
npm run smoke:web:qualification
```

The existing acceptance runner remains responsible for clean install, source
install, hardened overlays, upgrades, retained-volume rollback, real browser
evidence, and exact Git/image identities:

```bash
npm run acceptance:local
npm run acceptance:assert-report
```

The exact committed candidate at `05fa367` has also produced four local OCI
archives. App and agent images for `linux/amd64` and `linux/arm64` passed Trivy
`0.74.0` with zero High and zero Critical findings, including the embedded Go
tooling attribution checks. The archives were not loaded, tagged, pushed, or
published. Published multi-platform indexes still require verification after an
approved release publication.

This branch is not yet release-qualified. In addition to the commands above,
the live demonstration, twelve-hour soak, and conversion of the legacy GitHub
deploy executor to the shared Safe Deploy service are still required evidence.

Current exact-checkout evidence covers workspace typecheck, migration lint,
OpenAPI/version/documentation drift checks, acceptance-policy tests, zero npm
audit findings, the full unit and coverage commands, 218 Playwright cases across
desktop/mobile Chromium, Firefox, and WebKit, and 1,304 passing real
PostgreSQL/Redis API tests, plus clean High/Critical scans of all four exact OCI
archives. A clean exact checkout at `68b82ed` also passes the complete automated
acceptance manifest: fresh image and source installations, hardened overlays,
live browser/API/database/Redis/worker/recovery proof, public 1.1.2 and 1.0.6
upgrade bridges, forced rollback, retained-volume re-upgrade, and zero-residue
cleanup. The database run also caught and fixed authorization ordering for
restoration of a scoped soft-deleted host before this checkpoint.

## Integrated demonstration

Use an isolated qualification installation and retain the run IDs, job IDs,
audit events, recovery point, and redacted notification history.

1. Enroll an outbound host that has no inbound port exposed.
2. Sign in through OIDC as an operator scoped to the host's tag.
3. Push an exact commit to the configured Git ref and validate its signed
   webhook delivery.
4. Open Deployments and inspect the immutable source, Compose, environment,
   and image-lock evidence.
5. Approve recovery capture and deployment.
6. Deliberately fail the configured HTTP health endpoint.
7. Confirm configuration and image rollback, while volume data remains
   untouched and the recovery point remains available for explicit restore.
8. Confirm the notification delivery and complete audit timeline.

Do not include passwords, session cookies, API tokens, OIDC client secrets,
webhook secrets, environment contents, or recovery credentials in evidence.

## Twelve-hour fault soak

Copy [the example configuration](examples/v13-soak-config.json) into the
ignored `test-results/qualification` directory and export the three named
secret variables. The configured Docker project must be an isolated test
topology; the runner intentionally restarts/stops its named services.

```bash
mkdir -p test-results/qualification
cp docs/examples/v13-soak-config.json \
  test-results/qualification/v13-soak-config.json
export COMPOSEBASTION_SOAK_PASSWORD='...'
export COMPOSEBASTION_SOAK_EXPIRED_TOKEN='...'
export COMPOSEBASTION_SOAK_WEBHOOK_SECRET='...'
npm run qualification:v13:soak -- \
  --config test-results/qualification/v13-soak-config.json \
  --duration-hours 12 \
  --interval-seconds 60
```

Use `--once` for a preflight. A qualifying run must execute every scenario:
manager/worker readiness, worker restart, outbound-agent disconnect/reconnect,
duplicate signed webhook reconciliation, expired-token rejection, unhealthy
workload detection/recovery, and retained notification failure evidence. The
report is written with mode `0600` and known secrets are redacted.

## Upgrade and rollback boundary

Migrations `039` through `045` are additive and retain compatibility with the
1.2.1 schema. Export a configuration backup before testing and keep all
PostgreSQL, Redis, configuration, backup, and application volumes.

To return the manager and agents to the stable release, restore the saved
1.2.1 Compose definition, set both exact image versions to `1.2.1`, and recreate
only the application services. Never run `docker compose down -v`. Stable 1.2.1
ignores the additive 1.3 tables, but it cannot operate 1.3-only automation,
identity, agent, notification, or ingress records.

## Beta limitations

- Automatic rollback restores configuration and image state, not volume data.
- The legacy `/api/github/repos/:id/deploy` route remains functional but still
  queues the pre-1.3 GitHub-specific executor. Do not claim universal Safe
  Deploy routing until its compatibility conversion and rollback tests pass.
- Outbound agent transport uses WSS and application credentials; mandatory
  mTLS is deferred.
- OIDC is the only new identity provider in this beta.
- Managed ingress supports Traefik and HTTP-01 only.
- HA managers, Kubernetes, MSP tenancy, billing, cloud provisioning, and DNS
  provider automation are outside this beta.
