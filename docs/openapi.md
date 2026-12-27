# ComposeBastion OpenAPI

Generated from `apps/api/src/openapi/document.ts`.

Stable JSON endpoints are documented under `/api/v1/*`. Existing `/api/*` endpoints remain compatibility aliases in V1.

| Method | Path | Auth | Summary |
|--------|------|------|---------|
| GET | `/api/v1/health` | public | Basic API health check |
| GET | `/api/v1/health/ready` | public | Composite readiness check |
| GET | `/api/v1/health/redis` | public | Redis diagnostic health check |
| GET | `/api/v1/capabilities` | viewer or bearer | List locally enabled platform capabilities and local usage counts |
| GET | `/api/v1/auth/setup-state` | public | Read setup state |
| POST | `/api/v1/auth/setup` | public | Create the first owner account |
| POST | `/api/v1/auth/login` | public | Create a session cookie |
| POST | `/api/v1/auth/logout` | session | Destroy the current session |
| GET | `/api/v1/auth/me` | session | Read the current signed-in user |
| GET | `/api/v1/auth/sessions` | session | List active sessions for current user |
| DELETE | `/api/v1/auth/sessions/{id}` | session | Revoke one active session |
| GET | `/api/v1/auth/oidc/status` | public | Read public OIDC sign-in availability |
| GET | `/api/v1/auth/oidc/start` | public | Begin OIDC authorization-code login with PKCE |
| GET | `/api/v1/auth/oidc/callback` | public | Complete OIDC login and create a browser session |
| GET | `/api/v1/hosts` | viewer | List Docker hosts |
| POST | `/api/v1/hosts` | operator | Create a Docker host |
| GET | `/api/v1/hosts/{id}/resources` | viewer | List host resource inventory |
| GET | `/api/v1/hosts/{id}/image-cleanup` | operator | Preview removable and blocked Docker images |
| POST | `/api/v1/hosts/{id}/actions` | operator | Enqueue a supported direct Docker action; orchestrated operations use dedicated endpoints |
| GET | `/api/v1/hosts/{hostId}/metrics` | viewer | Read one host metrics snapshot |
| GET | `/api/v1/hosts/metrics` | viewer | Read fleet metrics snapshot |
| GET | `/api/v1/hosts/{hostId}/metrics-stream` | viewer | SSE host metrics stream |
| GET | `/api/v1/hosts/{hostId}/containers/{containerId}/logs` | viewer | Read container logs |
| GET | `/api/v1/hosts/{hostId}/containers/{containerId}/logs-stream` | viewer | SSE container log stream |
| GET | `/api/v1/hosts/{hostId}/containers/{containerId}/inspect` | viewer | Read redacted/full container inspect details by role |
| POST | `/api/v1/hosts/{hostId}/containers/{containerId}/exec` | operator | Run audited container exec |
| GET | `/api/v1/hosts/{hostId}/containers/usage` | viewer | Read a container usage snapshot |
| GET | `/api/v1/hosts/{hostId}/containers/usage-stream` | viewer | SSE container usage stream |
| GET | `/api/v1/hosts/{hostId}/terminal` | admin | Interactive host terminal websocket |
| GET | `/api/v1/jobs` | viewer | List operation jobs |
| GET | `/api/v1/jobs/status` | viewer | Read worker queue status |
| GET | `/api/v1/jobs/{id}` | viewer | Read one operation job |
| POST | `/api/v1/jobs/{id}/retry` | operator | Retry an eligible failed or canceled operation job |
| POST | `/api/v1/jobs/{id}/cancel` | operator | Cancel a queued operation job |
| GET | `/api/v1/backups` | viewer | List backups |
| GET | `/api/v1/backups/health` | viewer | Read backup health |
| POST | `/api/v1/backups` | operator | Create a volume backup |
| GET | `/api/v1/backups/{id}/download` | operator | Download a backup archive |
| GET | `/api/v1/recovery/targets` | viewer | List recovery backup targets |
| POST | `/api/v1/recovery/targets` | operator | Create a recovery backup target |
| GET | `/api/v1/recovery/targets/{id}` | viewer | Read one recovery backup target |
| PATCH | `/api/v1/recovery/targets/{id}` | operator | Update a recovery backup target |
| DELETE | `/api/v1/recovery/targets/{id}` | operator | Delete a recovery backup target |
| POST | `/api/v1/recovery/targets/{id}/test` | operator | Test a recovery backup target connection |
| POST | `/api/v1/recovery/analyze` | viewer | Analyze app recovery data locations |
| GET | `/api/v1/recovery/readiness` | viewer | List app recovery readiness scores |
| POST | `/api/v1/recovery/readiness/analyze` | viewer | Analyze one app recovery readiness score |
| POST | `/api/v1/recovery/profiles/lookup` | viewer | Find the saved recovery profile for an app |
| PUT | `/api/v1/recovery/profiles` | operator | Create or update an app recovery profile |
| GET | `/api/v1/recovery/profiles/{id}` | viewer | Read one app recovery profile |
| DELETE | `/api/v1/recovery/profiles/{id}` | operator | Delete an app recovery profile |
| GET | `/api/v1/recovery/points` | viewer | List recovery points |
| POST | `/api/v1/recovery/points` | operator | Create a recovery point |
| POST | `/api/v1/recovery/points/{id}/drill` | operator | Enqueue a clone-only recovery restore drill |
| POST | `/api/v1/recovery/migrations/plan` | operator | Create and fingerprint a migration plan |
| POST | `/api/v1/recovery/migrations/execute` | operator | Execute a single-use reviewed migration plan |
| GET | `/api/v1/recovery/migrations` | viewer | List migration plan and execution runs |
| GET | `/api/v1/recovery/migrations/{id}` | viewer | Read one migration plan or execution run |
| PUT | `/api/v1/apps/{appId}/access` | operator | Save shared app connection settings |
| GET | `/api/v1/me/app-preferences` | session | Read personal pins and recent apps |
| PUT | `/api/v1/me/app-preferences/{appId}` | session | Pin or record use of an authorized app |
| GET | `/api/v1/me/ui-preferences` | session | Read personal layout and host scope |
| PUT | `/api/v1/me/ui-preferences` | session | Save personal layout and host scope |
| GET | `/api/v1/fleet/resources` | viewer | Read paginated authorized fleet inventory |
| GET | `/api/v1/fleet/problems` | viewer | Read unresolved failed operations across authorized targets |
| GET | `/api/v1/search` | viewer | Search authorized apps, URLs, hosts and resources |
| GET | `/api/v1/apps` | viewer | List managed apps |
| GET | `/api/v1/github/repos` | operator | List tracked GitHub repositories |
| POST | `/api/v1/github/repos` | operator | Create a tracked GitHub repository |
| POST | `/api/v1/github/branches` | operator | List branches for a GitHub repository URL |
| POST | `/api/v1/github/access-check` | operator | Test unsaved GitHub repository access |
| POST | `/api/v1/github/repos/{id}/access-check` | operator | Test saved GitHub repository access |
| GET | `/api/v1/github/repos/{id}/branches` | operator | List branches for a saved GitHub repository |
| GET | `/api/v1/github/repos/{id}/compose` | operator | Preview a saved GitHub repository Compose file |
| PUT | `/api/v1/github/repos/{id}` | operator | Update a tracked GitHub repository |
| DELETE | `/api/v1/github/repos/{id}` | operator | Delete a tracked GitHub repository |
| POST | `/api/v1/github/repos/{id}/deploy` | operator | Deploy a saved GitHub repository Compose file |
| POST | `/api/v1/deploy/analyses` | operator | Analyze a Git, Compose, or image deployment source |
| GET | `/api/v1/deploy/analyses/{id}` | operator | Read a durable deployment analysis |
| POST | `/api/v1/deploy/analyses/{id}/deploy` | operator | Deploy an analyzed source and save it to My Library |
| GET | `/api/v1/deployment-runs` | viewer or bearer | List immutable Safe Deploy runs |
| POST | `/api/v1/deployment-runs` | operator or bearer | Create an immutable digest-pinned Safe Deploy plan for a stack |
| GET | `/api/v1/deployment-runs/{id}` | viewer or bearer | Read a Safe Deploy timeline and its recovery, health, and rollback evidence |
| POST | `/api/v1/deployment-runs/{id}/approve` | operator or bearer | Approve and enqueue a reviewed Safe Deploy plan |
| POST | `/api/v1/deployment-runs/{id}/cancel` | operator or bearer | Cancel before mutation or request controlled rollback after mutation |
| GET | `/api/v1/deployment-sources` | operator or bearer | List reusable My Library deployment sources |
| POST | `/api/v1/deployment-sources` | operator or bearer | Add a reusable source to My Library |
| GET | `/api/v1/deployment-sources/{id}` | operator or bearer | Read one reusable deployment source |
| PUT | `/api/v1/deployment-sources/{id}` | operator or bearer | Update safe defaults, signed Git automation, or credentials for a deployment source |
| DELETE | `/api/v1/deployment-sources/{id}` | operator or bearer | Remove a source from My Library without removing services |
| GET | `/api/v1/deployment-sources/{sourceId}/webhook-deliveries` | operator or bearer | List signed Git delivery history |
| POST | `/api/v1/webhooks/deployments/{sourceId}` | public | Receive a signed GitHub, GitLab, or Gitea push |
| GET | `/api/v1/service-accounts` | admin or bearer | List service accounts and exact grants |
| POST | `/api/v1/service-accounts` | admin or bearer | Create a service account |
| GET | `/api/v1/service-accounts/{id}` | admin or bearer | Read one service account |
| PATCH | `/api/v1/service-accounts/{id}` | admin or bearer | Update or disable a service account |
| GET | `/api/v1/api-tokens` | admin or bearer | List API token summaries |
| POST | `/api/v1/api-tokens` | admin or bearer | Create a one-time API token secret |
| DELETE | `/api/v1/api-tokens/{id}` | admin or bearer | Immediately revoke an API token |
| GET | `/api/v1/access-grants` | admin or bearer | List user and service-account grants |
| PUT | `/api/v1/access-grants/users/{userId}` | admin or bearer | Replace one user's scoped grants and revoke their sessions |
| GET | `/api/v1/identity/oidc` | admin or bearer | Read redacted OIDC provider configuration and group mappings |
| PUT | `/api/v1/identity/oidc` | admin or bearer | Configure the generic OIDC provider and replace group mappings |
| POST | `/api/v1/identity/oidc/test` | admin or bearer | Validate OIDC discovery and issuer metadata |
| GET | `/api/v1/fleet/summary` | viewer or bearer | Read the persisted fleet health projection |
| GET | `/api/v1/agent-enrollments` | admin or bearer | List one-time outbound-agent enrollments |
| POST | `/api/v1/agent-enrollments` | admin or bearer | Create a 15-minute single-use outbound-agent enrollment |
| POST | `/api/v1/agent-enrollments/consume` | public | Consume an outbound-agent enrollment and issue its application credential |
| GET | `/api/v1/agents` | viewer or bearer | List outbound agents and connection state |
| POST | `/api/v1/agents/{id}/rotate-credential` | admin or bearer | Queue outbound-agent credential rotation with a ten-minute overlap |
| POST | `/api/v1/agents/{id}/revoke` | admin or bearer | Immediately revoke an outbound agent |
| GET | `/api/v1/agents/connect` | public | Versioned outbound-agent WebSocket transport |
| POST | `/api/v1/hosts/{hostId}/registry-trust/check` | operator | Check Docker daemon trust for an HTTP registry |
| POST | `/api/v1/hosts/{hostId}/registry-trust/apply` | admin | Safely configure Docker daemon trust for an HTTP registry |
| GET | `/api/v1/image-updates` | viewer | List image update intelligence |
| GET | `/api/v1/image-updates/preview` | viewer | Preview an image update action |
| GET | `/api/v1/image-scanner/status` | viewer | Read vulnerability scanner availability |
| GET | `/api/v1/image-tags` | operator | List tags from a validated image registry |
| GET | `/api/v1/alerts/channels` | operator | List alert notification channels |
| POST | `/api/v1/alerts/channels` | operator | Create alert notification channel |
| POST | `/api/v1/alerts/channels/{id}/test` | operator | Send alert channel test notification |
| GET | `/api/v1/alerts/channels/test-history` | viewer | List recent alert channel test history |
| GET | `/api/v1/alerts/channels/{id}/test-history` | viewer | List alert channel test history |
| GET | `/api/v1/alerts/rules` | operator | List alert rules |
| POST | `/api/v1/alerts/rules` | operator | Create alert rule |
| GET | `/api/v1/alerts/silences` | viewer | List alert silences |
| POST | `/api/v1/alerts/silences` | operator | Create alert silence |
| DELETE | `/api/v1/alerts/silences/{id}` | operator | Delete alert silence |
| GET | `/api/v1/alerts/history` | viewer | List alert history events |
| GET | `/api/v1/notification-channels` | operator or bearer | List durable notification channels |
| POST | `/api/v1/notification-channels` | operator or bearer | Create an email, signed webhook, Slack, Discord, or Teams Workflow channel |
| DELETE | `/api/v1/notification-channels/{id}` | operator or bearer | Retire a notification channel while retaining delivery evidence |
| POST | `/api/v1/notification-channels/{id}/test` | operator or bearer | Send a provider-specific test delivery |
| GET | `/api/v1/notification-subscriptions` | viewer or bearer | List product-event notification subscriptions |
| POST | `/api/v1/notification-subscriptions` | operator or bearer | Create an event, severity, host, or tag-filtered subscription |
| PUT | `/api/v1/notification-subscriptions/{id}` | operator or bearer | Replace a notification subscription |
| DELETE | `/api/v1/notification-subscriptions/{id}` | operator or bearer | Delete a notification subscription |
| GET | `/api/v1/notification-deliveries` | viewer or bearer | List redacted durable notification delivery history |
| POST | `/api/v1/notification-deliveries/{id}/retry` | operator or bearer | Manually retry a failed notification delivery |
| GET | `/api/v1/metrics` | admin or bearer | Export authenticated Prometheus manager metrics |
| GET | `/api/v1/ingress/gateways` | viewer or bearer | List authorized Traefik v3 gateways |
| POST | `/api/v1/ingress/gateways` | operator or bearer | Register Traefik or enqueue a managed Traefik v3 installation |
| GET | `/api/v1/ingress/routes` | viewer or bearer | List authorized managed ingress routes and validation evidence |
| POST | `/api/v1/ingress/routes` | operator or bearer | Validate, label, and enqueue a Traefik route deployment |
| DELETE | `/api/v1/ingress/routes/{id}` | operator or bearer | Remove ComposeBastion-owned route labels and enqueue redeployment |
| GET | `/api/v1/audit` | admin | List audit events |
| GET | `/api/v1/self-update` | admin | Read ComposeBastion self-update status |
| PUT | `/api/v1/self-update/config` | admin | Save ComposeBastion self-update settings |
| POST | `/api/v1/self-update/check` | admin | Check latest ComposeBastion release |
| POST | `/api/v1/self-update/start` | admin | Start ComposeBastion self-update handoff |
| GET | `/api/v1/users` | admin | List users |

