# ComposeBastion Accelerated 1.2.1 → 1.3.0 Implementation Plan

## Product direction

Build ComposeBastion into a recovery-first Docker Compose control plane for small teams managing roughly 5–100 hosts.

The flagship workflow is:

> Git change → immutable plan → recovery point → deploy → health gate → automatic configuration rollback or promotion.

The existing `codex/simple-image-install` work becomes the 1.2.1 release candidate before 1.3 feature work is integrated. Publication and release tagging remain explicit approval steps.

## Delivery targets

| Window | Required result |
|---|---|
| Stage 0 | 1.2.1 release candidate qualified; container CVEs and update-channel behavior fixed |
| Stage 1 | Platform contracts, capabilities, event outbox, retention, and migration reservations merged |
| Stages 2–4 | Safe Deploy, API tokens, Git webhooks, fleet aggregation, and worker scaling merged into `beta` |
| Stages 5–8 | Outbound agent, OIDC/scoped access, notifications, metrics, and managed Traefik ingress merged |
| Stage 9 | `v1.3.0-beta.1` qualified and ready for publication approval |

“Done” means merged, migrated, documented in OpenAPI, covered by automated tests, and usable through the UI—not merely generated code on a feature branch.

## Implementation status

| Stage | Status | Evidence |
|---|---|---|
| 0 | Complete locally; publication withheld | Release-candidate commit `5e9bc74`; release/tag publication still requires approval. |
| 1 | Complete | Platform contract commit `6086712`. |
| 2–4 | Complete on local `beta` | Safe Deploy, automation, token, and fleet checkpoint `01637c8`. |
| 5 | Complete on local `beta` | Outbound-agent checkpoint `9bc1ec5`: durable WSS relay, enrollment/rotation/revocation, agent journal, UI, Compose asset, OpenAPI, and PostgreSQL vertical proof. |
| 6 | Complete on local `beta` | Identity checkpoint `d3174dc`: central grant evaluator, SQL-level host/tag filtering, encrypted generic OIDC with authorization code + PKCE/state/nonce validation, JIT mapping, break-glass local login, admin UI, OpenAPI, and real PostgreSQL/OIDC discovery proofs. |
| 7 | Complete on local `beta` | Notification checkpoint `4e25b45`: durable product-event subscriptions and worker-claimed deliveries; signed webhooks, email, Slack, Discord, and Teams payloads; fixed retries and manual retry; redacted UI history; authenticated Prometheus metrics; real PostgreSQL outbox proof. |
| 8 | Complete on local `beta` | Ingress checkpoint `9eb0217`: managed or registered Traefik v3 gateways; HTTP-01 certificates; exact-path-filtered read-only Docker discovery; structurally owned Compose labels; blocking host/network/service/port/route/label validation; DNS warnings; fenced deployment jobs; Safe Deploy probe linkage; UI, OpenAPI, Compose-parser proof, and real PostgreSQL vertical proof. |
| 9 | In progress on local `beta` | Browser monolith split into feature suites; integrated control-plane smoke, beta metadata, screenshots, and a live 12-hour fault-soak runner are prepared. Exact checkouts pass typecheck, lint, OpenAPI/version/docs checks, audit, unit/coverage suites, 218 browser cases, 1,304 real PostgreSQL/Redis tests, High/Critical scans of all four exact app/agent OCI archives, and the complete fresh-install/source-install/hardening/upgrade/rollback acceptance manifest. The live demonstration/soak and removal of the legacy GitHub deploy executor remain release gates. |

## Execution model

- Finish and qualify 1.2.1 before branching 1.3 work from the resulting `main`.
- Use `beta` as the 1.3 integration target and `codex/v13-*` feature branches.
- Reserve migrations:
  - `039_deployment_runs.sql`
  - `040_principals_access_tokens.sql`
  - `041_git_automation.sql`
  - `042_outbound_agents.sql`
  - `043_fleet_snapshots.sql`
  - `044_notification_outbox.sql`
  - `045_ingress_routes.sql`
- Keep new schemas in subsystem modules and integrate shared export barrels centrally.
- Every feature slice includes backend, UI, audit events, migrations, OpenAPI, tests, error states, and upgrade compatibility.
- All remote mutations continue through fenced worker jobs. API handlers never directly mutate Docker hosts.
- Migrations are additive and compatible with a 1.2.1 database.

## Stage 0 — Release Trust and 1.2.1

- Resolve every High/Critical finding in app and agent images, including fixed versions of `golang.org/x/mod` and `github.com/moby/go-archive`.
- Make update channels enforce their names:
  - `digest` responds only to a changed digest behind the current reference.
  - `patch` permits only a higher patch in the current major/minor line.
  - `minor` permits a higher minor or patch in the current major line.
  - Non-semver references use digest behavior.
  - Version selection is expressed through a managed image lock without rewriting source Compose.
