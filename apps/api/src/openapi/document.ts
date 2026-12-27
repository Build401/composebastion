import { createRequire } from "node:module";
import {
  directHostActionTypes,
  type DirectHostActionType
} from "@composebastion/shared";

export type OpenApiPath = {
  method: "delete" | "get" | "patch" | "post" | "put";
  path: string;
  summary: string;
  tags: string[];
  auth: "public" | "session" | "viewer" | "operator" | "admin";
  bearer?: boolean;
  requestSchema?: Record<string, unknown>;
  responseSchema?: Record<string, unknown>;
  successStatus?: 101 | 200 | 201 | 202;
  streaming?: boolean;
  download?: boolean;
  websocket?: boolean;
  conflict?: boolean;
  conflictDescription?: string;
  additionalResponses?: Record<string, { description: string; schema: Record<string, unknown> }>;
  notes?: string[];
};

const schemaRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const arrayOf = (schema: Record<string, unknown>) => ({ type: "array", items: schema });
const require = createRequire(import.meta.url);
const packageJson = require("../../package.json") as { version?: string };
const OPENAPI_VERSION = packageJson.version || "unknown";

export const openApiRoutes: OpenApiPath[] = [
  { method: "get", path: "/api/v1/health", summary: "Basic API health check", tags: ["Health"], auth: "public", responseSchema: schemaRef("HealthResponse") },
  { method: "get", path: "/api/v1/health/ready", summary: "Composite readiness check", tags: ["Health"], auth: "public", responseSchema: schemaRef("ReadinessResponse"), additionalResponses: { "503": { description: "Database or worker readiness check failed", schema: schemaRef("ReadinessResponse") } } },
  { method: "get", path: "/api/v1/health/redis", summary: "Redis diagnostic health check", tags: ["Health"], auth: "public", responseSchema: schemaRef("RedisHealthResponse"), additionalResponses: { "503": { description: "Redis is not configured or unavailable", schema: schemaRef("RedisHealthResponse") } } },
  { method: "get", path: "/api/v1/capabilities", summary: "List locally enabled platform capabilities and local usage counts", tags: ["Platform"], auth: "viewer", bearer: true, responseSchema: schemaRef("CapabilitiesResponse"), notes: ["All 1.3 beta capabilities are enabled. Usage counts remain inside the installation and telemetry is disabled."] },
  { method: "get", path: "/api/v1/auth/setup-state", summary: "Read setup state", tags: ["Auth"], auth: "public", responseSchema: schemaRef("SetupStateResponse") },
  { method: "post", path: "/api/v1/auth/setup", summary: "Create the first owner account", tags: ["Auth"], auth: "public", responseSchema: schemaRef("UserResponse"), conflict: true, conflictDescription: "CONFLICT: initial setup is already complete" },
  { method: "post", path: "/api/v1/auth/login", summary: "Create a session cookie", tags: ["Auth"], auth: "public", responseSchema: schemaRef("UserResponse") },
  { method: "post", path: "/api/v1/auth/logout", summary: "Destroy the current session", tags: ["Auth"], auth: "session", responseSchema: schemaRef("OkResponse") },
  { method: "get", path: "/api/v1/auth/me", summary: "Read the current signed-in user", tags: ["Auth"], auth: "session", responseSchema: schemaRef("UserResponse") },
  { method: "get", path: "/api/v1/auth/sessions", summary: "List active sessions for current user", tags: ["Auth"], auth: "session", responseSchema: schemaRef("SessionsResponse") },
  { method: "delete", path: "/api/v1/auth/sessions/{id}", summary: "Revoke one active session", tags: ["Auth"], auth: "session", responseSchema: schemaRef("OkResponse") },
  { method: "get", path: "/api/v1/auth/oidc/status", summary: "Read public OIDC sign-in availability", tags: ["Auth"], auth: "public", responseSchema: schemaRef("OidcPublicStatus") },
  { method: "get", path: "/api/v1/auth/oidc/start", summary: "Begin OIDC authorization-code login with PKCE", tags: ["Auth"], auth: "public", notes: ["Redirects to the discovered authorization endpoint with state, nonce, and an S256 PKCE challenge."] },
  { method: "get", path: "/api/v1/auth/oidc/callback", summary: "Complete OIDC login and create a browser session", tags: ["Auth"], auth: "public", notes: ["Consumes state once, validates the signed ID token, maps groups to grants, and redirects to the UI."] },
  { method: "get", path: "/api/v1/hosts", summary: "List Docker hosts", tags: ["Hosts"], auth: "viewer", responseSchema: schemaRef("HostsResponse") },
  { method: "post", path: "/api/v1/hosts", summary: "Create a Docker host", tags: ["Hosts"], auth: "operator", responseSchema: schemaRef("HostJobResponse") },
  { method: "get", path: "/api/v1/hosts/{id}/resources", summary: "List host resource inventory", tags: ["Resources"], auth: "viewer", responseSchema: schemaRef("ResourcesResponse") },
  { method: "get", path: "/api/v1/hosts/{id}/image-cleanup", summary: "Preview removable and blocked Docker images", tags: ["Images"], auth: "operator", responseSchema: schemaRef("ImageCleanupPreviewResponse") },
  { method: "post", path: "/api/v1/hosts/{id}/actions", summary: "Enqueue a supported direct Docker action; orchestrated operations use dedicated endpoints", tags: ["Jobs"], auth: "operator", requestSchema: schemaRef("DirectHostActionRequest"), responseSchema: schemaRef("JobResponse"), notes: ["Supported types: host.check, host.sync, host.mkdir, git.clone, git.pull, git.testRemote, container.run/start/stop/restart/rename/update/remove, image.pull/remove/prune/cleanup, network.create/remove/prune, volume.create/remove/prune, and compose.deployPath.", "Git repository URLs accept HTTP(S), ssh://, git://, and scp-style SSH values. HTTP(S) credentials, query parameters, and fragments are rejected; use a host deploy key for private clones."] },
  { method: "get", path: "/api/v1/hosts/{hostId}/metrics", summary: "Read one host metrics snapshot", tags: ["Metrics"], auth: "viewer", responseSchema: schemaRef("HostMetricsResponse") },
  { method: "get", path: "/api/v1/hosts/metrics", summary: "Read fleet metrics snapshot", tags: ["Metrics"], auth: "viewer", responseSchema: schemaRef("FleetMetricsResponse") },
  {
    method: "get",
    path: "/api/v1/hosts/{hostId}/metrics-stream",
    summary: "SSE host metrics stream",
    tags: ["Streams"],
    auth: "viewer",
    streaming: true,
    notes: ["Events: `stats`, `error`, `ping`.", "`stats` payload is `{ stats: HostStats }`; errors use `{ error }` and the stream remains reconnectable."]
  },
  { method: "get", path: "/api/v1/hosts/{hostId}/containers/{containerId}/logs", summary: "Read container logs", tags: ["Containers"], auth: "viewer", responseSchema: schemaRef("ContainerLogsResponse") },
  {
    method: "get",
    path: "/api/v1/hosts/{hostId}/containers/{containerId}/logs-stream",
    summary: "SSE container log stream",
    tags: ["Streams"],
    auth: "viewer",
    streaming: true,
    notes: ["Events: `message`, `error`, `ping`, `end`.", "`message` payload is `{ line: string }` and preserves blank lines plus leading/trailing whitespace."]
  },
  { method: "get", path: "/api/v1/hosts/{hostId}/containers/{containerId}/inspect", summary: "Read redacted/full container inspect details by role", tags: ["Containers"], auth: "viewer", responseSchema: schemaRef("ContainerInspectResponse") },
  { method: "post", path: "/api/v1/hosts/{hostId}/containers/{containerId}/exec", summary: "Run audited container exec", tags: ["Containers"], auth: "operator", responseSchema: schemaRef("DockerCommandResponse") },
  { method: "get", path: "/api/v1/hosts/{hostId}/containers/usage", summary: "Read a container usage snapshot", tags: ["Containers"], auth: "viewer", responseSchema: schemaRef("ContainerUsageResponse") },
  {
    method: "get",
    path: "/api/v1/hosts/{hostId}/containers/usage-stream",
    summary: "SSE container usage stream",
    tags: ["Streams"],
    auth: "viewer",
    streaming: true,
    notes: ["Events: `message`, `error`, `ping`.", "`message` payload is `{ stats }` with one Docker stats row; malformed rows are surfaced as `error` events."]
  },
  {
    method: "get",
    path: "/api/v1/hosts/{hostId}/terminal",
    summary: "Interactive host terminal websocket",
    tags: ["Streams"],
    auth: "admin",
    successStatus: 101,
    websocket: true,
    notes: ["WebSocket route for owner/admin shell access on SSH-capable hosts.", "Authentication and authorization failures are returned before upgrade with the standard error envelope."]
  },
  { method: "get", path: "/api/v1/jobs", summary: "List operation jobs", tags: ["Jobs"], auth: "viewer", responseSchema: schemaRef("JobsResponse") },
  { method: "get", path: "/api/v1/jobs/status", summary: "Read worker queue status", tags: ["Jobs"], auth: "viewer", responseSchema: schemaRef("WorkerStatusResponse") },
  { method: "get", path: "/api/v1/jobs/{id}", summary: "Read one operation job", tags: ["Jobs"], auth: "viewer", responseSchema: schemaRef("JobResponse") },
  { method: "post", path: "/api/v1/jobs/{id}/retry", summary: "Retry an eligible failed or canceled operation job", tags: ["Jobs"], auth: "operator", responseSchema: schemaRef("JobRetryResponse"), conflict: true, conflictDescription: "The job is not eligible for replay, or a non-idempotent operation has an ambiguous WORKER_LOST outcome", notes: ["Manual retry supports the verification/sync allowlist plus deployment analysis, deployment execution, and registry-trust operations below the attempt limit.", "A WORKER_LOST result for deployment execution or registry-trust mutation is never replayed automatically. Reconcile remote state before starting a new dedicated operation."] },
  { method: "post", path: "/api/v1/jobs/{id}/cancel", summary: "Cancel a queued operation job", tags: ["Jobs"], auth: "operator", responseSchema: schemaRef("JobResponse") },
  { method: "get", path: "/api/v1/backups", summary: "List backups", tags: ["Backups"], auth: "viewer", responseSchema: schemaRef("BackupsResponse") },
  { method: "get", path: "/api/v1/backups/health", summary: "Read backup health", tags: ["Backups"], auth: "viewer", responseSchema: schemaRef("BackupHealthResponse") },
  { method: "post", path: "/api/v1/backups", summary: "Create a volume backup", tags: ["Backups"], auth: "operator", responseSchema: schemaRef("BackupJobResponse") },
  {
    method: "get",
    path: "/api/v1/backups/{id}/download",
    summary: "Download a backup archive",
    tags: ["Backups"],
    auth: "operator",
    download: true,
    notes: ["Returns an attachment stream on success.", "Validation, authorization, missing-file, and unsupported-remote failures use the standard JSON error envelope with `requestId`."]
  },
  { method: "get", path: "/api/v1/recovery/targets", summary: "List recovery backup targets", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("BackupTargetsResponse") },
  { method: "post", path: "/api/v1/recovery/targets", summary: "Create a recovery backup target", tags: ["Recovery"], auth: "operator", requestSchema: schemaRef("BackupTargetCreateRequest"), responseSchema: schemaRef("BackupTargetResponse") },
  { method: "get", path: "/api/v1/recovery/targets/{id}", summary: "Read one recovery backup target", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("BackupTargetResponse") },
  { method: "patch", path: "/api/v1/recovery/targets/{id}", summary: "Update a recovery backup target", tags: ["Recovery"], auth: "operator", requestSchema: schemaRef("BackupTargetUpdateRequest"), responseSchema: schemaRef("BackupTargetResponse") },
  { method: "delete", path: "/api/v1/recovery/targets/{id}", summary: "Delete a recovery backup target", tags: ["Recovery"], auth: "operator", responseSchema: schemaRef("OkResponse") },
  { method: "post", path: "/api/v1/recovery/targets/{id}/test", summary: "Test a recovery backup target connection", tags: ["Recovery"], auth: "operator", responseSchema: schemaRef("BackupTargetTestResponse") },
  { method: "post", path: "/api/v1/recovery/analyze", summary: "Analyze app recovery data locations", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("RecoveryAnalysisResponse") },
  { method: "get", path: "/api/v1/recovery/readiness", summary: "List app recovery readiness scores", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("RecoveryReadinessListResponse") },
  { method: "post", path: "/api/v1/recovery/readiness/analyze", summary: "Analyze one app recovery readiness score", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("RecoveryReadinessResponse") },
  { method: "post", path: "/api/v1/recovery/profiles/lookup", summary: "Find the saved recovery profile for an app", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("RecoveryProfileResponse") },
  { method: "put", path: "/api/v1/recovery/profiles", summary: "Create or update an app recovery profile", tags: ["Recovery"], auth: "operator", responseSchema: schemaRef("RecoveryProfileResponse") },
  { method: "get", path: "/api/v1/recovery/profiles/{id}", summary: "Read one app recovery profile", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("RecoveryProfileResponse") },
  { method: "delete", path: "/api/v1/recovery/profiles/{id}", summary: "Delete an app recovery profile", tags: ["Recovery"], auth: "operator", responseSchema: schemaRef("OkResponse") },
  { method: "get", path: "/api/v1/recovery/points", summary: "List recovery points", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("RecoveryPointsResponse") },
  { method: "post", path: "/api/v1/recovery/points", summary: "Create a recovery point", tags: ["Recovery"], auth: "operator", responseSchema: schemaRef("RecoveryPointJobResponse") },
  { method: "post", path: "/api/v1/recovery/points/{id}/drill", summary: "Enqueue a clone-only recovery restore drill", tags: ["Recovery"], auth: "operator", responseSchema: schemaRef("RecoveryDrillResponse") },
  { method: "post", path: "/api/v1/recovery/migrations/plan", summary: "Create and fingerprint a migration plan", tags: ["Recovery"], auth: "operator", requestSchema: schemaRef("MigrationPlanRequest"), responseSchema: schemaRef("MigrationRunResponse") },
  { method: "post", path: "/api/v1/recovery/migrations/execute", summary: "Execute a single-use reviewed migration plan", tags: ["Recovery"], auth: "operator", requestSchema: schemaRef("MigrationExecuteRequest"), responseSchema: schemaRef("MigrationExecuteResponse"), conflict: true, conflictDescription: "MIGRATION_PLAN_STALE: the reviewed plan is stale or already used", notes: ["Returns `409 MIGRATION_PLAN_STALE` when the plan was already used or either host changed after planning."] },
  { method: "get", path: "/api/v1/recovery/migrations", summary: "List migration plan and execution runs", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("MigrationRunsResponse") },
  { method: "get", path: "/api/v1/recovery/migrations/{id}", summary: "Read one migration plan or execution run", tags: ["Recovery"], auth: "viewer", responseSchema: schemaRef("MigrationRunResponse") },
  { method: "put", path: "/api/v1/apps/{appId}/access", summary: "Save shared app connection settings", tags: ["Apps"], auth: "operator", requestSchema: schemaRef("AppAccessInput"), responseSchema: schemaRef("AppConnectionResponse"), notes: ["Checks operator access to the app's host. Addresses are not network-probed. Preferred URLs override endpoint selection; otherwise LAN web addresses precede managed domains."] },
  { method: "get", path: "/api/v1/me/app-preferences", summary: "Read personal pins and recent apps", tags: ["Apps"], auth: "session", responseSchema: schemaRef("AppPreferencesResponse") },
  { method: "put", path: "/api/v1/me/app-preferences/{appId}", summary: "Pin or record use of an authorized app", tags: ["Apps"], auth: "session", requestSchema: schemaRef("AppPreferenceInput"), responseSchema: schemaRef("AppPreferenceResponse") },
  { method: "get", path: "/api/v1/me/ui-preferences", summary: "Read personal layout and host scope", tags: ["Apps"], auth: "session", responseSchema: schemaRef("UiPreferencesResponse") },
  { method: "put", path: "/api/v1/me/ui-preferences", summary: "Save personal layout and host scope", tags: ["Apps"], auth: "session", requestSchema: schemaRef("UiPreferences"), responseSchema: schemaRef("UiPreferencesResponse") },
  { method: "get", path: "/api/v1/fleet/resources", summary: "Read paginated authorized fleet inventory", tags: ["Fleet"], auth: "viewer", responseSchema: schemaRef("FleetResourcesResponse"), notes: ["Query: hostIds (comma-separated UUIDs), kind, q, offset (default 0), limit (1–500, default 100). Returns minimal inventory fields, total, oldest observation time and nextOffset."] },
  { method: "get", path: "/api/v1/fleet/problems", summary: "Read unresolved failed operations across authorized targets", tags: ["Fleet"], auth: "viewer", responseSchema: schemaRef("FleetProblemsResponse"), notes: ["Optional hostIds scope. Ordinary failures clear after a later successful operation on the same host, operation family and target; ambiguous remote outcomes stay visible. Reads the full job history, independently of recent-job pagination. Viewer diagnostics remain redacted."] },
  { method: "get", path: "/api/v1/search", summary: "Search authorized apps, URLs, hosts and resources", tags: ["Apps"], auth: "viewer", responseSchema: schemaRef("SearchResponse"), notes: ["Query: q (2–2048 characters), hostIds (comma-separated UUIDs), limit (1–50, default 20). Results prioritize apps and include their navigation targets."] },
  { method: "get", path: "/api/v1/apps", summary: "List managed apps", tags: ["Apps"], auth: "viewer", responseSchema: schemaRef("AppsResponse") },
  { method: "get", path: "/api/v1/github/repos", summary: "List tracked GitHub repositories", tags: ["GitHub"], auth: "operator", responseSchema: schemaRef("GithubRepositoriesResponse") },
  { method: "post", path: "/api/v1/github/repos", summary: "Create a tracked GitHub repository", tags: ["GitHub"], auth: "operator", requestSchema: schemaRef("GithubRepositoryCreateRequest"), responseSchema: schemaRef("GithubRepositoryResponse"), notes: ["Repository URLs must be credential-free HTTPS github.com URLs. Store GitHub API tokens only in `githubToken`; use a host deploy key with `hostCloneUrl` for private host-side clones."] },
  { method: "post", path: "/api/v1/github/branches", summary: "List branches for a GitHub repository URL", tags: ["GitHub"], auth: "operator", requestSchema: schemaRef("GithubBranchesRequest"), responseSchema: schemaRef("GithubBranchesResponse") },
  { method: "post", path: "/api/v1/github/access-check", summary: "Test unsaved GitHub repository access", tags: ["GitHub"], auth: "operator", requestSchema: schemaRef("GithubAccessCheckRequest"), responseSchema: schemaRef("GithubAccessCheckResponse") },
  { method: "post", path: "/api/v1/github/repos/{id}/access-check", summary: "Test saved GitHub repository access", tags: ["GitHub"], auth: "operator", responseSchema: schemaRef("GithubStoredAccessCheckResponse") },
  { method: "get", path: "/api/v1/github/repos/{id}/branches", summary: "List branches for a saved GitHub repository", tags: ["GitHub"], auth: "operator", responseSchema: schemaRef("GithubBranchesResponse") },
  { method: "get", path: "/api/v1/github/repos/{id}/compose", summary: "Preview a saved GitHub repository Compose file", tags: ["GitHub"], auth: "operator", responseSchema: schemaRef("GithubComposePreviewResponse") },
  { method: "put", path: "/api/v1/github/repos/{id}", summary: "Update a tracked GitHub repository", tags: ["GitHub"], auth: "operator", requestSchema: schemaRef("GithubRepositoryUpdateRequest"), responseSchema: schemaRef("GithubRepositoryResponse") },
  { method: "delete", path: "/api/v1/github/repos/{id}", summary: "Delete a tracked GitHub repository", tags: ["GitHub"], auth: "operator", responseSchema: schemaRef("OkResponse") },
  { method: "post", path: "/api/v1/github/repos/{id}/deploy", summary: "Deploy a saved GitHub repository Compose file", tags: ["GitHub"], auth: "operator", requestSchema: schemaRef("GithubDeployRequest"), responseSchema: schemaRef("GithubDeployResponse") },
  { method: "post", path: "/api/v1/deploy/analyses", summary: "Analyze a Git, Compose, or image deployment source", tags: ["Deploy"], auth: "operator", requestSchema: schemaRef("DeploymentAnalysisCreateRequest"), responseSchema: schemaRef("DeploymentAnalysisJobResponse"), successStatus: 202, notes: ["Returns 202 Accepted after the analysis job is durably queued.", "Git source URLs reject embedded credentials, query parameters, and fragments; use the encrypted credential fields for HTTPS Git authentication.", "Compose URLs must be public credential-free HTTP(S) URLs without query parameters or fragments. For private Compose content, upload the file instead."] },
  { method: "get", path: "/api/v1/deploy/analyses/{id}", summary: "Read a durable deployment analysis", tags: ["Deploy"], auth: "operator", responseSchema: schemaRef("DeploymentAnalysisResponse") },
  { method: "post", path: "/api/v1/deploy/analyses/{id}/deploy", summary: "Deploy an analyzed source and save it to My Library", tags: ["Deploy"], auth: "operator", requestSchema: schemaRef("DeploymentExecuteRequest"), responseSchema: schemaRef("DeploymentAnalysisJobResponse"), successStatus: 202, notes: ["Returns 202 Accepted after the deployment job is durably queued."] },
  { method: "get", path: "/api/v1/deployment-runs", summary: "List immutable Safe Deploy runs", tags: ["Deployments"], auth: "viewer", bearer: true, responseSchema: schemaRef("DeploymentRunsResponse") },
  { method: "post", path: "/api/v1/deployment-runs", summary: "Create an immutable digest-pinned Safe Deploy plan for a stack", tags: ["Deployments"], auth: "operator", bearer: true, requestSchema: schemaRef("DeploymentRunPlanRequest"), responseSchema: schemaRef("DeploymentRunResponse"), successStatus: 201, conflict: true, conflictDescription: "A run is already active, recovery readiness is missing, or an immutable image digest cannot be resolved", notes: ["Bearer requests must include Idempotency-Key; its value is bound into the immutable run."] },
  { method: "get", path: "/api/v1/deployment-runs/{id}", summary: "Read a Safe Deploy timeline and its recovery, health, and rollback evidence", tags: ["Deployments"], auth: "viewer", bearer: true, responseSchema: schemaRef("DeploymentRunDetailResponse") },
  { method: "post", path: "/api/v1/deployment-runs/{id}/approve", summary: "Approve and enqueue a reviewed Safe Deploy plan", tags: ["Deployments"], auth: "operator", bearer: true, responseSchema: schemaRef("DeploymentRunJobResponse"), successStatus: 202, conflict: true, conflictDescription: "The run is no longer awaiting approval", notes: ["Bearer requests must include Idempotency-Key."] },
  { method: "post", path: "/api/v1/deployment-runs/{id}/cancel", summary: "Cancel before mutation or request controlled rollback after mutation", tags: ["Deployments"], auth: "operator", bearer: true, responseSchema: schemaRef("DeploymentRunResponse") },
  { method: "get", path: "/api/v1/deployment-sources", summary: "List reusable My Library deployment sources", tags: ["Deploy"], auth: "operator", bearer: true, responseSchema: schemaRef("DeploymentSourcesResponse") },
  { method: "post", path: "/api/v1/deployment-sources", summary: "Add a reusable source to My Library", tags: ["Deploy"], auth: "operator", bearer: true, requestSchema: schemaRef("DeploymentSourceCreateRequest"), responseSchema: schemaRef("DeploymentSourceResponse"), notes: ["Git URLs must keep credentials in the encrypted credential fields. Compose URL credentials are not supported; upload private Compose content."] },
  { method: "get", path: "/api/v1/deployment-sources/{id}", summary: "Read one reusable deployment source", tags: ["Deploy"], auth: "operator", bearer: true, responseSchema: schemaRef("DeploymentSourceResponse") },
  { method: "put", path: "/api/v1/deployment-sources/{id}", summary: "Update safe defaults, signed Git automation, or credentials for a deployment source", tags: ["Deploy"], auth: "operator", bearer: true, requestSchema: schemaRef("DeploymentSourceUpdateRequest"), responseSchema: schemaRef("DeploymentSourceResponse") },
  { method: "delete", path: "/api/v1/deployment-sources/{id}", summary: "Remove a source from My Library without removing services", tags: ["Deploy"], auth: "operator", bearer: true, responseSchema: schemaRef("OkResponse") },
  { method: "get", path: "/api/v1/deployment-sources/{sourceId}/webhook-deliveries", summary: "List signed Git delivery history", tags: ["Git Automation"], auth: "operator", bearer: true, responseSchema: schemaRef("GitWebhookDeliveriesResponse") },
  { method: "post", path: "/api/v1/webhooks/deployments/{sourceId}", summary: "Receive a signed GitHub, GitLab, or Gitea push", tags: ["Git Automation"], auth: "public", responseSchema: schemaRef("GitWebhookResponse"), successStatus: 202, notes: ["GitHub uses X-Hub-Signature-256, GitLab uses X-Gitlab-Token, and Gitea uses X-Gitea-Signature. Delivery ID + source ID + commit SHA are deduplicated."] },
  { method: "get", path: "/api/v1/service-accounts", summary: "List service accounts and exact grants", tags: ["Access"], auth: "admin", bearer: true, responseSchema: schemaRef("ServiceAccountsResponse") },
  { method: "post", path: "/api/v1/service-accounts", summary: "Create a service account", tags: ["Access"], auth: "admin", bearer: true, requestSchema: schemaRef("ServiceAccountCreateRequest"), responseSchema: schemaRef("ServiceAccountResponse"), successStatus: 201 },
  { method: "get", path: "/api/v1/service-accounts/{id}", summary: "Read one service account", tags: ["Access"], auth: "admin", bearer: true, responseSchema: schemaRef("ServiceAccountResponse") },
  { method: "patch", path: "/api/v1/service-accounts/{id}", summary: "Update or disable a service account", tags: ["Access"], auth: "admin", bearer: true, requestSchema: schemaRef("ServiceAccountUpdateRequest"), responseSchema: schemaRef("ServiceAccountResponse") },
  { method: "get", path: "/api/v1/api-tokens", summary: "List API token summaries", tags: ["Access"], auth: "admin", bearer: true, responseSchema: schemaRef("ApiTokensResponse") },
  { method: "post", path: "/api/v1/api-tokens", summary: "Create a one-time API token secret", tags: ["Access"], auth: "admin", bearer: true, requestSchema: schemaRef("ApiTokenCreateRequest"), responseSchema: schemaRef("ApiTokenCreatedResponse"), successStatus: 201, notes: ["The cbt_<token-id>.<random-secret> credential is returned once. Only its SHA-256 secret hash is persisted."] },
  { method: "delete", path: "/api/v1/api-tokens/{id}", summary: "Immediately revoke an API token", tags: ["Access"], auth: "admin", bearer: true, responseSchema: schemaRef("ApiTokenResponse") },
  { method: "get", path: "/api/v1/access-grants", summary: "List user and service-account grants", tags: ["Access"], auth: "admin", bearer: true, responseSchema: schemaRef("AccessGrantsResponse") },
  { method: "put", path: "/api/v1/access-grants/users/{userId}", summary: "Replace one user's scoped grants and revoke their sessions", tags: ["Access"], auth: "admin", bearer: true, requestSchema: schemaRef("UserAccessGrantsReplaceRequest"), responseSchema: schemaRef("AccessGrantsResponse"), notes: ["A grant cannot exceed the user's maximum role. Owners must retain exactly one global owner grant."] },
  { method: "get", path: "/api/v1/identity/oidc", summary: "Read redacted OIDC provider configuration and group mappings", tags: ["Access"], auth: "admin", bearer: true, responseSchema: schemaRef("OidcProviderResponse") },
  { method: "put", path: "/api/v1/identity/oidc", summary: "Configure the generic OIDC provider and replace group mappings", tags: ["Access"], auth: "admin", bearer: true, requestSchema: schemaRef("OidcProviderUpdateRequest"), responseSchema: schemaRef("OidcProviderResponse") },
  { method: "post", path: "/api/v1/identity/oidc/test", summary: "Validate OIDC discovery and issuer metadata", tags: ["Access"], auth: "admin", bearer: true, responseSchema: schemaRef("OidcTestResponse") },
  { method: "get", path: "/api/v1/fleet/summary", summary: "Read the persisted fleet health projection", tags: ["Fleet"], auth: "viewer", bearer: true, responseSchema: schemaRef("FleetSummary"), notes: ["Supports tag and connectivity-status filters. Reads never fan out to remote hosts and include snapshot age/staleness."] },
  { method: "get", path: "/api/v1/agent-enrollments", summary: "List one-time outbound-agent enrollments", tags: ["Agents"], auth: "admin", bearer: true, responseSchema: schemaRef("AgentEnrollmentsResponse") },
  { method: "post", path: "/api/v1/agent-enrollments", summary: "Create a 15-minute single-use outbound-agent enrollment", tags: ["Agents"], auth: "admin", bearer: true, requestSchema: schemaRef("AgentEnrollmentCreateRequest"), responseSchema: schemaRef("AgentEnrollmentCreatedResponse"), successStatus: 201, notes: ["The cbe_<enrollment-id>.<random-secret> token is returned once; only its SHA-256 hash is persisted."] },
  { method: "post", path: "/api/v1/agent-enrollments/consume", summary: "Consume an outbound-agent enrollment and issue its application credential", tags: ["Agents"], auth: "public", requestSchema: schemaRef("AgentEnrollmentConsumeRequest"), responseSchema: schemaRef("AgentEnrollmentConsumedResponse"), successStatus: 201, notes: ["Production enrollment requires HTTPS. Tokens expire after 15 minutes and are consumed once."] },
  { method: "get", path: "/api/v1/agents", summary: "List outbound agents and connection state", tags: ["Agents"], auth: "viewer", bearer: true, responseSchema: schemaRef("OutboundAgentsResponse") },
  { method: "post", path: "/api/v1/agents/{id}/rotate-credential", summary: "Queue outbound-agent credential rotation with a ten-minute overlap", tags: ["Agents"], auth: "admin", bearer: true, responseSchema: schemaRef("AgentCredentialRotationResponse"), notes: ["Bearer requests must include Idempotency-Key because this operation enqueues agent work."] },
  { method: "post", path: "/api/v1/agents/{id}/revoke", summary: "Immediately revoke an outbound agent", tags: ["Agents"], auth: "admin", bearer: true, responseSchema: schemaRef("OutboundAgentRevocationResponse") },
  { method: "get", path: "/api/v1/agents/connect", summary: "Versioned outbound-agent WebSocket transport", tags: ["Agents"], auth: "public", successStatus: 101, websocket: true, notes: ["Production connections require WSS.", "The first envelope must be hello with the long-lived cba_<agent-id>.<random-secret> credential.", "Envelope types are hello, heartbeat, command, chunk, result, cancel, and resume."] },
  { method: "post", path: "/api/v1/hosts/{hostId}/registry-trust/check", summary: "Check Docker daemon trust for an HTTP registry", tags: ["Deploy", "Hosts"], auth: "operator", requestSchema: schemaRef("RegistryTrustRequest"), responseSchema: schemaRef("RegistryTrustResponse"), notes: ["Accepts a validated DNS name, IPv4 address, or bracketed IPv6 address with an optional port; an optional http(s) origin may end in `/`."] },
  { method: "post", path: "/api/v1/hosts/{hostId}/registry-trust/apply", summary: "Safely configure Docker daemon trust for an HTTP registry", tags: ["Deploy", "Hosts"], auth: "admin", requestSchema: schemaRef("RegistryTrustRequest"), responseSchema: schemaRef("JobResponse"), successStatus: 202, notes: ["Returns 202 Accepted after the registry-trust job is durably queued.", "Accepts a validated DNS name, IPv4 address, or bracketed IPv6 address with an optional port. Credentials, paths, query parameters, fragments, and non-HTTP(S) schemes are rejected."] },
  { method: "get", path: "/api/v1/image-updates", summary: "List image update intelligence", tags: ["Images"], auth: "viewer", responseSchema: schemaRef("ImageUpdatesResponse") },
  { method: "get", path: "/api/v1/image-updates/preview", summary: "Preview an image update action", tags: ["Images"], auth: "viewer", responseSchema: schemaRef("ImageUpdatePreviewResponse") },
  { method: "get", path: "/api/v1/image-scanner/status", summary: "Read vulnerability scanner availability", tags: ["Images"], auth: "viewer", responseSchema: schemaRef("ImageScannerStatusResponse") },
  { method: "get", path: "/api/v1/image-tags", summary: "List tags from a validated image registry", tags: ["Images"], auth: "operator", responseSchema: schemaRef("ImageTagsResponse") },
  { method: "get", path: "/api/v1/alerts/channels", summary: "List alert notification channels", tags: ["Alerts"], auth: "operator", responseSchema: schemaRef("NotificationChannelsResponse") },
  { method: "post", path: "/api/v1/alerts/channels", summary: "Create alert notification channel", tags: ["Alerts"], auth: "operator", responseSchema: schemaRef("NotificationChannelResponse") },
  { method: "post", path: "/api/v1/alerts/channels/{id}/test", summary: "Send alert channel test notification", tags: ["Alerts"], auth: "operator", responseSchema: schemaRef("AlertChannelTestResponse") },
  { method: "get", path: "/api/v1/alerts/channels/test-history", summary: "List recent alert channel test history", tags: ["Alerts"], auth: "viewer", responseSchema: schemaRef("AlertChannelTestHistoryResponse") },
  { method: "get", path: "/api/v1/alerts/channels/{id}/test-history", summary: "List alert channel test history", tags: ["Alerts"], auth: "viewer", responseSchema: schemaRef("AlertChannelTestHistoryResponse") },
  { method: "get", path: "/api/v1/alerts/rules", summary: "List alert rules", tags: ["Alerts"], auth: "operator", responseSchema: schemaRef("AlertRulesResponse") },
  { method: "post", path: "/api/v1/alerts/rules", summary: "Create alert rule", tags: ["Alerts"], auth: "operator", responseSchema: schemaRef("AlertRuleResponse") },
  { method: "get", path: "/api/v1/alerts/silences", summary: "List alert silences", tags: ["Alerts"], auth: "viewer", responseSchema: schemaRef("AlertSilencesResponse") },
  { method: "post", path: "/api/v1/alerts/silences", summary: "Create alert silence", tags: ["Alerts"], auth: "operator", responseSchema: schemaRef("AlertSilenceResponse") },
  { method: "delete", path: "/api/v1/alerts/silences/{id}", summary: "Delete alert silence", tags: ["Alerts"], auth: "operator", responseSchema: schemaRef("OkResponse") },
  { method: "get", path: "/api/v1/alerts/history", summary: "List alert history events", tags: ["Alerts"], auth: "viewer", responseSchema: schemaRef("AlertHistoryResponse") },
  { method: "get", path: "/api/v1/notification-channels", summary: "List durable notification channels", tags: ["Notifications"], auth: "operator", bearer: true, responseSchema: schemaRef("NotificationChannelsResponse") },
  { method: "post", path: "/api/v1/notification-channels", summary: "Create an email, signed webhook, Slack, Discord, or Teams Workflow channel", tags: ["Notifications"], auth: "operator", bearer: true, requestSchema: schemaRef("NotificationChannelCreateRequest"), responseSchema: schemaRef("NotificationChannelResponse"), successStatus: 201, notes: ["Generic webhook signing secrets are encrypted and returned only with the create response when generated by ComposeBastion."] },
  { method: "delete", path: "/api/v1/notification-channels/{id}", summary: "Retire a notification channel while retaining delivery evidence", tags: ["Notifications"], auth: "operator", bearer: true, responseSchema: schemaRef("OkResponse") },
  { method: "post", path: "/api/v1/notification-channels/{id}/test", summary: "Send a provider-specific test delivery", tags: ["Notifications"], auth: "operator", bearer: true, responseSchema: schemaRef("NotificationChannelTestResponse") },
  { method: "get", path: "/api/v1/notification-subscriptions", summary: "List product-event notification subscriptions", tags: ["Notifications"], auth: "viewer", bearer: true, responseSchema: schemaRef("NotificationSubscriptionsResponse") },
  { method: "post", path: "/api/v1/notification-subscriptions", summary: "Create an event, severity, host, or tag-filtered subscription", tags: ["Notifications"], auth: "operator", bearer: true, requestSchema: schemaRef("NotificationSubscriptionInput"), responseSchema: schemaRef("NotificationSubscriptionResponse"), successStatus: 201 },
  { method: "put", path: "/api/v1/notification-subscriptions/{id}", summary: "Replace a notification subscription", tags: ["Notifications"], auth: "operator", bearer: true, requestSchema: schemaRef("NotificationSubscriptionInput"), responseSchema: schemaRef("NotificationSubscriptionResponse") },
  { method: "delete", path: "/api/v1/notification-subscriptions/{id}", summary: "Delete a notification subscription", tags: ["Notifications"], auth: "operator", bearer: true, responseSchema: schemaRef("OkResponse") },
  { method: "get", path: "/api/v1/notification-deliveries", summary: "List redacted durable notification delivery history", tags: ["Notifications"], auth: "viewer", bearer: true, responseSchema: schemaRef("NotificationDeliveriesResponse") },
  { method: "post", path: "/api/v1/notification-deliveries/{id}/retry", summary: "Manually retry a failed notification delivery", tags: ["Notifications"], auth: "operator", bearer: true, responseSchema: schemaRef("OkResponse") },
  { method: "get", path: "/api/v1/metrics", summary: "Export authenticated Prometheus manager metrics", tags: ["Metrics"], auth: "admin", bearer: true, streaming: true, notes: ["Returns Prometheus text exposition for API, workers, deployments, recovery, fleet, notifications, and outbound agents."] },
  { method: "get", path: "/api/v1/ingress/gateways", summary: "List authorized Traefik v3 gateways", tags: ["Ingress"], auth: "viewer", bearer: true, responseSchema: schemaRef("IngressGatewaysResponse") },
  { method: "post", path: "/api/v1/ingress/gateways", summary: "Register Traefik or enqueue a managed Traefik v3 installation", tags: ["Ingress"], auth: "operator", bearer: true, requestSchema: schemaRef("IngressGatewayCreateRequest"), responseSchema: schemaRef("IngressGatewayMutationResponse"), successStatus: 201, conflict: true, conflictDescription: "The gateway name, managed project, or required host port conflicts", notes: ["Managed gateways use Let's Encrypt HTTP-01 and a restricted Docker socket proxy behind an exact-path API filter.", "Bearer requests must include Idempotency-Key when the managed installation enqueues work."] },
  { method: "get", path: "/api/v1/ingress/routes", summary: "List authorized managed ingress routes and validation evidence", tags: ["Ingress"], auth: "viewer", bearer: true, responseSchema: schemaRef("IngressRoutesResponse") },
  { method: "post", path: "/api/v1/ingress/routes", summary: "Validate, label, and enqueue a Traefik route deployment", tags: ["Ingress"], auth: "operator", bearer: true, requestSchema: schemaRef("IngressRouteCreateRequest"), responseSchema: schemaRef("IngressRouteMutationResponse"), successStatus: 201, conflict: true, conflictDescription: "Host, route, service, port, network, or user-owned label validation failed", notes: ["DNS mismatch is retained as a warning. ComposeBastion refuses to overwrite labels it does not own.", "The generated HTTP(S) URL becomes Safe Deploy's default optional health probe."] },
  { method: "delete", path: "/api/v1/ingress/routes/{id}", summary: "Remove ComposeBastion-owned route labels and enqueue redeployment", tags: ["Ingress"], auth: "operator", bearer: true, responseSchema: schemaRef("IngressRouteMutationResponse"), notes: ["User labels are preserved. Bearer requests must include Idempotency-Key because this operation enqueues work."] },
  { method: "get", path: "/api/v1/audit", summary: "List audit events", tags: ["Audit"], auth: "admin", responseSchema: schemaRef("AuditEventsResponse") },
  { method: "get", path: "/api/v1/self-update", summary: "Read ComposeBastion self-update status", tags: ["System"], auth: "admin", responseSchema: schemaRef("SelfUpdateStatusResponse") },
  { method: "put", path: "/api/v1/self-update/config", summary: "Save ComposeBastion self-update settings", tags: ["System"], auth: "admin", responseSchema: schemaRef("SelfUpdateConfigResponse") },
  { method: "post", path: "/api/v1/self-update/check", summary: "Check latest ComposeBastion release", tags: ["System"], auth: "admin", responseSchema: schemaRef("SelfUpdateStatusResponse") },
  { method: "post", path: "/api/v1/self-update/start", summary: "Start ComposeBastion self-update handoff", tags: ["System"], auth: "admin", responseSchema: schemaRef("JobResponse") },
  { method: "get", path: "/api/v1/users", summary: "List users", tags: ["Users"], auth: "admin", responseSchema: schemaRef("UsersResponse") }
];