## Non-JSON Contracts

### GET /api/v1/hosts/{hostId}/metrics-stream

Auth: viewer.
Transport: Server-Sent Events (`text/event-stream`).
- Events: `stats`, `error`, `ping`.
- `stats` payload is `{ stats: HostStats }`; errors use `{ error }` and the stream remains reconnectable.

### GET /api/v1/hosts/{hostId}/containers/{containerId}/logs-stream

Auth: viewer.
Transport: Server-Sent Events (`text/event-stream`).
- Events: `message`, `error`, `ping`, `end`.
- `message` payload is `{ line: string }` and preserves blank lines plus leading/trailing whitespace.

### GET /api/v1/hosts/{hostId}/containers/usage-stream

Auth: viewer.
Transport: Server-Sent Events (`text/event-stream`).
- Events: `message`, `error`, `ping`.
- `message` payload is `{ stats }` with one Docker stats row; malformed rows are surfaced as `error` events.

### GET /api/v1/hosts/{hostId}/terminal

Auth: admin.
Transport: WebSocket upgrade.
- WebSocket route for owner/admin shell access on SSH-capable hosts.
- Authentication and authorization failures are returned before upgrade with the standard error envelope.

### GET /api/v1/backups/{id}/download

Auth: operator.
Transport: attachment download stream.
- Returns an attachment stream on success.
- Validation, authorization, missing-file, and unsupported-remote failures use the standard JSON error envelope with `requestId`.

### GET /api/v1/agents/connect

Auth: public.
Transport: WebSocket upgrade.
- Production connections require WSS.
- The first envelope must be hello with the long-lived cba_<agent-id>.<random-secret> credential.
- Envelope types are hello, heartbeat, command, chunk, result, cancel, and resume.

### GET /api/v1/metrics

Auth: admin.
Transport: Server-Sent Events (`text/event-stream`).
- Returns Prometheus text exposition for API, workers, deployments, recovery, fleet, notifications, and outbound agents.