- Complete and qualify the installer, release assets, screenshots, and documentation already in the branch.
- Prepare, but do not publish, the v1.2.1 tag and images.
- Update the separate public website before announcing the release.

Exit gate: all CI jobs green, four runtime image scans clean at High/Critical severity, install and upgrade rollback tests pass, and the candidate works against a restored production-like database.

## Stage 1 — Platform Contracts

- Add `GET /api/v1/capabilities` for Safe Deploy, automation, outbound agent, fleet, OIDC, notifications, and managed ingress.
- Keep beta capabilities enabled and record usage locally only; no usage data leaves the installation.
- Establish a durable product-event outbox.
- Add configurable retention defaults: metrics 30 days, completed jobs/webhook deliveries 30 days, fleet history 7 days, deployment runs 180 days, and audit events 365 days.
- Never delete active, failed-unreconciled, or rollback evidence.
- Validate reserved migrations from a real 1.2.1 database snapshot.

## Stage 2 — Recovery-Backed Safe Deploy

- Add durable deployment runs with states `planned`, `awaiting_approval`, `preparing`, `deploying`, `verifying`, `succeeded`, `rolling_back`, `rolled_back`, `failed`, `rollback_failed`, and `cancelled`.
- Bind every run to its exact Git revision or source digest, Compose/environment digests, resolved image digests, previous stack version, trigger identity, idempotency key, recovery point, and health/rollback evidence.
- Use a ComposeBastion-owned image-lock override; never rewrite user Compose merely to pin images.
- Require a ready recovery profile and successful recovery point before automated stateful deployment. Record stateless capture as unnecessary.
- Default sources to manual approval; enable automatic deployment explicitly per source.
- Default the health gate to five minutes, 30 seconds of stable running for services without health checks, and three consecutive 200–399 HTTP probe responses at five-second intervals when a probe is configured.
- On failure, automatically restore the previous Compose, environment, and image-lock state. Preserve application data and link the recovery point for explicit restore.
- Permit one active run per stack. Cancellation after mutation begins follows the rollback path.
- Provide a UI timeline for plan, diff, capture, deployment, health evidence, and rollback.

## Stage 3 — Public API and Git Automation

- Add service accounts and one-time-visible API tokens in the format `cbt_<token-id>.<random-secret>`; store only SHA-256 hashes.
- Default token expiry to 90 days with a maximum of 365 days.
- Tokens inherit their service account grants and cannot authenticate browser sessions or manage sessions.
- Accept bearer authentication on documented API operations and require `Idempotency-Key` for job-enqueueing bearer mutations.
- Generalize deployment sources behind GitHub, GitLab, and Gitea adapters.
- Validate provider-specific signed push webhooks and deduplicate by delivery ID, source, and commit.
- Trigger only for the configured repository/ref and provide a five-minute polling fallback.
- Keep existing GitHub routes as compatibility wrappers over the new services.
- Publish complete OpenAPI definitions and copyable examples.

## Stage 4 — Fleet and Worker Scaling

- Persist host-inventory snapshots refreshed by workers.
- Add `GET /api/v1/fleet/summary` with tag/status filters and connectivity, compatibility, resources, container/stack health, image updates, recovery readiness, alerts, and deployment state.
- Replace dashboard request fan-out with the single fleet endpoint and show snapshot age/staleness.
- Add configurable worker concurrency: default four, maximum sixteen, while preserving mutation admission locks and globally exclusive self-update handoff.
- Use bounded fleet refresh concurrency and host timeouts.
- Qualify the fleet endpoint and dashboard with 100 synthetic hosts without request growth proportional to host count.

## Stage 5 — Outbound Agent Mode

- Keep SSH and inbound agent behavior compatible.
- Add hashed, host-bound, 15-minute, single-use enrollment tokens.
- Persist the enrolled agent credential in its Docker volume and connect outbound over WSS; permit HTTP only in development.
- Use versioned `hello`, `heartbeat`, `command`, `chunk`, `result`, `cancel`, and `resume` envelopes carrying command identity, remote-operation identity, deadline, type, and payload digest.
- Journal running and terminal evidence so reconnects and duplicates reconcile safely.
- Support existing command, file, stats, logs, cancellation, and streaming behavior.
- Queue bounded offline work, support credential rotation with ten-minute overlap, and surface connected/reconnecting/offline/incompatible/revoked states.

## Stage 6 — OIDC and Scoped Access

- Centralize authorization while retaining owner/admin/operator/viewer hierarchy.
- Add global, host, and dynamic host-tag grants. Existing users receive matching global grants.
- Keep each principal’s role as its maximum ceiling; grants cannot elevate it. Owners are global and service accounts cannot be owners.
- Add one generic OIDC provider using discovery, authorization code, PKCE, state, nonce, issuer, and audience validation.
- Encrypt the client secret and configure group claim plus group-to-role/scope mappings in the admin UI.
- Allow JIT provisioning only when at least one mapping grants access.
- Preserve local owner break-glass access and enforce scopes inside services/database queries.
- Audit identity configuration, mappings, logins, denials, grants, and token use.