const errorSchema = {
  type: "object",
  required: ["error", "code", "requestId"],
  properties: {
    error: { type: "string" },
    code: { type: "string" },
    requestId: { type: ["string", "null"] },
    issues: { type: "array", items: { type: "object" } }
  }
};

const idSchema = { type: "string", format: "uuid" };
const dateTimeSchema = { type: "string", format: "date-time" };
const stringOrNullSchema = { type: ["string", "null"] };
const rcloneRemoteNamePattern = "^(?![- ])(?!.* $)[\\p{L}\\p{N}_.+@ \\-]+$";
const rcloneRemoteNameSchema = {
  type: "string",
  minLength: 1,
  maxLength: 120,
  pattern: rcloneRemoteNamePattern,
  description: "Rclone remote name using Unicode letters and numbers, spaces, _, -, ., +, and @; it cannot start with a hyphen or space or end with a space."
};
const rcloneRemoteNameOrNullSchema = {
  ...rcloneRemoteNameSchema,
  type: ["string", "null"]
};
const smbShareSchema = {
  type: "string",
  minLength: 1,
  maxLength: 255,
  pattern: "^(?!\\.{1,2}$)(?!\\s)(?!.*\\s$)[^\\u0000-\\u001F\\u007F:/\\\\]+$",
  description: "One SMB share name without path separators, a drive prefix, control characters, or leading/trailing whitespace."
};
const smbSubPathSchema = {
  type: "string",
  maxLength: 512,
  pattern: "^(?!/)(?!.*\\/$)(?!.*(?:^|/)(?:\\.{1,2})(?:/|$))(?!.*(?:^|/)\\s)(?!.*\\s(?:/|$))(?!.*//)[^\\u0000-\\u001F\\u007F:\\\\]*$",
  description: "Optional relative SMB path made of non-empty segments; '.', '..', control characters, colons, backslashes, and segment-edge whitespace are rejected."
};
const idOrNullSchema = { anyOf: [idSchema, { type: "null" }] };
const objectSchema = { type: "object", additionalProperties: true };
const recordSchema = { type: "object", additionalProperties: true };