## Stage 7 — Notifications and Operational Integrations

- Emit durable deployment, recovery, host, agent, update, and security events.
- Add subscriptions filtered by event type, severity, host, or tag.
- Support email, HMAC-signed generic webhooks, Slack, Discord, and Microsoft Teams Workflow webhooks.
- Retry after one, five, fifteen, and sixty minutes, then retain a manually retryable failed delivery.
- Preserve existing alert channels/history and add redacted provider-specific delivery logs and test actions.
- Add an authenticated Prometheus endpoint for manager, API, worker, deployment, recovery, fleet, notification, and connected-agent metrics.

## Stage 8 — Managed Traefik Ingress

- Register an existing Traefik gateway or install a ComposeBastion-managed Traefik v3 stack.
- Put a restricted Docker socket proxy between managed Traefik and Docker.
- Store routes with host, stack, service, domain, path, target port, TLS state, resolver, and probe URL.
- Use Let’s Encrypt HTTP-01 for the beta.
- Validate ports, networks, route uniqueness, target service/port, DNS, and label ownership before deployment.
- Treat DNS mismatch as a warning; treat port, service, network, and label collisions as blockers.
- Manage labels structurally with YAML parsing and never overwrite labels not owned by ComposeBastion.
- Connect generated HTTPS routes to Safe Deploy health probes.

## Stage 9 — Integration and Beta Qualification

- Integrate navigation and terminology for Deployments, Fleet, Access, Agents, Notifications, and Ingress.
- Remove duplicate GitHub-only execution paths after compatibility wrappers are proven.
- Split the oversized browser suite into feature-specific suites and raise coverage for state machines, authorization, errors, and workflows.
- Qualify the full scenario: outbound enrollment, scoped OIDC login, Git webhook, immutable plan, recovery capture, digest-pinned deployment, failed gate, configuration rollback, notification, preserved data recovery, and audit trail.
- Run a 12-hour automated soak covering worker restarts, agent disconnects, duplicate webhooks, expired tokens, unhealthy containers, and notification failures.
- Prepare `v1.3.0-beta.1`; publication remains an explicit approval step.

The legacy `/api/github/repos/:id/deploy` compatibility route still queues the
pre-1.3 GitHub-specific deployment jobs. It remains functional, but it has not
yet earned the stronger claim that every compatibility route delegates to Safe
Deploy. Beta qualification stays incomplete until that route is converted and
its upgrade/rollback behavior is proven, or the route is explicitly removed by
an approved breaking-change decision.

## Canonical interfaces

New endpoint groups:

- `/api/v1/capabilities`
- `/api/v1/deployment-runs`
- `/api/v1/deployment-sources`
- `/api/v1/service-accounts`
- `/api/v1/api-tokens`
- `/api/v1/webhooks/deployments/:sourceId`
- `/api/v1/fleet/summary`
- `/api/v1/agent-enrollments`
- `/api/v1/agents`
- `/api/v1/access-grants`
- `/api/v1/identity/oidc`
- `/api/v1/notification-channels`
- `/api/v1/notification-subscriptions`
- `/api/v1/ingress/gateways`
- `/api/v1/ingress/routes`
- `/api/v1/metrics`

Primary public types: `Capability`, `AuthPrincipal`, `AccessGrant`, `ServiceAccount`, `ApiTokenSummary`, `DeploymentRun`, `DeploymentPolicy`, `DeploymentHealthGate`, `DeploymentSource`, `GitTrigger`, `FleetSummary`, `AgentEnrollment`, `OutboundAgentStatus`, `AgentProtocolEnvelope`, `ProductEvent`, `NotificationSubscription`, `IngressGateway`, and `IngressRoute`.

Browser sessions and existing route families remain available. Compatibility
routes must delegate to shared services before Stage 9 can be marked complete;
the legacy GitHub deploy route is the outstanding exception described above.

## Common test and merge gates

Every slice passes targeted tests, typecheck, migration lint/upgrade tests, OpenAPI checks, audit assertions, authorization coverage, secret/log redaction, worker-loss/idempotency tests, and relevant browser/accessibility coverage.

Every integration wave passes the full test and typecheck suites, coverage gates, PostgreSQL/Redis integration, browser qualification, npm audit, exact image builds/scans, and clean install/upgrade/rollback tests.

No slice merges with skipped tests, unresolved reconciliation states, security TODOs, or placeholder implementations.

## Deliberately deferred

The 1.3 beta does not include entitlement enforcement, LDAP, SAML, local MFA, mandatory mTLS, non-Traefik ingress, DNS provider automation, Kubernetes, buildpacks, PR preview environments, cloud provisioning, a large catalog expansion, MSP tenancy, manager HA, an AI assistant, or billing. Deeper secrets and signing-policy enforcement follow after the operator core is stable.