const object = (
  required: string[],
  properties: Record<string, unknown>,
  additionalProperties: boolean | Record<string, unknown> = false
) => ({
  type: "object",
  required,
  additionalProperties,
  properties
});

const enumSchema = (values: string[]) => ({ type: "string", enum: values });
const namedArrayResponse = (key: string, itemSchema: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  object([key, ...Object.keys(extra)], { [key]: arrayOf(itemSchema), ...extra });
const namedItemResponse = (key: string, itemSchema: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  object([key, ...Object.keys(extra)], { [key]: itemSchema, ...extra });

const rcloneProviderValues = ["smb", "drive", "onedrive", "iclouddrive", "webdav", "sftp", "custom"];
const importedRcloneProviderValues = rcloneProviderValues.filter((provider) => provider !== "smb");
const localCachePolicyRequestSchema = {
  ...enumSchema(["keep", "remote_only"]),
  default: "keep"
};
const portRequestSchema = {
  anyOf: [
    { type: "integer", minimum: 1, maximum: 65535 },
    {
      type: "string",
      pattern: "^(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$"
    }
  ],
  description: "TCP port from 1 through 65535. Numeric strings are accepted for form/API compatibility."
};
const backupTargetCommonCreateProperties = {
  name: { type: "string", minLength: 1, maxLength: 80 },
  enabled: { type: "boolean", default: true },
  localCachePolicy: localCachePolicyRequestSchema
};
const s3EndpointRequestSchema = {
  type: "string",
  format: "uri",
  pattern: "^[Hh][Tt][Tt][Pp][Ss]?://",
  description: "HTTP(S) S3-compatible endpoint with a hostname and without credentials, query parameters, or a fragment."
};
const backupTargetS3ConfigRequestSchema = object(["endpoint", "bucket"], {
  endpoint: s3EndpointRequestSchema,
  bucket: { type: "string", minLength: 1, maxLength: 255 },
  region: { type: "string", maxLength: 64 },
  prefix: { type: "string", maxLength: 512 },
  pathStyle: { type: "boolean", default: false },
  forcePathStyle: { type: "boolean", default: false }
});
const backupTargetSmbConnectionRequestSchema = object(["server", "share"], {
  server: { type: "string", minLength: 1, maxLength: 255 },
  share: smbShareSchema,
  subPath: smbSubPathSchema,
  domain: { type: "string", maxLength: 255 },
  username: { type: "string", maxLength: 255 },
  password: { type: "string", writeOnly: true },
  port: portRequestSchema
});
const backupTargetSmbConfigRequestSchema = object(["provider"], {
  provider: { type: "string", const: "smb" },
  remotePath: {
    type: "string",
    minLength: 1,
    maxLength: 1024,
    description: "Accepted for input compatibility; the server derives the authoritative SMB path from share and subPath."
  },
  remoteName: rcloneRemoteNameSchema,
  smb: backupTargetSmbConnectionRequestSchema
});
const backupTargetSmbConfigWithConnectionRequestSchema = {
  allOf: [
    backupTargetSmbConfigRequestSchema,
    { type: "object", required: ["smb"] }
  ]
};
const importedRcloneConfigRequestSchema = (
  provider: string,
  requireConfig: boolean
) => object(["provider", ...(requireConfig ? ["rcloneConfig"] : [])], {
  provider: { type: "string", const: provider },
  remotePath: { type: "string", minLength: 1, maxLength: 1024 },
  remoteName: rcloneRemoteNameSchema,
  rcloneConfig: {
    type: "string",
    minLength: 1,
    writeOnly: true,
    description: "Imported rclone configuration text. Experimental providers require this value."
  }
});
const backupTargetGenericRcloneConfigRequestSchema = object(["provider"], {
  provider: enumSchema(rcloneProviderValues),
  remotePath: { type: "string", minLength: 1, maxLength: 1024 },
  remoteName: rcloneRemoteNameSchema,
  rcloneConfig: { type: "string", minLength: 1, writeOnly: true },
  smb: backupTargetSmbConnectionRequestSchema
});
const backupTargetLocalCreateRequestSchema = {
  anyOf: [
    object(["name", "type"], {
      ...backupTargetCommonCreateProperties,
      localCachePolicy: {
        type: "string",
        const: "keep",
        default: "keep"
      },
      type: { type: "string", const: "local" },
      kind: { type: "string", const: "local" },
      config: object([], {})
    }),
    object(["name", "kind"], {
      ...backupTargetCommonCreateProperties,
      type: { type: "string", const: "local" },
      kind: { type: "string", const: "local" },
      config: object([], {})
    })
  ]
};
const backupTargetS3CreateRequestSchema = {
  ...object(["name", "accessKeyId", "secretAccessKey"], {
    ...backupTargetCommonCreateProperties,
    type: { type: "string", const: "s3" },
    kind: { type: "string", const: "s3" },
    endpoint: s3EndpointRequestSchema,
    bucket: { type: "string", minLength: 1, maxLength: 255 },
    region: { type: "string", maxLength: 64 },
    prefix: { type: "string", maxLength: 512 },
    forcePathStyle: { type: "boolean", default: false },
    accessKeyId: { type: "string", minLength: 1, maxLength: 255 },
    secretAccessKey: { type: "string", minLength: 1, writeOnly: true },
    config: backupTargetS3ConfigRequestSchema
  }),
  anyOf: [
    { required: ["type", "endpoint", "bucket"] },
    { required: ["kind", "config"] }
  ]
};
const backupTargetSmbCreateFlatRequestSchema = {
  ...object(["name", "type", "provider"], {
    ...backupTargetCommonCreateProperties,
    type: { type: "string", const: "rclone" },
    kind: { type: "string", const: "rclone" },
    provider: { type: "string", const: "smb" },
    remotePath: {
      type: "string",
      minLength: 1,
      maxLength: 1024,
      description: "Accepted for compatibility; SMB storage is confined to share/subPath."
    },
    remoteName: rcloneRemoteNameSchema,
    server: { type: "string", minLength: 1, maxLength: 255 },
    share: smbShareSchema,
    subPath: smbSubPathSchema,
    domain: { type: "string", maxLength: 255 },
    username: { type: "string", maxLength: 255 },
    password: { type: "string", writeOnly: true },
    port: portRequestSchema,
    config: backupTargetSmbConfigRequestSchema
  }),
  anyOf: [
    { required: ["server", "share"] },
    {
      required: ["config"],
      properties: { config: backupTargetSmbConfigWithConnectionRequestSchema }
    }
  ]
};
const backupTargetSmbCreateNestedRequestSchema = object(["name", "kind", "config"], {
  ...backupTargetCommonCreateProperties,
  type: { type: "string", const: "rclone" },
  kind: { type: "string", const: "rclone" },
  provider: { type: "string", const: "smb" },
  remotePath: {
    type: "string",
    minLength: 1,
    maxLength: 1024,
    description: "Accepted for compatibility; SMB storage is confined to config.smb.share/subPath."
  },
  config: backupTargetSmbConfigWithConnectionRequestSchema
});
const backupTargetImportedCreateFlatRequestSchema = {
  oneOf: importedRcloneProviderValues.map((provider) => ({
    ...object(["name", "type", "provider"], {
      ...backupTargetCommonCreateProperties,
      type: { type: "string", const: "rclone" },
      kind: { type: "string", const: "rclone" },
      provider: { type: "string", const: provider },
      remotePath: { type: "string", minLength: 1, maxLength: 1024 },
      remoteName: rcloneRemoteNameSchema,
      rcloneConfig: { type: "string", minLength: 1, writeOnly: true },
      config: importedRcloneConfigRequestSchema(provider, false)
    }),
    anyOf: [
      { required: ["rcloneConfig"] },
      {
        required: ["config"],
        properties: { config: importedRcloneConfigRequestSchema(provider, true) }
      }
    ]
  }))
};
const backupTargetImportedCreateNestedRequestSchema = {
  oneOf: importedRcloneProviderValues.map((provider) => ({
    ...object(["name", "kind", "config"], {
      ...backupTargetCommonCreateProperties,
      type: { type: "string", const: "rclone" },
      kind: { type: "string", const: "rclone" },
      provider: { type: "string", const: provider },
      remotePath: { type: "string", minLength: 1, maxLength: 1024 },
      rcloneConfig: { type: "string", minLength: 1, writeOnly: true },
      config: importedRcloneConfigRequestSchema(provider, false)
    }),
    anyOf: [
      { required: ["rcloneConfig"] },
      {
        properties: { config: importedRcloneConfigRequestSchema(provider, true) }
      }
    ]
  }))
};
const backupTargetUpdateRequestSchema = {
  ...object([], {
    name: { type: "string", minLength: 1, maxLength: 80 },
    enabled: { type: "boolean" },
    type: {
      ...enumSchema(["local", "s3", "rclone"]),
      description: "Accepted as a compatibility hint and ignored; a target's stored kind is immutable."
    },
    kind: {
      ...enumSchema(["local", "s3", "rclone"]),
      description: "Accepted as a compatibility hint and ignored; a target's stored kind is immutable."
    },
    endpoint: s3EndpointRequestSchema,
    bucket: { type: "string", minLength: 1, maxLength: 255 },
    region: { type: ["string", "null"], maxLength: 64 },
    prefix: { type: ["string", "null"], maxLength: 512 },
    forcePathStyle: { type: "boolean" },
    config: {
      anyOf: [
        backupTargetS3ConfigRequestSchema,
        backupTargetGenericRcloneConfigRequestSchema,
        object([], {})
      ]
    },
    accessKeyId: { type: ["string", "null"], minLength: 1, maxLength: 255 },
    secretAccessKey: { type: ["string", "null"], minLength: 1, writeOnly: true },
    provider: {
      type: ["string", "null"],
      enum: [...rcloneProviderValues, null]
    },
    remotePath: { type: ["string", "null"], minLength: 1, maxLength: 1024 },
    remoteName: rcloneRemoteNameOrNullSchema,
    rcloneConfig: { type: ["string", "null"], minLength: 1, writeOnly: true },
    localCachePolicy: enumSchema(["keep", "remote_only"]),
    server: { type: ["string", "null"], minLength: 1, maxLength: 255 },
    share: { ...smbShareSchema, type: ["string", "null"] },
    subPath: { ...smbSubPathSchema, type: ["string", "null"] },
    domain: { type: ["string", "null"], maxLength: 255 },
    username: { type: ["string", "null"], maxLength: 255 },
    password: { type: ["string", "null"], writeOnly: true },
    port: {
      anyOf: [
        portRequestSchema,
        { type: "null" }
      ]
    }
  }),
  description: "Partial update. Fields incompatible with the target's stored kind are rejected. Switching to SMB requires a valid server/share and removes imported config; switching to an experimental imported provider requires a new non-empty rcloneConfig. A supplied top-level provider must match config.provider."
};

const nonEmptyString = (maxLength?: number) => ({
  type: "string",
  minLength: 1,
  ...(maxLength === undefined ? {} : { maxLength })
});
const defaultBoolean = (value: boolean) => ({ type: "boolean", default: value });
const stringRecord = (defaultValue?: Record<string, string>) => ({
  type: "object",
  additionalProperties: { type: "string" },
  ...(defaultValue === undefined ? {} : { default: defaultValue })
});
const dockerVolumeNameRequestSchema = {
  type: "string",
  minLength: 1,
  maxLength: 255,
  pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$"
};
const composeProjectNameRequestSchema = {
  type: "string",
  minLength: 1,
  maxLength: 80,
  pattern: "^[a-z0-9][a-z0-9_-]*$"
};
const hostPathRequestSchema = {
  type: "string",
  minLength: 1,
  maxLength: 1024,
  pattern: "^/[^\\u0000-\\u001F\\u007F]*$",
  description: "Absolute Linux path without control characters."
};
const composePathRequestSchema = {
  type: "string",
  minLength: 1,
  maxLength: 1024,
  pattern: "^(?=.*\\S)[^\\u0000-\\u001F\\u007F]+$",
  description: "Absolute or working-directory-relative Compose file path without control characters."
};
const gitRepositoryUrlRequestSchema = {
  type: "string",
  minLength: 1,
  maxLength: 2048,
  description: "HTTP(S), ssh://, git://, or scp-style SSH repository URL. Embedded passwords, HTTP(S)/git user information, query parameters, and fragments are rejected.",
  examples: [
    "https://github.com/example/app.git",
    "git@github.com:example/app.git"
  ]
};
const githubRepositoryUrlRequestSchema = {
  type: "string",
  format: "uri",
  minLength: 1,
  maxLength: 2048,
  description: "Credential-free HTTPS github.com repository URL with exactly owner/repository path segments. Query parameters and fragments are rejected.",
  example: "https://github.com/example/app"
};
const containerPortMappingRequestSchema = object(["hostPort", "containerPort"], {
  hostPort: { type: "integer", minimum: 1, maximum: 65535 },
  containerPort: { type: "integer", minimum: 1, maximum: 65535 },
  protocol: { ...enumSchema(["tcp", "udp"]), default: "tcp" }
});
const containerEnvRequestSchema = object(["key", "value"], {
  key: nonEmptyString(),
  value: { type: "string" }
});
const containerVolumeMountRequestSchema = object(["volumeName", "containerPath"], {
  volumeName: dockerVolumeNameRequestSchema,
  containerPath: nonEmptyString(),
  readOnly: defaultBoolean(false)
});
const imageCleanupTargetRequestSchema = object(["imageId"], {
  imageId: nonEmptyString(),
  reference: nonEmptyString()
});

const directHostActionPayloadSchemas = {
  "host.check": object([], {}),
  "host.sync": object([], {}),
  "host.mkdir": object(["path"], {
    path: nonEmptyString(1024)
  }),
  "git.clone": object(["repositoryUrl", "directory"], {
    repositoryUrl: gitRepositoryUrlRequestSchema,
    directory: nonEmptyString(1024),
    branch: nonEmptyString(255),
    shallow: defaultBoolean(true)
  }),
  "git.pull": object(["directory"], {
    directory: nonEmptyString(1024),
    branch: nonEmptyString(255)
  }),
  "git.testRemote": object(["repositoryUrl"], {
    repositoryUrl: gitRepositoryUrlRequestSchema,
    branch: nonEmptyString(255)
  }),
  "container.run": object(["image"], {
    image: nonEmptyString(),
    name: nonEmptyString(),
    restartPolicy: {
      ...enumSchema(["no", "unless-stopped", "always", "on-failure"]),
      default: "unless-stopped"
    },
    ports: {
      ...arrayOf(containerPortMappingRequestSchema),
      default: []
    },
    env: {
      ...arrayOf(containerEnvRequestSchema),
      default: []
    },
    volumes: {
      ...arrayOf(containerVolumeMountRequestSchema),
      default: []
    },
    network: { type: "string" },
    command: { type: "string" }
  }),
  "container.start": object(["containerId"], {
    containerId: nonEmptyString()
  }),
  "container.stop": object(["containerId"], {
    containerId: nonEmptyString(),
    timeoutSeconds: { type: "integer", minimum: 1, maximum: 300 }
  }),
  "container.restart": object(["containerId"], {
    containerId: nonEmptyString(),
    timeoutSeconds: { type: "integer", minimum: 1, maximum: 300 }
  }),
  "container.rename": object(["containerId", "name"], {
    containerId: nonEmptyString(),
    name: nonEmptyString(128)
  }),
  "container.update": object(["containerId"], {
    containerId: nonEmptyString(),
    targetImage: nonEmptyString()
  }),
  "container.remove": object(["containerId"], {
    containerId: nonEmptyString(),
    force: defaultBoolean(false),
    removeVolumes: defaultBoolean(false)
  }),
  "image.pull": object(["image"], {
    image: nonEmptyString()
  }),
  "image.remove": object(["imageId"], {
    imageId: nonEmptyString(),
    force: defaultBoolean(false)
  }),
  "image.prune": object([], {
    all: defaultBoolean(false)
  }),
  "image.cleanup": object(["targets"], {
    targets: {
      ...arrayOf(imageCleanupTargetRequestSchema),
      minItems: 1,
      maxItems: 200
    }
  }),
  "network.create": object(["name"], {
    name: nonEmptyString(),
    driver: {
      ...enumSchema(["bridge", "host", "overlay", "macvlan", "ipvlan", "none"]),
      default: "bridge"
    },
    subnet: { type: "string" },
    gateway: { type: "string" },
    attachable: defaultBoolean(false),
    internal: defaultBoolean(false),
    labels: stringRecord({})
  }),
  "network.remove": object(["networkId"], {
    networkId: nonEmptyString()
  }),
  "network.prune": object([], {}),
  "volume.create": object(["name"], {
    name: dockerVolumeNameRequestSchema,
    labels: stringRecord({})
  }),
  "volume.remove": object(["volumeName"], {
    volumeName: nonEmptyString(),
    force: defaultBoolean(false)
  }),
  "volume.prune": object([], {}),
  "compose.deployPath": object(["projectName", "workingDir", "composePath"], {
    projectName: composeProjectNameRequestSchema,
    workingDir: hostPathRequestSchema,
    composePath: composePathRequestSchema,
    gitPullBeforeDeploy: { type: "boolean" },
    branch: { type: "string", minLength: 1, maxLength: 255 },
    imageOverrides: {
      type: "object",
      additionalProperties: { type: "string", minLength: 1 },
      description: "ComposeBastion-owned service-to-digest image lock written as an override file without changing source Compose."
    }
  })
} satisfies Record<DirectHostActionType, Record<string, unknown>>;

const directHostActionRequestSchema = {
  description: "A direct host action. Operations with durable domain state or dedicated authorization and audit contracts use their dedicated endpoints instead.",
  discriminator: { propertyName: "type" },
  oneOf: directHostActionTypes.map((type) => ({
    title: type,
    ...object(["type", "payload"], {
      type: { type: "string", const: type },
      payload: directHostActionPayloadSchemas[type]
    })
  }))
};

const componentSchemas = {
  Error: errorSchema,
  OkResponse: object(["ok"], { ok: { type: "boolean" } }),
  HealthResponse: object(["ok", "version", "revision", "buildDate"], {
    ok: { type: "boolean" },
    version: { type: "string" },
    revision: { anyOf: [{ type: "string" }, { type: "null" }] },
    buildDate: { anyOf: [{ type: "string" }, { type: "null" }] }
  }),
  ReadinessResponse: object(["ok", "checks"], {
    ok: { type: "boolean" },
    checks: {
      type: "object",
      additionalProperties: object(["ok", "required"], {
        ok: { type: "boolean" },
        required: { type: "boolean", description: "Whether this check contributes to the top-level readiness result" },
        error: stringOrNullSchema
      }, true)
    }
  }),
  RedisHealthResponse: object(["ok", "configured"], {
    ok: { type: "boolean" },
    configured: { type: "boolean" },
    error: stringOrNullSchema
  }),
  Capability: object(["key", "enabled", "maturity", "usageCount", "usageTrackedLocally"], {
    key: enumSchema(["safe_deploy", "git_automation", "outbound_agent", "fleet", "oidc", "notifications", "managed_ingress"]),
    enabled: { type: "boolean" },
    maturity: enumSchema(["beta", "stable"]),
    usageCount: { type: "integer", minimum: 0 },
    usageTrackedLocally: { type: "boolean", const: true }
  }),
  CapabilitiesResponse: object(["capabilities", "telemetryEnabled"], {
    capabilities: arrayOf(schemaRef("Capability")),
    telemetryEnabled: { type: "boolean", const: false }
  }),
  AccessGrantInput: object(["role"], {
    role: enumSchema(["admin", "operator", "viewer"]),
    scopeType: enumSchema(["global", "host", "host_tag"]),
    scopeId: stringOrNullSchema
  }),
  AccessGrant: object(["id", "principalType", "principalId", "role", "scopeType", "scopeId", "createdAt"], {
    id: idSchema,
    principalType: enumSchema(["user", "service_account"]),
    principalId: idSchema,
    role: enumSchema(["owner", "admin", "operator", "viewer"]),
    scopeType: enumSchema(["global", "host", "host_tag"]),
    scopeId: stringOrNullSchema,
    createdAt: dateTimeSchema
  }),
  UserAccessGrantInput: object(["role"], {
    role: enumSchema(["owner", "admin", "operator", "viewer"]),
    scopeType: enumSchema(["global", "host", "host_tag"]),
    scopeId: stringOrNullSchema
  }),
  UserAccessGrantsReplaceRequest: object(["grants"], {
    grants: { ...arrayOf(schemaRef("UserAccessGrantInput")), minItems: 1, maxItems: 100 }
  }),
  AccessGrantsResponse: namedArrayResponse("grants", schemaRef("AccessGrant")),
  OidcGroupMapping: object(["id", "groupValue", "role", "scopeType", "scopeId"], {
    id: idSchema,
    groupValue: { type: "string", minLength: 1, maxLength: 255 },
    role: enumSchema(["admin", "operator", "viewer"]),
    scopeType: enumSchema(["global", "host", "host_tag"]),
    scopeId: stringOrNullSchema
  }),
  OidcGroupMappingInput: object(["groupValue", "role"], {
    groupValue: { type: "string", minLength: 1, maxLength: 255 },
    role: enumSchema(["admin", "operator", "viewer"]),
    scopeType: enumSchema(["global", "host", "host_tag"]),
    scopeId: stringOrNullSchema
  }),
  OidcProvider: object(["id", "issuerUrl", "clientId", "hasClientSecret", "audience", "groupClaim", "enabled", "allowJit", "mappings", "createdAt", "updatedAt"], {
    id: idSchema,
    issuerUrl: { type: "string", format: "uri", pattern: "^https://" },
    clientId: { type: "string" },
    hasClientSecret: { type: "boolean" },
    audience: { type: "string" },
    groupClaim: { type: "string" },
    enabled: { type: "boolean" },
    allowJit: { type: "boolean" },
    mappings: arrayOf(schemaRef("OidcGroupMapping")),
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  OidcProviderUpdateRequest: object(["issuerUrl", "clientId", "audience", "groupClaim", "enabled", "allowJit", "mappings"], {
    issuerUrl: { type: "string", format: "uri", pattern: "^https://" },
    clientId: { type: "string", minLength: 1, maxLength: 255 },
    clientSecret: { type: "string", minLength: 1, maxLength: 4096, writeOnly: true, description: "Required initially; omit on updates to retain the encrypted value." },
    audience: { type: "string", minLength: 1, maxLength: 255 },
    groupClaim: { type: "string", minLength: 1, maxLength: 255 },
    enabled: { type: "boolean" },
    allowJit: { type: "boolean" },
    mappings: { ...arrayOf(schemaRef("OidcGroupMappingInput")), maxItems: 100 }
  }),
  OidcProviderResponse: object(["provider"], { provider: { anyOf: [schemaRef("OidcProvider"), { type: "null" }] } }),
  OidcPublicStatus: object(["enabled", "issuerUrl"], { enabled: { type: "boolean" }, issuerUrl: { anyOf: [{ type: "string", format: "uri" }, { type: "null" }] } }),
  OidcTestResponse: object(["ok", "issuer"], { ok: { type: "boolean" }, issuer: { type: "string", format: "uri" } }),
  ServiceAccount: object(["id", "name", "description", "maximumRole", "active", "grants", "createdAt", "updatedAt"], {
    id: idSchema,
    name: { type: "string", minLength: 1, maxLength: 120 },
    description: stringOrNullSchema,
    maximumRole: enumSchema(["admin", "operator", "viewer"]),
    active: { type: "boolean" },
    grants: arrayOf(schemaRef("AccessGrant")),
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  ServiceAccountCreateRequest: object(["name", "maximumRole", "grants"], {
    name: { type: "string", minLength: 1, maxLength: 120 },
    description: stringOrNullSchema,
    maximumRole: enumSchema(["admin", "operator", "viewer"]),
    grants: { ...arrayOf(schemaRef("AccessGrantInput")), minItems: 1, maxItems: 100 }
  }),
  ServiceAccountUpdateRequest: object([], {
    name: { type: "string", minLength: 1, maxLength: 120 },
    description: stringOrNullSchema,
    maximumRole: enumSchema(["admin", "operator", "viewer"]),
    active: { type: "boolean" },
    grants: { ...arrayOf(schemaRef("AccessGrantInput")), minItems: 1, maxItems: 100 }
  }, true),
  ServiceAccountResponse: namedItemResponse("serviceAccount", schemaRef("ServiceAccount")),
  ServiceAccountsResponse: namedArrayResponse("serviceAccounts", schemaRef("ServiceAccount")),
  ApiTokenSummary: object(["id", "tokenId", "serviceAccountId", "name", "expiresAt", "lastUsedAt", "revokedAt", "createdAt"], {
    id: idSchema,
    tokenId: { type: "string", minLength: 8, maxLength: 64 },
    serviceAccountId: idSchema,
    name: { type: "string", minLength: 1, maxLength: 120 },
    expiresAt: dateTimeSchema,
    lastUsedAt: stringOrNullSchema,
    revokedAt: stringOrNullSchema,
    createdAt: dateTimeSchema
  }),
  ApiTokenCreateRequest: object(["serviceAccountId", "name"], {
    serviceAccountId: idSchema,
    name: { type: "string", minLength: 1, maxLength: 120 },
    expiresInDays: { type: "integer", minimum: 1, maximum: 365, default: 90 }
  }),
  ApiTokenResponse: namedItemResponse("token", schemaRef("ApiTokenSummary")),
  ApiTokensResponse: namedArrayResponse("tokens", schemaRef("ApiTokenSummary")),
  ApiTokenCreatedResponse: object(["token", "secret"], {
    token: schemaRef("ApiTokenSummary"),
    secret: {
      type: "string",
      pattern: "^cbt_[A-Za-z0-9_-]{8,64}\\.[A-Za-z0-9_-]{32,128}$",
      readOnly: true,
      description: "Shown once. ComposeBastion persists only the SHA-256 hash of the random secret."
    }
  }),
  DeploymentRun: object(["id", "stackId", "hostId", "targetKey", "sourceId", "state", "sourceRevision", "uploadedSourceDigest", "composeDigest", "environmentDigest", "imageLockDigest", "resolvedImages", "previousStackVersionId", "triggerPrincipalType", "triggerPrincipalId", "idempotencyKey", "recoveryPointId", "policy", "healthGate", "plan", "healthEvidence", "rollbackEvidence", "error", "cancellationRequestedAt", "mutationStartedAt", "completedAt", "createdAt", "updatedAt"], {
    id: idSchema,
    stackId: { anyOf: [idSchema, { type: "null" }] },
    hostId: idSchema,
    targetKey: { type: "string" },
    sourceId: { anyOf: [idSchema, { type: "null" }] },
    state: enumSchema(["planned", "awaiting_approval", "preparing", "deploying", "verifying", "succeeded", "rolling_back", "rolled_back", "failed", "rollback_failed", "cancelled"]),
    sourceRevision: stringOrNullSchema,
    uploadedSourceDigest: stringOrNullSchema,
    composeDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
    environmentDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
    imageLockDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
    resolvedImages: { type: "object", additionalProperties: { type: "string" } },
    previousStackVersionId: { anyOf: [idSchema, { type: "null" }] },
    triggerPrincipalType: enumSchema(["user", "service_account", "system"]),
    triggerPrincipalId: { anyOf: [idSchema, { type: "null" }] },
    idempotencyKey: { type: "string" },
    recoveryPointId: { anyOf: [idSchema, { type: "null" }] },
    policy: { type: "object", additionalProperties: true },
    healthGate: { type: "object", additionalProperties: true },
    plan: { type: "object", additionalProperties: true },
    healthEvidence: { type: "object", additionalProperties: true },
    rollbackEvidence: { type: "object", additionalProperties: true },
    error: stringOrNullSchema,
    cancellationRequestedAt: stringOrNullSchema,
    mutationStartedAt: stringOrNullSchema,
    completedAt: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  DeploymentRunTransition: object(["id", "fromState", "toState", "evidence", "error", "createdAt"], {
    id: idSchema,
    fromState: stringOrNullSchema,
    toState: { type: "string" },
    evidence: { type: "object", additionalProperties: true },
    error: stringOrNullSchema,
    createdAt: dateTimeSchema
  }),
  DeploymentRunPlanRequest: object(["stackId"], {
    stackId: idSchema,
    idempotencyKey: { type: "string", minLength: 1, maxLength: 255 },
    policy: { type: "object", additionalProperties: true },
    healthGate: { type: "object", additionalProperties: true }
  }),
  DeploymentRunResponse: namedItemResponse("run", schemaRef("DeploymentRun")),
  DeploymentRunsResponse: namedArrayResponse("runs", schemaRef("DeploymentRun")),
  DeploymentRunJobResponse: object(["run", "job"], {
    run: schemaRef("DeploymentRun"),
    job: schemaRef("OperationJob")
  }),
  DeploymentRunDetailResponse: object(["run", "transitions"], {
    run: schemaRef("DeploymentRun"),
    transitions: arrayOf(schemaRef("DeploymentRunTransition"))
  }),
  SetupStateResponse: object(["needsSetup"], { needsSetup: { type: "boolean" } }),
  AdminUser: object(["id", "email", "role", "isActive", "createdAt"], {
    id: idSchema,
    name: stringOrNullSchema,
    username: stringOrNullSchema,
    email: { type: "string", format: "email" },
    role: enumSchema(["owner", "admin", "operator", "viewer"]),
    isActive: { type: "boolean" },
    lastLoginAt: stringOrNullSchema,
    createdAt: dateTimeSchema
  }),
  UserResponse: namedItemResponse("user", schemaRef("AdminUser")),
  Session: object(["id", "ipAddress", "userAgent", "createdAt", "lastSeenAt", "expiresAt", "current"], {
    id: idSchema,
    ipAddress: stringOrNullSchema,
    userAgent: stringOrNullSchema,
    createdAt: dateTimeSchema,
    lastSeenAt: stringOrNullSchema,
    expiresAt: dateTimeSchema,
    current: { type: "boolean" }
  }),
  SessionsResponse: namedArrayResponse("sessions", schemaRef("Session")),
  AgentEnrollment: object(["id", "hostId", "expiresAt", "consumedAt", "revokedAt", "createdAt"], {
    id: idSchema,
    hostId: idSchema,
    hostName: { type: "string" },
    expiresAt: dateTimeSchema,
    consumedAt: stringOrNullSchema,
    revokedAt: stringOrNullSchema,
    createdAt: dateTimeSchema
  }),
  AgentEnrollmentCreateRequest: {
    oneOf: [
      object(["hostId"], { hostId: idSchema }),
      object(["name"], { name: { type: "string", minLength: 1, maxLength: 80 }, tags: arrayOf({ type: "string", maxLength: 32 }) })
    ]
  },
  AgentEnrollmentConsumeRequest: object(["token", "agentVersion"], {
    token: { type: "string", pattern: "^cbe_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{32,128}$" },
    agentVersion: { type: "string", minLength: 1, maxLength: 120 }
  }),
  AgentEnrollmentCreatedResponse: object(["enrollment", "token", "managerUrl"], {
    enrollment: schemaRef("AgentEnrollment"),
    token: { type: "string", pattern: "^cbe_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{32,128}$", writeOnly: true },
    managerUrl: { type: "string", format: "uri" }
  }),
  AgentEnrollmentConsumedResponse: object(["agentId", "hostId", "credential"], {
    agentId: idSchema,
    hostId: idSchema,
    credential: { type: "string", pattern: "^cba_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{32,128}$", writeOnly: true }
  }),
  AgentEnrollmentsResponse: namedArrayResponse("enrollments", schemaRef("AgentEnrollment")),
  OutboundAgent: object(["id", "hostId", "hostName", "status", "protocolVersion", "agentVersion", "lastHeartbeatAt", "connectedAt", "revokedAt", "createdAt", "updatedAt"], {
    id: idSchema,
    hostId: idSchema,
    hostName: { type: "string" },
    status: enumSchema(["connected", "reconnecting", "offline", "incompatible", "revoked"]),
    protocolVersion: { type: "integer", minimum: 1 },
    agentVersion: stringOrNullSchema,
    lastHeartbeatAt: stringOrNullSchema,
    connectedAt: stringOrNullSchema,
    revokedAt: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  OutboundAgentsResponse: namedArrayResponse("agents", schemaRef("OutboundAgent")),
  AgentCredentialRotationResponse: object(["agentId", "hostId", "overlapEndsAt"], {
    agentId: idSchema,
    hostId: idSchema,
    overlapEndsAt: dateTimeSchema
  }),
  OutboundAgentRevocationResponse: object(["agent"], {
    agent: object(["id", "hostId", "status"], {
      id: idSchema,
      hostId: idSchema,
      status: { const: "revoked" }
    })
  }),
  AgentProtocolEnvelope: object(["protocolVersion", "type", "messageId", "commandId", "remoteOperationId", "deadline", "commandType", "payloadDigest", "payload", "sentAt"], {
    protocolVersion: { const: 1 },
    type: enumSchema(["hello", "heartbeat", "command", "chunk", "result", "cancel", "resume"]),
    messageId: idSchema,
    commandId: idOrNullSchema,
    remoteOperationId: stringOrNullSchema,
    deadline: stringOrNullSchema,
    commandType: stringOrNullSchema,
    payloadDigest: stringOrNullSchema,
    payload: recordSchema,
    sentAt: dateTimeSchema
  }),
  DockerHost: object(["id", "name", "hostname", "port", "username", "connectionMode", "sshAuthType", "agentUrl", "dockerSocketPath", "tags", "lastStatus", "lastSeenAt", "lastError", "dockerVersion", "composeVersion", "agentVersion", "createdAt", "updatedAt"], {
    id: idSchema,
    name: { type: "string" },
    hostname: { type: "string" },
    browserAddress: stringOrNullSchema,
    port: { type: "number" },
    username: { type: "string" },
    connectionMode: enumSchema(["ssh", "agent", "outbound_agent"]),
    sshAuthType: enumSchema(["key", "password"]),
    agentUrl: stringOrNullSchema,
    dockerSocketPath: { type: "string" },
    tags: arrayOf({ type: "string" }),
    lastStatus: enumSchema(["unknown", "online", "offline", "checking"]),
    lastSeenAt: stringOrNullSchema,
    lastError: stringOrNullSchema,
    dockerVersion: stringOrNullSchema,
    composeVersion: stringOrNullSchema,
    agentVersion: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  HostsResponse: namedArrayResponse("hosts", schemaRef("DockerHost")),
  ResourceSnapshot: object(["id", "hostId", "kind", "externalId", "name", "data", "updatedAt"], {
    id: idSchema,
    hostId: idSchema,
    kind: enumSchema(["container", "image", "network", "volume"]),
    externalId: { type: "string" },
    name: { type: "string" },
    data: recordSchema,
    updatedAt: dateTimeSchema
  }),
  ResourcesResponse: namedArrayResponse("resources", schemaRef("ResourceSnapshot")),
  ImageCleanupUsage: object(["name", "state"], {
    name: { type: "string" },
    state: { type: "string" }
  }),
  ImageCleanupCandidate: object(["imageId", "reference", "repository", "tag", "size", "usedBy", "eligible", "reason"], {
    imageId: { type: "string" },
    reference: { type: "string" },
    repository: { type: "string" },
    tag: { type: "string" },
    size: { type: "string" },
    usedBy: arrayOf(schemaRef("ImageCleanupUsage")),
    eligible: { type: "boolean" },
    reason: { type: "string" }
  }),
  ImageCleanupPreviewResponse: namedArrayResponse("candidates", schemaRef("ImageCleanupCandidate")),
  HostSpecs: object(["hostId", "cpuCores", "memTotalBytes", "os", "arch", "dockerVersion", "collectedAt"], {
    hostId: idSchema,
    cpuCores: { type: "number" },
    cpuModel: { type: "string" },
    memTotalBytes: { type: "number" },
    os: { type: "string" },
    kernel: { type: "string" },
    arch: { type: "string" },
    dockerVersion: { type: "string" },
    composeVersion: { type: "string" },
    collectedAt: dateTimeSchema
  }),
  HostStats: object(["hostId", "collectedAt", "cpuPercent", "load", "memory", "swap", "disks", "network", "containers", "uptimeSeconds"], {
    hostId: idSchema,
    collectedAt: dateTimeSchema,
    cpuPercent: { type: ["number", "null"] },
    load: { anyOf: [object(["one", "five", "fifteen"], { one: { type: "number" }, five: { type: "number" }, fifteen: { type: "number" } }), { type: "null" }] },
    memory: object(["totalBytes", "usedBytes", "availableBytes"], { totalBytes: { type: "number" }, usedBytes: { type: "number" }, availableBytes: { type: "number" } }),
    swap: object(["totalBytes", "usedBytes"], { totalBytes: { type: "number" }, usedBytes: { type: "number" } }),
    disks: arrayOf(schemaRef("HostDisk")),
    network: { anyOf: [object(["rxBytesPerSec", "txBytesPerSec"], { rxBytesPerSec: { type: "number" }, txBytesPerSec: { type: "number" } }), { type: "null" }] },
    containers: { anyOf: [object(["running", "total"], { running: { type: "number" }, total: { type: "number" } }), { type: "null" }] },
    uptimeSeconds: { type: "number" }
  }),
  HostDisk: object(["mount", "totalBytes", "usedBytes", "usedPercent"], {
    mount: { type: "string" },
    totalBytes: { type: "number" },
    usedBytes: { type: "number" },
    usedPercent: { type: "number" }
  }),
  HostMetricsResponse: object(["specs", "stats"], {
    specs: schemaRef("HostSpecs"),
    stats: schemaRef("HostStats"),
    degradedReason: { type: "string" }
  }),
  FleetMetricHost: object(["hostId", "name", "online"], {
    hostId: idSchema,
    name: { type: "string" },
    online: { type: "boolean" },
    specs: schemaRef("HostSpecs"),
    stats: schemaRef("HostStats"),
    degradedReason: { type: "string" },
    error: { type: "string" }
  }),
  FleetMetricsResponse: namedArrayResponse("hosts", schemaRef("FleetMetricHost")),
  ContainerLogsResponse: object(["logs"], { logs: { type: "string" } }),
  ContainerInspectResponse: namedItemResponse("inspect", objectSchema),
  ContainerUsageResponse: namedArrayResponse("usage", recordSchema),
  DockerCommandResponse: object([], {
    stdout: { type: "string" },
    stderr: { type: "string" },
    code: { type: "number" }
  }, true),
  ImageTagsResponse: object(["image", "tags"], {
    image: { type: "string" },
    tags: arrayOf({ type: "string" })
  }),
  JobProgressStep: object(["id", "label", "status"], {
    id: { type: "string" },
    label: { type: "string" },
    status: enumSchema(["pending", "running", "completed", "failed"]),
    detail: { type: "string" }
  }),
  OperationJob: object(["id", "correlationId", "type", "status", "hostId", "payload", "result", "progress", "error", "createdBy", "createdAt", "updatedAt", "startedAt", "completedAt"], {
    id: idSchema,
    correlationId: { type: "string" },
    type: { type: "string" },
    status: enumSchema(["queued", "running", "completed", "failed", "canceled"]),
    hostId: idOrNullSchema,
    payload: recordSchema,
    result: { anyOf: [recordSchema, { type: "null" }] },
    progress: arrayOf(schemaRef("JobProgressStep")),
    sensitiveFieldsRedacted: { type: "boolean" },
    error: stringOrNullSchema,
    createdBy: idOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema,
    startedAt: stringOrNullSchema,
    completedAt: stringOrNullSchema
  }),
  DirectHostActionRequest: directHostActionRequestSchema,
  JobResponse: namedItemResponse("job", schemaRef("OperationJob")),
  HostJobResponse: object(["host", "job"], { host: schemaRef("DockerHost"), job: schemaRef("OperationJob") }),
  JobsResponse: namedArrayResponse("jobs", schemaRef("OperationJob"), {
    total: { type: "number" },
    limit: { type: "number" },
    offset: { type: "number" }
  }),
  WorkerStatusResponse: namedItemResponse("worker", object([
    "queued",
    "running",
    "lastJobCompletedAt",
    "available",
    "activeWorkers",
    "lastHeartbeatAt",
    "state"
  ], {
    queued: { type: "number" },
    running: { type: "number" },
    lastJobCompletedAt: stringOrNullSchema,
    available: { type: "boolean" },
    activeWorkers: { type: "number" },
    lastHeartbeatAt: stringOrNullSchema,
    state: enumSchema(["active", "draining", "stale", "absent"])
  }, true)),
  JobRetryResponse: object(["job", "original"], { job: schemaRef("OperationJob"), original: schemaRef("OperationJob") }),
  RuntimeVersion: object(["version", "revision", "buildDate"], {
    version: { type: "string" },
    revision: stringOrNullSchema,
    buildDate: stringOrNullSchema
  }),
  SelfUpdateConfig: object(["hostId", "workingDir", "composeFile", "versionMode", "targetVersion"], {
    hostId: idOrNullSchema,
    workingDir: { type: "string" },
    composeFile: { type: "string" },
    versionMode: enumSchema(["latest", "pinned"]),
    targetVersion: stringOrNullSchema
  }),
  SelfUpdateLatest: object(["version", "checkedAt", "error"], {
    version: stringOrNullSchema,
    checkedAt: stringOrNullSchema,
    error: stringOrNullSchema,
    htmlUrl: stringOrNullSchema
  }),
  SelfUpdateStatusResponse: object(["configured", "config", "runtime", "latest", "updateAvailable", "lastJob"], {
    configured: { type: "boolean" },
    config: schemaRef("SelfUpdateConfig"),
    runtime: schemaRef("RuntimeVersion"),
    latest: schemaRef("SelfUpdateLatest"),
    updateAvailable: { type: "boolean" },
    lastJob: { anyOf: [schemaRef("OperationJob"), { type: "null" }] }
  }),
  SelfUpdateConfigResponse: namedItemResponse("config", schemaRef("SelfUpdateConfig")),
  Backup: object(["id", "hostId", "kind", "fileName", "status", "createdAt", "metadata"], {
    id: idSchema,
    hostId: idSchema,
    kind: enumSchema(["volume", "host_path"]),
    volumeName: stringOrNullSchema,
    sourcePath: stringOrNullSchema,
    targetVolumeName: stringOrNullSchema,
    fileName: { type: "string" },
    sizeBytes: { type: ["number", "null"] },
    checksum: stringOrNullSchema,
    backupTargetId: idOrNullSchema,
    remoteObjectKey: stringOrNullSchema,
    encryption: enumSchema(["none", "app_secret"]),
    encryptionKeyId: stringOrNullSchema,
    encryptionKeyFingerprint: stringOrNullSchema,
    verifiedAt: stringOrNullSchema,
    lastDrillAt: stringOrNullSchema,
    lastDrillStatus: { type: ["string", "null"], enum: ["completed", "failed", null] },
    status: enumSchema(["queued", "running", "completed", "partial", "failed"]),
    error: stringOrNullSchema,
    createdAt: dateTimeSchema,
    completedAt: stringOrNullSchema,
    metadata: recordSchema
  }),
  BackupsResponse: namedArrayResponse("backups", schemaRef("Backup")),
  BackupHealthHost: object(["hostId", "hostName", "newestSuccessfulBackupAt", "newestSuccessfulBackupAgeMs", "scheduleIntervalMs", "staleSuccessfulBackup", "recentFailureCount", "totalSizeBytes", "neverVerifiedCount", "neverDrilledCount", "staleVerifiedCount", "staleDrilledCount", "status"], {
    hostId: idOrNullSchema,
    hostName: { type: "string" },
    newestSuccessfulBackupAt: stringOrNullSchema,
    newestSuccessfulBackupAgeMs: { type: ["number", "null"] },
    scheduleIntervalMs: { type: ["number", "null"] },
    staleSuccessfulBackup: { type: "boolean" },
    recentFailureCount: { type: "number" },
    totalSizeBytes: { type: "number" },
    neverVerifiedCount: { type: "number" },
    neverDrilledCount: { type: "number" },
    staleVerifiedCount: { type: "number" },
    staleDrilledCount: { type: "number" },
    status: enumSchema(["healthy", "warning", "critical"])
  }),
  BackupHealthAttention: object(["backupId", "hostId", "hostName", "kind", "label", "status", "severity", "reason", "recommendedAction", "createdAt", "completedAt", "ageMs"], {
    backupId: idSchema,
    hostId: idSchema,
    hostName: { type: "string" },
    kind: enumSchema(["volume", "host_path"]),
    label: { type: "string" },
    status: enumSchema(["queued", "running", "completed", "partial", "failed"]),
    severity: enumSchema(["healthy", "warning", "critical"]),
    reason: enumSchema(["failed", "partial", "never_verified", "never_drilled", "stale_verified", "stale_drilled"]),
    recommendedAction: { type: "string" },
    createdAt: dateTimeSchema,
    completedAt: stringOrNullSchema,
    ageMs: { type: ["number", "null"] }
  }),
  BackupHealthSummary: object(["windowMs", "proofStaleMs", "overall", "hosts", "attention"], {
    windowMs: { type: "number" },
    proofStaleMs: { type: "number" },
    overall: schemaRef("BackupHealthHost"),
    hosts: arrayOf(schemaRef("BackupHealthHost")),
    attention: arrayOf(schemaRef("BackupHealthAttention"))
  }),
  BackupHealthResponse: namedItemResponse("health", schemaRef("BackupHealthSummary")),
  BackupJobResponse: object(["backup", "job"], { backup: schemaRef("Backup"), job: schemaRef("OperationJob") }),
  BackupTarget: object(["id", "name", "type", "kind", "enabled", "config", "localCachePolicy", "healthStatus", "createdAt", "updatedAt"], {
    id: idSchema,
    name: { type: "string" },
    type: enumSchema(["local", "s3", "rclone"]),
    kind: enumSchema(["local", "s3", "rclone"]),
    enabled: { type: "boolean" },
    config: recordSchema,
    endpoint: stringOrNullSchema,
    region: stringOrNullSchema,
    bucket: stringOrNullSchema,
    prefix: stringOrNullSchema,
    forcePathStyle: { type: "boolean" },
    basePath: stringOrNullSchema,
    provider: { type: ["string", "null"], enum: ["smb", "drive", "onedrive", "iclouddrive", "webdav", "sftp", "custom", null] },
    rcloneProvider: { type: ["string", "null"], enum: ["smb", "drive", "onedrive", "iclouddrive", "webdav", "sftp", "custom", null] },
    remotePath: stringOrNullSchema,
    remoteName: rcloneRemoteNameOrNullSchema,
    localCachePolicy: enumSchema(["keep", "remote_only"]),
    healthStatus: enumSchema(["unknown", "healthy", "failed"]),
    healthCheckedAt: stringOrNullSchema,
    healthError: stringOrNullSchema,
    hasCredentials: { type: "boolean" },
    hasSecretAccessKey: { type: "boolean" },
    hasGenericConfig: { type: "boolean" },
    hasGenericCredentials: { type: "boolean" },
    accessKeyId: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  BackupTargetS3ConfigRequest: backupTargetS3ConfigRequestSchema,
  BackupTargetSmbConnectionRequest: backupTargetSmbConnectionRequestSchema,
  BackupTargetRcloneConfigRequest: backupTargetGenericRcloneConfigRequestSchema,
  BackupTargetLocalCreateRequest: backupTargetLocalCreateRequestSchema,
  BackupTargetS3CreateRequest: backupTargetS3CreateRequestSchema,
  BackupTargetSmbCreateFlatRequest: backupTargetSmbCreateFlatRequestSchema,
  BackupTargetSmbCreateNestedRequest: backupTargetSmbCreateNestedRequestSchema,
  BackupTargetImportedCreateFlatRequest: backupTargetImportedCreateFlatRequestSchema,
  BackupTargetImportedCreateNestedRequest: backupTargetImportedCreateNestedRequestSchema,
  BackupTargetCreateRequest: {
    anyOf: [
      schemaRef("BackupTargetLocalCreateRequest"),
      schemaRef("BackupTargetS3CreateRequest"),
      schemaRef("BackupTargetSmbCreateFlatRequest"),
      schemaRef("BackupTargetSmbCreateNestedRequest"),
      schemaRef("BackupTargetImportedCreateFlatRequest"),
      schemaRef("BackupTargetImportedCreateNestedRequest")
    ],
    description: "Creates a local, S3-compatible, supported SMB, or experimental imported-rclone target. Both the flat `type` compatibility shape and nested `kind`/`config` shape are accepted."
  },
  BackupTargetUpdateRequest: backupTargetUpdateRequestSchema,
  BackupTargetsResponse: namedArrayResponse("targets", schemaRef("BackupTarget")),
  BackupTargetResponse: namedItemResponse("target", schemaRef("BackupTarget")),
  BackupTargetTestResponse: object(["target", "ok"], {
    target: schemaRef("BackupTarget"),
    ok: { type: "boolean" },
    error: stringOrNullSchema
  }),
  RecoveryAppIdentity: recordSchema,
  RecoveryProfile: object(["id", "hostId", "appIdentity", "name", "includePaths", "excludePatterns", "restorePaths", "captureMode", "createdAt", "updatedAt"], {
    id: idSchema,
    hostId: idSchema,
    appIdentity: schemaRef("RecoveryAppIdentity"),
    name: { type: "string" },
    includePaths: arrayOf({ type: "string" }),
    excludePatterns: arrayOf({ type: "string" }),
    restorePaths: recordSchema,
    preCaptureCommand: stringOrNullSchema,
    postCaptureCommand: stringOrNullSchema,
    sensitiveFieldsRedacted: { type: "boolean" },
    captureMode: enumSchema(["hot", "stop_first"]),
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  RecoveryProfileResponse: object(["profile"], { profile: { anyOf: [schemaRef("RecoveryProfile"), { type: "null" }] } }),
  RecoveryDataMount: object(["type", "containerName", "source", "name", "destination", "readOnly", "included", "warning"], {
    type: enumSchema(["volume", "bind", "tmpfs", "compose_working_dir", "manual"]),
    containerName: stringOrNullSchema,
    source: stringOrNullSchema,
    name: stringOrNullSchema,
    destination: { type: "string" },
    readOnly: { type: "boolean" },
    included: { type: "boolean" },
    warning: stringOrNullSchema
  }),
  RecoveryAnalysis: object(["hostId", "appIdentity", "profile", "status", "recommendedCaptureMode", "dataMounts", "volumes", "bindMounts", "warnings", "blockingIssues"], {
    hostId: idSchema,
    appIdentity: schemaRef("RecoveryAppIdentity"),
    profile: { anyOf: [schemaRef("RecoveryProfile"), { type: "null" }] },
    status: enumSchema(["ready", "warning", "blocked"]),
    recommendedCaptureMode: enumSchema(["hot", "stop_first"]),
    dataMounts: arrayOf(schemaRef("RecoveryDataMount")),
    volumes: arrayOf({ type: "string" }),
    bindMounts: arrayOf({ type: "string" }),
    warnings: arrayOf({ type: "string" }),
    blockingIssues: arrayOf({ type: "string" })
  }),
  RecoveryAnalysisResponse: namedItemResponse("analysis", schemaRef("RecoveryAnalysis")),
  RecoveryReadinessReason: object(["code", "severity", "message"], {
    code: { type: "string" },
    severity: enumSchema(["info", "warning", "critical"]),
    message: { type: "string" },
    action: { type: "string" }
  }),
  RecoveryReadinessPoint: object(["id", "status", "createdAt", "completedAt", "verified", "artifactCount", "completedArtifactCount", "backupTargetId", "localUsable", "remoteUsable", "error"], {
    id: idSchema,
    status: enumSchema(["queued", "running", "completed", "partial", "failed"]),
    createdAt: dateTimeSchema,
    completedAt: stringOrNullSchema,
    verified: { type: "boolean" },
    artifactCount: { type: "number" },
    completedArtifactCount: { type: "number" },
    backupTargetId: idOrNullSchema,
    localUsable: { type: "boolean" },
    remoteUsable: { type: "boolean" },
    error: stringOrNullSchema
  }),
  RecoveryReadinessDrill: object(["lastDrillAt", "lastDrillStatus", "lastDrillError", "lastSuccessfulDrillAt", "passed"], {
    lastDrillAt: stringOrNullSchema,
    lastDrillStatus: stringOrNullSchema,
    lastDrillError: stringOrNullSchema,
    lastSuccessfulDrillAt: stringOrNullSchema,
    passed: { type: "boolean" }
  }),
  RecoveryReadinessTargetHealth: object(["targetId", "targetName", "status", "checkedAt", "error"], {
    targetId: idOrNullSchema,
    targetName: stringOrNullSchema,
    status: { type: ["string", "null"], enum: ["unknown", "healthy", "failed", null] },
    checkedAt: stringOrNullSchema,
    error: stringOrNullSchema
  }),
  RecoveryReadiness: object(["hostId", "appIdentity", "label", "status", "score", "reasons", "recommendedCaptureMode", "lastRecoveryPoint", "lastDrill", "profile", "targetHealth", "dataMounts"], {
    hostId: idSchema,
    appIdentity: schemaRef("RecoveryAppIdentity"),
    label: { type: "string" },
    status: enumSchema(["ready", "needs_profile", "risky", "blocked"]),
    score: { type: "number", minimum: 0, maximum: 100 },
    reasons: arrayOf(schemaRef("RecoveryReadinessReason")),
    recommendedCaptureMode: enumSchema(["hot", "stop_first"]),
    lastRecoveryPoint: { anyOf: [schemaRef("RecoveryReadinessPoint"), { type: "null" }] },
    lastDrill: { anyOf: [schemaRef("RecoveryReadinessDrill"), { type: "null" }] },
    profile: { anyOf: [schemaRef("RecoveryProfile"), { type: "null" }] },
    targetHealth: { anyOf: [schemaRef("RecoveryReadinessTargetHealth"), { type: "null" }] },
    dataMounts: arrayOf(schemaRef("RecoveryDataMount"))
  }),
  RecoveryReadinessListResponse: namedArrayResponse("readiness", schemaRef("RecoveryReadiness")),
  RecoveryReadinessResponse: namedItemResponse("readiness", schemaRef("RecoveryReadiness")),
  RecoveryPoint: object(["id", "hostId", "name", "appIdentity", "triggerKind", "status", "artifactCount", "completedArtifactCount", "totalBytes", "metadata", "createdAt"], {
    id: idSchema,
    hostId: idSchema,
    name: { type: "string" },
    appIdentity: recordSchema,
    triggerKind: { type: "string" },
    status: { type: "string" },
    backupTargetId: idOrNullSchema,
    legacyVolumeBackupId: idOrNullSchema,
    artifactCount: { type: "number" },
    completedArtifactCount: { type: "number" },
    totalBytes: { type: "number" },
    error: stringOrNullSchema,
    metadata: recordSchema,
    createdAt: dateTimeSchema,
    startedAt: stringOrNullSchema,
    completedAt: stringOrNullSchema,
    lastDrillAt: stringOrNullSchema,
    lastDrillStatus: stringOrNullSchema,
    lastDrillError: stringOrNullSchema,
    lastSuccessfulDrillAt: stringOrNullSchema
  }),
  RecoveryPointsResponse: namedArrayResponse("points", schemaRef("RecoveryPoint")),
  RecoveryPointJobResponse: object(["point", "job"], { point: schemaRef("RecoveryPoint"), job: schemaRef("OperationJob") }),
  RecoveryDrillResponse: object(["point", "job"], { point: schemaRef("RecoveryPoint"), job: schemaRef("OperationJob") }),
  MigrationExecutionOptions: object([], {
    stopSource: { type: "boolean", default: false },
    projectNameOverride: { type: "string", minLength: 1, maxLength: 80 },
    remapPorts: { type: "boolean", default: true },
    networkMode: { ...enumSchema(["clone", "reuse"]), default: "clone" }
  }),
  MigrationIntent: object(["strategy", "options"], {
    strategy: enumSchema(["safe_move", "warm_move", "clone"]),
    options: schemaRef("MigrationExecutionOptions")
  }),
  MigrationPlanRequest: object(["sourceHostId", "targetHostId", "sourceAppIdentity"], {
    sourceHostId: idSchema,
    targetHostId: idSchema,
    sourceAppIdentity: schemaRef("RecoveryAppIdentity"),
    createRecoveryPoint: { type: "boolean", default: true },
    strategy: { ...enumSchema(["safe_move", "warm_move", "clone"]), default: "clone" },
    options: schemaRef("MigrationExecutionOptions")
  }),
  BoundMigrationExecuteRequest: object(["planRunId"], {
    planRunId: idSchema
  }),
  LegacyMigrationExecuteRequest: object(["sourceHostId", "targetHostId", "sourceAppIdentity"], {
    sourceHostId: idSchema,
    targetHostId: idSchema,
    sourceAppIdentity: schemaRef("RecoveryAppIdentity"),
    recoveryPointId: idSchema,
    strategy: { ...enumSchema(["safe_move", "warm_move", "clone"]), default: "clone" },
    options: schemaRef("MigrationExecutionOptions")
  }),
  MigrationExecuteRequest: {
    oneOf: [schemaRef("BoundMigrationExecuteRequest"), schemaRef("LegacyMigrationExecuteRequest")]
  },
  MigrationPlan: object(["sourceHostId", "targetHostId", "sourceAppIdentity", "intent", "sourceFingerprint", "targetFingerprint", "steps", "warnings", "checks", "blockingIssues"], {
    sourceHostId: idSchema,
    targetHostId: idSchema,
    sourceAppIdentity: schemaRef("RecoveryAppIdentity"),
    intent: { anyOf: [schemaRef("MigrationIntent"), { type: "null" }] },
    sourceFingerprint: stringOrNullSchema,
    targetFingerprint: stringOrNullSchema,
    steps: arrayOf(recordSchema),
    warnings: arrayOf({ type: "string" }),
    checks: recordSchema,
    blockingIssues: arrayOf({ type: "string" })
  }, true),
  MigrationRun: object(["id", "planRunId", "sourceHostId", "targetHostId", "sourceAppIdentity", "mode", "status", "recoveryPointId", "plan", "error", "createdAt", "startedAt", "completedAt"], {
    id: idSchema,
    planRunId: idOrNullSchema,
    sourceHostId: idSchema,
    targetHostId: idSchema,
    sourceAppIdentity: schemaRef("RecoveryAppIdentity"),
    mode: enumSchema(["plan", "execute"]),
    status: enumSchema(["queued", "running", "completed", "partial", "failed"]),
    recoveryPointId: idOrNullSchema,
    plan: { anyOf: [schemaRef("MigrationPlan"), { type: "null" }] },
    error: stringOrNullSchema,
    createdAt: dateTimeSchema,
    startedAt: stringOrNullSchema,
    completedAt: stringOrNullSchema
  }),
  MigrationRunResponse: namedItemResponse("run", schemaRef("MigrationRun")),
  MigrationRunsResponse: namedArrayResponse("runs", schemaRef("MigrationRun")),
  MigrationExecuteResponse: object(["run", "job"], {
    run: schemaRef("MigrationRun"),
    job: schemaRef("OperationJob")
  }),
  AppAccessInput: object([], { preferredUrl: stringOrNullSchema, endpointId: stringOrNullSchema, protocol: { anyOf: [enumSchema(["http", "https"]), { type: "null" }] } }),
  AppEndpoint: object(["id", "address", "url", "protocol", "transport", "category", "source", "serviceName", "containerId", "containerPort", "hostPort", "verified"], {
    id: { type: "string" }, address: { type: "string" }, url: stringOrNullSchema, protocol: { anyOf: [enumSchema(["http", "https"]), { type: "null" }] }, transport: enumSchema(["tcp", "udp"]),
    category: enumSchema(["lan", "managed_domain", "loopback", "internal", "unknown"]), source: enumSchema(["published", "managed", "saved", "internal"]), serviceName: { type: "string" }, containerId: stringOrNullSchema,
    containerPort: { anyOf: [{ type: "integer" }, { type: "null" }] }, hostPort: { anyOf: [{ type: "integer" }, { type: "null" }] }, verified: { type: "boolean", enum: [false] }
  }),
  AppConnection: object(["endpoints", "primary", "settings"], { endpoints: arrayOf(schemaRef("AppEndpoint")), primary: { anyOf: [schemaRef("AppEndpoint"), { type: "null" }] }, settings: schemaRef("AppAccessInput") }),
  AppConnectionResponse: object(["connection"], { connection: schemaRef("AppConnection") }),
  AppPreferenceInput: object([], { pinned: { type: "boolean" }, opened: { type: "boolean", enum: [true] } }),
  AppPreference: object(["hostId", "accessKey", "pinned", "lastOpenedAt"], { hostId: idSchema, accessKey: { type: "string" }, pinned: { type: "boolean" }, lastOpenedAt: stringOrNullSchema }),
  AppPreferenceResponse: object(["preference"], { preference: schemaRef("AppPreference") }),
  AppPreferencesResponse: namedArrayResponse("preferences", schemaRef("AppPreference")),
  UiPreferences: object([], { layout: enumSchema(["cards", "list"]), hostScope: enumSchema(["all", "selected", "custom"]), selectedHostId: stringOrNullSchema, customHostIds: arrayOf(idSchema) }),
  UiPreferencesResponse: object(["preferences"], { preferences: schemaRef("UiPreferences") }),
  FleetResourcesResponse: object(["resources", "total", "observedAt", "nextOffset"], { resources: arrayOf(schemaRef("ResourceSnapshot")), total: { type: "integer" }, observedAt: stringOrNullSchema, nextOffset: { anyOf: [{ type: "integer" }, { type: "null" }] } }),
  FleetProblemsResponse: namedArrayResponse("operations", object(["id", "hostId", "type", "createdAt", "error"], { id: idSchema, hostId: stringOrNullSchema, type: { type: "string" }, createdAt: { type: "string" }, error: stringOrNullSchema })),
  SearchResponse: namedArrayResponse("results", objectSchema),
  AppsResponse: namedArrayResponse("apps", { ...objectSchema, properties: { accessKey: { type: "string" }, containerCount: { type: "integer" }, observedAt: stringOrNullSchema, healthIssue: stringOrNullSchema, connection: schemaRef("AppConnection") } }),
  GithubRepositoryCreateRequest: object(["name", "repositoryUrl"], {
    name: nonEmptyString(80),
    repositoryUrl: githubRepositoryUrlRequestSchema,
    branch: { type: "string", minLength: 1, maxLength: 120, default: "main" },
    composePath: { type: "string", minLength: 1, maxLength: 255, default: "docker-compose.yml" },
    projectName: composeProjectNameRequestSchema,
    env: { type: "string", default: "" },
    defaultHostId: idSchema,
    hostCloneUrl: {
      anyOf: [gitRepositoryUrlRequestSchema, { type: "string", maxLength: 0 }],
      description: "Credential-free host-side Git clone URL. Use an SSH deploy key for private repositories."
    },
    hostCloneDirectory: { type: "string", maxLength: 1024 },
    githubToken: {
      type: "string",
      maxLength: 4096,
      writeOnly: true,
      description: "Fine-grained GitHub API token stored separately with encryption; never place it in a URL."
    }
  }),
  GithubRepositoryUpdateRequest: object([], {
    name: { type: "string", minLength: 1, maxLength: 80 },
    repositoryUrl: githubRepositoryUrlRequestSchema,
    branch: { type: "string", minLength: 1, maxLength: 120 },
    composePath: { type: "string", minLength: 1, maxLength: 255 },
    projectName: composeProjectNameRequestSchema,
    env: { type: "string" },
    defaultHostId: idSchema,
    hostCloneUrl: {
      anyOf: [gitRepositoryUrlRequestSchema, { type: "string", maxLength: 0 }],
      description: "Credential-free host-side Git clone URL; send an empty string to clear it."
    },
    hostCloneDirectory: { type: "string", maxLength: 1024 },
    githubToken: { type: "string", maxLength: 4096, writeOnly: true },
    clearGithubToken: { type: "boolean", default: false }
  }),
  GithubBranchesRequest: object(["repositoryUrl"], {
    repositoryUrl: githubRepositoryUrlRequestSchema,
    githubToken: { type: "string", maxLength: 4096, writeOnly: true }
  }),
  GithubAccessCheckRequest: object(["repositoryUrl"], {
    repositoryUrl: githubRepositoryUrlRequestSchema,
    branch: { type: "string", minLength: 1, maxLength: 120, default: "main" },
    composePath: { type: "string", minLength: 1, maxLength: 255, default: "docker-compose.yml" },
    githubToken: { type: "string", maxLength: 4096, writeOnly: true }
  }),
  GithubDeployRequest: object([], {
    hostId: idSchema,
    branch: { type: "string", minLength: 1, maxLength: 120 },
    projectName: composeProjectNameRequestSchema,
    composeYaml: { type: "string", minLength: 1 },
    env: { type: "string", writeOnly: true },
    mode: { type: "string", enum: ["api", "host_clone"], default: "api" },
    hostCloneUrl: gitRepositoryUrlRequestSchema,
    hostCloneDirectory: { type: "string", minLength: 1, maxLength: 1024 }
  }),
  GithubRepository: object(["id", "name", "repositoryUrl", "owner", "repo", "branch", "composePath", "projectName", "env", "defaultHostId", "hostCloneUrl", "hostCloneDirectory", "lastDeployedAt", "lastDeployedCommitSha", "latestCommitSha", "updateCheckedAt", "updateCheckError", "hasGithubToken", "githubTokenStatus", "githubTokenCheckedAt", "githubTokenCheckError", "lastError", "createdAt", "updatedAt"], {
    id: idSchema,
    name: { type: "string" },
    repositoryUrl: {
      ...githubRepositoryUrlRequestSchema,
      description: "Canonical credential-free GitHub repository URL."
    },
    owner: { type: "string" },
    repo: { type: "string" },
    branch: { type: "string" },
    composePath: { type: "string" },
    projectName: { type: "string" },
    env: { type: "string" },
    defaultHostId: idOrNullSchema,
    hostCloneUrl: {
      anyOf: [gitRepositoryUrlRequestSchema, { type: "null" }],
      description: "Credential-free host-side clone URL."
    },
    hostCloneDirectory: stringOrNullSchema,
    lastDeployedAt: stringOrNullSchema,
    lastDeployedCommitSha: stringOrNullSchema,
    latestCommitSha: stringOrNullSchema,
    updateCheckedAt: stringOrNullSchema,
    updateCheckError: stringOrNullSchema,
    hasGithubToken: { type: "boolean" },
    githubTokenStatus: enumSchema(["none", "unchecked", "valid", "error"]),
    githubTokenCheckedAt: stringOrNullSchema,
    githubTokenCheckError: stringOrNullSchema,
    lastError: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  GithubRepositoriesResponse: namedArrayResponse("repositories", schemaRef("GithubRepository")),
  GithubRepositoryResponse: namedItemResponse("repository", schemaRef("GithubRepository")),
  DeploymentSource: object(["id", "sourceType", "name", "sourceLocator", "branch", "composePath", "workingDir", "projectName", "defaultHostId", "targetHostIds", "safeEnvironment", "hasCredential", "gitProvider", "repositoryIdentity", "refPattern", "autoDeploy", "pollingIntervalSeconds", "hasWebhookSecret", "lastPolledAt", "metadata", "lastDeployedAt", "createdAt", "updatedAt"], {
    id: idSchema,
    sourceType: enumSchema(["git", "compose_url", "compose_upload", "image"]),
    name: { type: "string" },
    sourceLocator: {
      type: "string",
      description: "Canonical source locator. Git and Compose URL locators never contain credentials, query parameters, or fragments."
    },
    branch: stringOrNullSchema,
    composePath: stringOrNullSchema,
    workingDir: stringOrNullSchema,
    projectName: { type: "string" },
    defaultHostId: idOrNullSchema,
    targetHostIds: arrayOf(idSchema),
    safeEnvironment: recordSchema,
    hasCredential: { type: "boolean" },
    gitProvider: { anyOf: [enumSchema(["github", "gitlab", "gitea"]), { type: "null" }] },
    repositoryIdentity: stringOrNullSchema,
    refPattern: stringOrNullSchema,
    autoDeploy: { type: "boolean" },
    pollingIntervalSeconds: { type: "integer", minimum: 60, maximum: 86400 },
    hasWebhookSecret: { type: "boolean" },
    lastPolledAt: stringOrNullSchema,
    metadata: recordSchema,
    lastDeployedAt: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  DeploymentSourceResponse: namedItemResponse("source", schemaRef("DeploymentSource")),
  DeploymentSourcesResponse: namedArrayResponse("sources", schemaRef("DeploymentSource")),
  DeploymentAnalysis: object(["id", "hostId", "sourceId", "sourceType", "sourceInput", "status", "env", "summary", "variables", "warnings", "blockers", "registryIssues", "expiresAt", "createdAt", "updatedAt"], {
    id: idSchema,
    hostId: idSchema,
    sourceId: idOrNullSchema,
    sourceType: enumSchema(["git", "compose_url", "compose_upload", "image"]),
    sourceInput: {
      type: "string",
      description: "Sanitized source input. Persisted Git and Compose URLs never reflect embedded credentials, queries, or fragments."
    },
    sourceLocator: {
      type: ["string", "null"],
      description: "Canonical credential-free source locator when applicable."
    },
    status: enumSchema(["queued", "analyzing", "ready", "deploying", "deployed", "failed", "expired"]),
    displayName: stringOrNullSchema,
    projectName: stringOrNullSchema,
    branch: stringOrNullSchema,
    composePath: stringOrNullSchema,
    workingDir: stringOrNullSchema,
    composeYaml: stringOrNullSchema,
    env: { type: "string" },
    summary: recordSchema,
    variables: arrayOf(recordSchema),
    warnings: arrayOf(recordSchema),
    blockers: arrayOf(recordSchema),
    registryIssues: arrayOf(recordSchema),
    error: stringOrNullSchema,
    expiresAt: dateTimeSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema,
    deployedAt: stringOrNullSchema
  }),
  DeploymentAnalysisResponse: namedItemResponse("analysis", schemaRef("DeploymentAnalysis")),
  DeploymentAnalysisJobResponse: object(["analysis", "job"], {
    analysis: schemaRef("DeploymentAnalysis"),
    job: schemaRef("OperationJob")
  }),
  DeploymentAnalysisCreateRequest: object(["hostId", "source"], {
    hostId: idSchema,
    source: {
      type: "string",
      description: "Git URL, public Compose URL, uploaded Compose text, or image reference. Git and Compose URLs reject embedded credentials, query parameters, and fragments."
    },
    sourceType: enumSchema(["git", "compose_url", "compose_upload", "image"]),
    composeYaml: { type: "string" },
    branch: { type: "string" },
    composePath: { type: "string" },
    credentialUsername: { type: "string", writeOnly: true, description: "HTTPS Git username; not supported for Compose URLs." },
    credentialSecret: { type: "string", writeOnly: true, description: "Encrypted HTTPS Git token/password; not supported for Compose URLs." },
    sourceId: idSchema,
    requestedSourceRevision: {
      type: "string",
      pattern: "^[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$",
      description: "Exact webhook-supplied Git commit to fetch and check out for immutable planning."
    }
  }, true),
  DeploymentExecuteRequest: object([], {
    displayName: { type: "string" },
    projectName: { type: "string" },
    branch: { type: "string" },
    composePath: { type: "string" },
    workingDir: { type: "string" },
    composeYaml: { type: "string" },
    env: { type: "string", writeOnly: true }
  }, true),
  DeploymentSourceUpdateRequest: object([], {
    name: { type: "string" },
    branch: stringOrNullSchema,
    composePath: stringOrNullSchema,
    workingDir: stringOrNullSchema,
    projectName: { type: "string" },
    defaultHostId: idOrNullSchema,
    safeEnvironment: recordSchema,
    credentialUsername: stringOrNullSchema,
    credentialSecret: { type: "string", writeOnly: true },
    clearCredential: { type: "boolean" },
    gitProvider: { anyOf: [enumSchema(["github", "gitlab", "gitea"]), { type: "null" }] },
    repositoryIdentity: stringOrNullSchema,
    refPattern: stringOrNullSchema,
    autoDeploy: { type: "boolean" },
    pollingIntervalSeconds: { type: "integer", minimum: 60, maximum: 86400 },
    webhookSecret: { type: "string", minLength: 16, maxLength: 4096, writeOnly: true },
    clearWebhookSecret: { type: "boolean" }
  }, true),
  DeploymentSourceCreateRequest: object(["sourceType", "name", "sourceLocator", "projectName"], {
    sourceType: enumSchema(["git", "compose_url", "compose_upload", "image"]),
    name: { type: "string" },
    sourceLocator: {
      type: "string",
      description: "Git URL, public credential-free Compose URL, uploaded Compose locator, or image reference according to sourceType."
    },
    branch: { type: "string" },
    composePath: { type: "string" },
    workingDir: { type: "string" },
    projectName: { type: "string" },
    composeYaml: { type: "string" },
    env: { type: "string", writeOnly: true },
    defaultHostId: idSchema,
    credentialUsername: { type: "string", writeOnly: true, description: "HTTPS Git username; not supported for Compose URLs." },
    credentialSecret: { type: "string", writeOnly: true, description: "Encrypted HTTPS Git token/password; not supported for Compose URLs." },
    gitProvider: enumSchema(["github", "gitlab", "gitea"]),
    repositoryIdentity: { type: "string", minLength: 1, maxLength: 500 },
    refPattern: { type: "string", minLength: 1, maxLength: 255 },
    autoDeploy: { type: "boolean", default: false },
    pollingIntervalSeconds: { type: "integer", minimum: 60, maximum: 86400, default: 300 },
    webhookSecret: { type: "string", minLength: 16, maxLength: 4096, writeOnly: true }
  }, true),
  GitWebhookDelivery: object(["id", "sourceId", "provider", "deliveryId", "commitSha", "repository", "ref", "signatureValid", "status", "deploymentAnalysisId", "deploymentRunId", "operationJobId", "error", "receivedAt", "completedAt"], {
    id: idSchema,
    sourceId: idSchema,
    provider: enumSchema(["github", "gitlab", "gitea"]),
    deliveryId: { type: "string" },
    commitSha: { type: "string", pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" },
    repository: { type: "string" },
    ref: { type: "string" },
    signatureValid: { type: "boolean" },
    status: enumSchema(["received", "accepted", "ignored", "processed", "failed"]),
    deploymentAnalysisId: idOrNullSchema,
    deploymentRunId: idOrNullSchema,
    operationJobId: idOrNullSchema,
    error: stringOrNullSchema,
    receivedAt: dateTimeSchema,
    completedAt: stringOrNullSchema
  }),
  GitWebhookDeliveriesResponse: namedArrayResponse("deliveries", schemaRef("GitWebhookDelivery")),
  GitWebhookResponse: object(["delivery", "duplicate"], {
    delivery: schemaRef("GitWebhookDelivery"),
    duplicate: { type: "boolean" }
  }),
  FleetHostSummary: object(["hostId", "name", "tags", "connectivity", "agentStatus", "versionCompatible", "resources", "healthyContainers", "unhealthyContainers", "healthyStacks", "unhealthyStacks", "imageUpdates", "recoveryReady", "activeAlerts", "latestDeploymentState", "observedAt", "stale"], {
    hostId: idSchema,
    name: { type: "string" },
    tags: arrayOf({ type: "string" }),
    connectivity: enumSchema(["online", "stale", "offline", "unknown"]),
    agentStatus: { anyOf: [enumSchema(["connected", "reconnecting", "offline", "incompatible", "revoked"]), { type: "null" }] },
    versionCompatible: { anyOf: [{ type: "boolean" }, { type: "null" }] },
    resources: { type: "object", additionalProperties: { type: "number" } },
    healthyContainers: { type: "integer", minimum: 0 },
    unhealthyContainers: { type: "integer", minimum: 0 },
    healthyStacks: { type: "integer", minimum: 0 },
    unhealthyStacks: { type: "integer", minimum: 0 },
    imageUpdates: { type: "integer", minimum: 0 },
    recoveryReady: { type: "boolean" },
    activeAlerts: { type: "integer", minimum: 0 },
    latestDeploymentState: { anyOf: [enumSchema(["planned", "awaiting_approval", "preparing", "deploying", "verifying", "succeeded", "rolling_back", "rolled_back", "failed", "rollback_failed", "cancelled"]), { type: "null" }] },
    observedAt: dateTimeSchema,
    stale: { type: "boolean" }
  }),
  FleetSummary: object(["generatedAt", "hosts", "totals"], {
    generatedAt: dateTimeSchema,
    hosts: arrayOf(schemaRef("FleetHostSummary")),
    totals: object(["hosts", "online", "stale", "offline", "activeAlerts"], {
      hosts: { type: "integer", minimum: 0 },
      online: { type: "integer", minimum: 0 },
      stale: { type: "integer", minimum: 0 },
      offline: { type: "integer", minimum: 0 },
      activeAlerts: { type: "integer", minimum: 0 }
    })
  }),
  RegistryTrustRequest: object(["registry"], {
    registry: {
      type: "string",
      description: "Validated DNS name, IPv4 address, or bracketed IPv6 address with optional port. An http(s) origin is accepted only without credentials, path, query, or fragment.",
      examples: ["registry.example.test:5000", "[2001:db8::1]:5000"]
    },
    insecure: { type: "boolean", default: true }
  }),
  RegistryTrustResponse: namedItemResponse("registryTrust", object(["registry", "insecure", "trusted", "canApply", "requiresRestart", "message"], {
    registry: { type: "string" },
    insecure: { type: "boolean" },
    trusted: { type: "boolean" },
    canApply: { type: "boolean" },
    requiresRestart: { type: "boolean" },
    message: { type: "string" }
  })),
  GithubBranchesResponse: namedArrayResponse("branches", { type: "string" }),
  GithubAccessCheck: object(["ok", "checkedAt", "repositoryPrivate", "error"], {
    ok: { type: "boolean" },
    checkedAt: dateTimeSchema,
    repositoryPrivate: { type: ["boolean", "null"] },
    error: stringOrNullSchema
  }),
  GithubAccessCheckResponse: namedItemResponse("access", schemaRef("GithubAccessCheck")),
  GithubStoredAccessCheckResponse: object(["repository", "access"], {
    repository: schemaRef("GithubRepository"),
    access: schemaRef("GithubAccessCheck")
  }),
  GithubComposePreviewResponse: object(["repository", "branch", "composeYaml", "projectName", "env"], {
    repository: schemaRef("GithubRepository"),
    branch: { type: "string" },
    composeYaml: { type: "string" },
    projectName: { type: "string" },
    env: { type: "string" }
  }),
  GithubDeployResponse: object(["job", "branch"], {
    stack: { anyOf: [objectSchema, { type: "null" }] },
    job: schemaRef("OperationJob"),
    branch: { type: "string" },
    mode: { type: "string", enum: ["api", "host_clone"] }
  }),
  ImageUpdateCheck: object(["id", "hostId", "imageReference", "status", "lastCheckedAt"], {
    id: idSchema,
    hostId: idSchema,
    imageReference: { type: "string" },
    currentDigest: stringOrNullSchema,
    remoteDigest: stringOrNullSchema,
    status: { type: "string" },
    riskNote: stringOrNullSchema,
    credentialHint: stringOrNullSchema,
    safeAction: stringOrNullSchema,
    affectedContainers: arrayOf(recordSchema),
    affectedStacks: arrayOf(recordSchema),
    severityCounts: recordSchema,
    lastCheckedAt: dateTimeSchema
  }),
  ImageUpdatesResponse: namedArrayResponse("updates", schemaRef("ImageUpdateCheck")),
  ImageUpdatePreviewResponse: namedItemResponse("preview", objectSchema),
  ImageScannerStatusResponse: namedItemResponse("status", object(["provider", "available", "guidance"], {
    provider: { type: "string" },
    effectiveProvider: stringOrNullSchema,
    available: { type: "boolean" },
    trivyVersion: stringOrNullSchema,
    error: stringOrNullSchema,
    guidance: { type: "string" }
  }, true)),
  NotificationChannel: object(["id", "name", "type", "emailTo", "webhookUrl", "enabled", "signingSecretConfigured", "createdAt", "updatedAt"], {
    id: idSchema,
    name: { type: "string" },
    type: enumSchema(["email", "webhook", "slack", "discord", "teams_workflow"]),
    emailTo: stringOrNullSchema,
    webhookUrl: stringOrNullSchema,
    enabled: { type: "boolean" },
    signingSecretConfigured: { type: "boolean" },
    signingSecret: { type: "string", writeOnly: true, description: "Returned once for a newly created generic webhook." },
    lastTestedAt: stringOrNullSchema,
    lastTestStatus: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  NotificationChannelsResponse: namedArrayResponse("channels", schemaRef("NotificationChannel")),
  NotificationChannelResponse: namedItemResponse("channel", schemaRef("NotificationChannel")),
  NotificationChannelCreateRequest: object(["name", "type"], {
    name: { type: "string", minLength: 1, maxLength: 80 },
    type: enumSchema(["email", "webhook", "slack", "discord", "teams_workflow"]),
    emailTo: { type: "string", format: "email" },
    webhookUrl: { type: "string", format: "uri" },
    signingSecret: { type: "string", minLength: 16, maxLength: 512, writeOnly: true },
    enabled: { type: "boolean", default: true }
  }),
  NotificationChannelTestResponse: object(["ok", "response"], { ok: { type: "boolean" }, response: recordSchema }),
  NotificationSubscriptionInput: object(["name", "channelId"], {
    name: { type: "string", minLength: 1, maxLength: 120 },
    channelId: idSchema,
    eventTypes: { ...arrayOf({ type: "string" }), maxItems: 64 },
    minimumSeverity: enumSchema(["info", "warning", "error", "critical"]),
    hostIds: { ...arrayOf(idSchema), maxItems: 100 },
    hostTags: { ...arrayOf({ type: "string", maxLength: 32 }), maxItems: 100 },
    enabled: { type: "boolean", default: true }
  }),
  NotificationSubscription: object(["id", "name", "channelId", "eventTypes", "minimumSeverity", "hostIds", "hostTags", "enabled", "createdAt", "updatedAt"], {
    id: idSchema,
    name: { type: "string" },
    channelId: idSchema,
    eventTypes: arrayOf({ type: "string" }),
    minimumSeverity: enumSchema(["info", "warning", "error", "critical"]),
    hostIds: arrayOf(idSchema),
    hostTags: arrayOf({ type: "string" }),
    enabled: { type: "boolean" },
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  NotificationSubscriptionResponse: namedItemResponse("subscription", schemaRef("NotificationSubscription")),
  NotificationSubscriptionsResponse: namedArrayResponse("subscriptions", schemaRef("NotificationSubscription")),
  NotificationDelivery: object(["id", "productEventId", "subscriptionId", "channelId", "provider", "eventType", "severity", "status", "attemptCount", "nextAttemptAt", "requestSummary", "responseSummary", "lastError", "deliveredAt", "createdAt", "updatedAt"], {
    id: idSchema,
    productEventId: idSchema,
    subscriptionId: idOrNullSchema,
    channelId: idSchema,
    provider: enumSchema(["email", "webhook", "slack", "discord", "teams_workflow"]),
    eventType: { type: "string" },
    severity: enumSchema(["info", "warning", "error", "critical"]),
    status: enumSchema(["pending", "delivering", "delivered", "failed"]),
    attemptCount: { type: "integer", minimum: 0, maximum: 5 },
    nextAttemptAt: dateTimeSchema,
    requestSummary: recordSchema,
    responseSummary: recordSchema,
    lastError: stringOrNullSchema,
    deliveredAt: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  NotificationDeliveriesResponse: namedArrayResponse("deliveries", schemaRef("NotificationDelivery")),
  IngressGatewayCreateRequest: object(["hostId", "name", "managementMode"], {
    hostId: idSchema,
    name: { type: "string", minLength: 1, maxLength: 120 },
    managementMode: enumSchema(["existing", "managed"]),
    networkName: { type: "string", default: "composebastion-ingress" },
    httpPort: { type: "integer", minimum: 1, maximum: 65535, default: 80 },
    httpsPort: { type: "integer", minimum: 1, maximum: 65535, default: 443 },
    acmeEmail: { type: "string", format: "email", description: "Required when managementMode is managed." }
  }),
  IngressGateway: object(["id", "hostId", "name", "provider", "managementMode", "status", "composeStackId", "config", "createdAt", "updatedAt"], {
    id: idSchema,
    hostId: idSchema,
    name: { type: "string" },
    provider: { type: "string", const: "traefik_v3" },
    managementMode: enumSchema(["existing", "managed"]),
    status: enumSchema(["pending", "ready", "warning", "failed", "disabled"]),
    composeStackId: idOrNullSchema,
    config: recordSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  IngressGatewaysResponse: namedArrayResponse("gateways", schemaRef("IngressGateway")),
  IngressGatewayMutationResponse: object(["gateway", "job"], {
    gateway: schemaRef("IngressGateway"),
    job: { anyOf: [schemaRef("OperationJob"), { type: "null" }] }
  }),
  IngressValidationEvidence: object(["checkedAt", "blockers", "warnings", "checks"], {
    checkedAt: dateTimeSchema,
    blockers: arrayOf({ type: "string" }),
    warnings: arrayOf({ type: "string" }),
    checks: recordSchema
  }),
  IngressRouteCreateRequest: object(["gatewayId", "stackId", "serviceName", "domain", "targetPort"], {
    gatewayId: idSchema,
    stackId: idSchema,
    serviceName: { type: "string", minLength: 1, maxLength: 120 },
    domain: { type: "string", pattern: "^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$" },
    path: { type: "string", pattern: "^/", default: "/" },
    targetPort: { type: "integer", minimum: 1, maximum: 65535 },
    tlsEnabled: { type: "boolean", default: true },
    certificateResolver: { type: ["string", "null"], default: "letsencrypt" }
  }),
  IngressRoute: object(["id", "gatewayId", "hostId", "stackId", "serviceName", "domain", "path", "targetPort", "tlsEnabled", "certificateResolver", "healthProbeUrl", "managedLabelKeys", "status", "validationEvidence", "createdAt", "updatedAt"], {
    id: idSchema,
    gatewayId: idSchema,
    hostId: idSchema,
    stackId: idSchema,
    serviceName: { type: "string" },
    domain: { type: "string" },
    path: { type: "string" },
    targetPort: { type: "integer" },
    tlsEnabled: { type: "boolean" },
    certificateResolver: stringOrNullSchema,
    healthProbeUrl: { anyOf: [{ type: "string", format: "uri" }, { type: "null" }] },
    managedLabelKeys: arrayOf({ type: "string" }),
    status: enumSchema(["pending", "active", "warning", "failed", "disabled"]),
    validationEvidence: schemaRef("IngressValidationEvidence"),
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  IngressRoutesResponse: namedArrayResponse("routes", schemaRef("IngressRoute")),
  IngressRouteMutationResponse: object(["route", "job"], {
    route: schemaRef("IngressRoute"),
    job: { anyOf: [schemaRef("OperationJob"), { type: "null" }] }
  }),
  AlertChannelTestEvent: object(["id", "channelId", "status", "error", "testedBy", "testedAt"], {
    id: idSchema,
    channelId: idSchema,
    status: enumSchema(["success", "failed"]),
    error: stringOrNullSchema,
    testedBy: idOrNullSchema,
    testedAt: dateTimeSchema
  }),
  AlertChannelTestResponse: object(["ok", "event"], { ok: { type: "boolean" }, event: schemaRef("AlertChannelTestEvent") }),
  AlertChannelTestHistoryResponse: namedArrayResponse("events", schemaRef("AlertChannelTestEvent")),
  AlertRule: object(["id", "name", "condition", "hostId", "containerId", "channelId", "enabled", "params", "breachingSince", "lastState", "lastCheckedAt", "lastNotifiedAt", "lastError", "createdAt", "updatedAt"], {
    id: idSchema,
    name: { type: "string" },
    condition: enumSchema(["host.offline", "container.not_running", "host.cpu", "host.memory", "host.disk", "host.swap", "host.load"]),
    hostId: idSchema,
    containerId: stringOrNullSchema,
    channelId: idSchema,
    enabled: { type: "boolean" },
    params: { anyOf: [recordSchema, { type: "null" }] },
    breachingSince: stringOrNullSchema,
    lastState: stringOrNullSchema,
    lastCheckedAt: stringOrNullSchema,
    lastNotifiedAt: stringOrNullSchema,
    lastError: stringOrNullSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  }),
  AlertRulesResponse: namedArrayResponse("rules", schemaRef("AlertRule")),
  AlertRuleResponse: namedItemResponse("rule", schemaRef("AlertRule")),
  AlertSilence: object(["id", "name", "hostId", "ruleId", "startsAt", "endsAt", "reason", "createdBy", "createdAt"], {
    id: idSchema,
    name: { type: "string" },
    hostId: idOrNullSchema,
    ruleId: idOrNullSchema,
    startsAt: dateTimeSchema,
    endsAt: dateTimeSchema,
    reason: stringOrNullSchema,
    createdBy: idOrNullSchema,
    createdAt: dateTimeSchema
  }),
  AlertSilencesResponse: namedArrayResponse("silences", schemaRef("AlertSilence")),
  AlertSilenceResponse: namedItemResponse("silence", schemaRef("AlertSilence")),
  AlertEvent: object(["id", "ruleId", "hostId", "channelId", "state", "message", "notified", "silenced", "error", "createdAt"], {
    id: idSchema,
    ruleId: idOrNullSchema,
    hostId: idOrNullSchema,
    channelId: idOrNullSchema,
    state: { type: "string" },
    message: { type: "string" },
    notified: { type: "boolean" },
    silenced: { type: "boolean" },
    error: stringOrNullSchema,
    createdAt: dateTimeSchema
  }),
  AlertHistoryResponse: namedArrayResponse("events", schemaRef("AlertEvent")),
  AuditEvent: object(["id", "principalType", "principalId", "userId", "serviceAccountId", "hostId", "action", "targetKind", "targetId", "details", "createdAt"], {
    id: idSchema,
    principalType: { anyOf: [enumSchema(["user", "service_account", "system"]), { type: "null" }] },
    principalId: idOrNullSchema,
    userId: idOrNullSchema,
    serviceAccountId: idOrNullSchema,
    hostId: idOrNullSchema,
    action: { type: "string" },
    targetKind: stringOrNullSchema,
    targetId: stringOrNullSchema,
    details: recordSchema,
    createdAt: dateTimeSchema
  }),
  AuditEventsResponse: namedArrayResponse("events", schemaRef("AuditEvent"), {
    total: { type: "number" },
    limit: { type: "number" },
    offset: { type: "number" }
  }),
  UsersResponse: namedArrayResponse("users", schemaRef("AdminUser"))
};

const response = (description: string, schema: Record<string, unknown> = { type: "object" }) => ({
  description,
  content: {
    "application/json": {
      schema
    }
  }
});

export function buildOpenApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of openApiRoutes) {
    const item = paths[route.path] ?? {};
    const successStatus = String(route.successStatus ?? 200);
    item[route.method] = {
      summary: route.summary,
      tags: route.tags,
      security: route.auth === "public"
        ? []
        : route.bearer
          ? [{ cookieSession: [] }, { bearerToken: [] }]
          : [{ cookieSession: [] }],
      ...(route.requestSchema ? {
        requestBody: {
          required: true,
          content: { "application/json": { schema: route.requestSchema } }
        }
      } : {}),
      responses: {
        [successStatus]: route.streaming
          ? { description: "Event stream" }
          : route.download
            ? { description: "File download stream" }
            : route.websocket
              ? { description: "WebSocket upgrade" }
          : response(
              successStatus === "202" ? "Accepted for asynchronous processing" : "Successful response",
              route.responseSchema ?? { type: "object" }
            ),
        "400": response("Validation failed", { $ref: "#/components/schemas/Error" }),
        "401": response("Authentication required", { $ref: "#/components/schemas/Error" }),
        "403": response("Insufficient permissions", { $ref: "#/components/schemas/Error" }),
        "404": response("Not found", { $ref: "#/components/schemas/Error" }),
        "429": response("Rate limit exceeded", { $ref: "#/components/schemas/Error" }),
        ...(route.conflict ? {
          "409": response(route.conflictDescription ?? "Conflict", { $ref: "#/components/schemas/Error" })
        } : {}),
        ...Object.fromEntries(Object.entries(route.additionalResponses ?? {}).map(([status, item]) => [
          status,
          response(item.description, item.schema)
        ]))
      }
    };
    paths[route.path] = item;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "ComposeBastion API",
      version: OPENAPI_VERSION,
      description: "ComposeBastion API contract. Stable JSON endpoints are available under /api/v1 while legacy /api routes remain compatible in V1."
    },
    servers: [{ url: "/" }],
    components: {
      securitySchemes: {
        cookieSession: {
          type: "apiKey",
          in: "cookie",
          name: "cb_session"
        },
        bearerToken: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "cbt_<token-id>.<random-secret>",
          description: "Service-account API token. It cannot authenticate browser sessions or session-management endpoints."
        }
      },
      schemas: componentSchemas
    },
    paths
  };
}

export function buildOpenApiMarkdown() {
  const lines = [
    "# ComposeBastion OpenAPI",
    "",
    "Generated from `apps/api/src/openapi/document.ts`.",
    "",
    "Stable JSON endpoints are documented under `/api/v1/*`. Existing `/api/*` endpoints remain compatibility aliases in V1.",
    "",
    "| Method | Path | Auth | Summary |",
    "|--------|------|------|---------|"
  ];
  for (const route of openApiRoutes) {
    lines.push(`| ${route.method.toUpperCase()} | \`${route.path}\` | ${route.auth}${route.bearer ? " or bearer" : ""} | ${route.summary} |`);
  }
  lines.push("");
  lines.push("## Non-JSON Contracts");
  lines.push("");
  for (const route of openApiRoutes.filter((item) => item.streaming || item.download || item.websocket)) {
    lines.push(`### ${route.method.toUpperCase()} ${route.path}`);
    lines.push("");
    lines.push(`Auth: ${route.auth}.`);
    if (route.streaming) lines.push("Transport: Server-Sent Events (`text/event-stream`).");
    if (route.download) lines.push("Transport: attachment download stream.");
    if (route.websocket) lines.push("Transport: WebSocket upgrade.");
    for (const note of route.notes ?? []) lines.push(`- ${note}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}
