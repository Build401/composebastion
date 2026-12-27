import type { OperationJob } from "@composebastion/shared";
import { unresolvedJobs } from "../../src/lib/appExperience.js";
import { containerEndpoints, resolveAppConnection, logicalAppKey } from "@composebastion/shared";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
export const packageJson = require("../../../../package.json") as { version: string };
export const fixtureNow = "2026-08-21T10:00:00.000Z";
export const fixtureNowMs = Date.parse(fixtureNow);

export const user = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Admin User",
  username: "admin",
  email: "admin@composebastion.local",
  role: "owner",
  isActive: true,
  createdAt: fixtureNow
};

export const host = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "prod-01",
  hostname: "prod-01.local",
  port: 22,
  username: "docker",
  connectionMode: "ssh",
  sshAuthType: "key",
  agentUrl: null,
  dockerSocketPath: "/var/run/docker.sock",
  tags: [],
  lastStatus: "online",
  lastSeenAt: fixtureNow,
  lastError: null,
  dockerVersion: "27.0.0",
  composeVersion: "2.29.0",
  agentVersion: null,
  createdAt: fixtureNow,
  updatedAt: fixtureNow
};

export const fileHost = {
  ...host,
  id: "23232323-2323-4323-8323-232323232323",
  name: "files-02",
  hostname: "files-02.local",
  username: "deploy"
};

export const app = {
  id: "44444444-4444-4444-8444-444444444444",
  hostId: host.id,
  hostName: host.name,
  hostHostname: host.hostname,
  name: "Web",
  source: "git",
  status: "running",
  imageReferences: ["nginx:latest"],
  ports: "8080:80",
  containerIds: ["web"],
  primaryContainerId: "web",
  stackId: "55555555-5555-4555-8555-555555555555",
  repositoryId: "12121212-3434-4567-8567-121212121212",
  repositoryUrl: "https://github.com/example/web",
  branch: "main",
  projectName: "web",
  sourceLink: null,
  update: {
    status: "update_available",
    kind: "git",
    currentVersion: "aaaaaaaaaaaa",
    availableVersion: "bbbbbbbbbbbb"
  },
  updatedAt: fixtureNow
};

export const containerResource = {
  id: "12121212-1212-4212-8212-121212121212",
  hostId: host.id,
  kind: "container",
  externalId: "web",
  name: "web",
  data: {
    ID: "web",
    Names: "web",
    Image: "nginx:latest",
    State: "running",
    Status: "Up 5 minutes",
    Ports: "0.0.0.0:8080->80/tcp",
    Size: "12MB"
  },
  updatedAt: fixtureNow
};

export const volumeResource = {
  id: "13131313-1313-4313-8313-131313131313",
  hostId: host.id,
  kind: "volume",
  externalId: "web-data",
  name: "web-data",
  data: { Name: "web-data", Driver: "local", Scope: "local" },
  updatedAt: fixtureNow
};

export const networkResource = {
  id: "14141414-1414-4414-8414-141414141414",
  hostId: host.id,
  kind: "network",
  externalId: "web-network",
  name: "web-network",
  data: { Name: "web-network", Driver: "bridge", Scope: "local" },
  updatedAt: fixtureNow
};

export const imageResource = {
  id: "24242424-2424-4424-8424-242424242424",
  hostId: host.id,
  kind: "image",
  externalId: "sha256:nginx",
  name: "nginx:latest",
  data: {
    ID: "sha256:nginx",
    Repository: "nginx",
    Tag: "latest",
    Digest: "sha256:nginx",
    CreatedSince: "2 days ago",
    Size: "80MB"
  },
  updatedAt: fixtureNow
};

export const composeStack = {
  id: "15151515-1515-4515-8515-151515151515",
  hostId: host.id,
  name: "Web stack",
  projectName: "web",
  composeYaml: "services:\n  web:\n    image: nginx:latest\n",
  env: "",
  status: "running",
  domains: [],
  tlsDesired: false,
  updatePolicyEnabled: false,
  sourceType: "ui",
  createdAt: fixtureNow,
  updatedAt: fixtureNow
};

export const composeVersion = {
  id: "25252525-2525-4525-8525-252525252525",
  stackId: composeStack.id,
  versionNumber: 1,
  composeYaml: "services:\n  web:\n    image: nginx:1.26\n",
  env: "",
  source: "ui",
  note: "Known good",
  createdBy: user.id,
  createdAt: fixtureNow
};

export const backup = {
  id: "26262626-2626-4626-8626-262626262626",
  hostId: host.id,
  kind: "volume",
  volumeName: volumeResource.name,
  sourcePath: null,
  archivePath: "/var/lib/composebastion/backups/web-data.tar.gz",
  sizeBytes: 1024,
  checksum: "a".repeat(64),
  status: "completed",
  error: null,
  encryption: "none",
  backupTargetId: null,
  remoteObjectKey: null,
  remoteStatus: null,
  remoteError: null,
  localCacheStatus: "present",
  verifiedAt: fixtureNow,
  verificationStatus: "verified",
  lastDrillAt: fixtureNow,
  lastDrillStatus: "completed",
  lastDrillError: null,
  createdBy: user.id,
  createdAt: fixtureNow,
  completedAt: fixtureNow
};

export const deploymentAnalysis = {
  id: "19191919-1919-4919-8919-191919191919",
  hostId: host.id,
  sourceId: null,
  sourceType: "git",
  sourceInput: "https://git.example.com/acme/example-app.git",
  sourceLocator: "https://git.example.com/acme/example-app.git",
  status: "ready",
  displayName: "Example App",
  projectName: "example-app",
  branch: "main",
  composePath: "docker-compose.yml",
  workingDir: "/srv/composebastion/deployments/example-app",
  composeYaml: "services:\n  app:\n    image: registry.example.com/acme/example-app:1.2.1\n    ports:\n      - 8080:8080\n",
  env: "",
  summary: {
    services: [{
      name: "app",
      image: "registry.example.com/acme/example-app:1.2.1",
      build: null,
      ports: ["8080:8080"],
      volumes: []
    }],
    composeCandidates: ["docker-compose.yml"],
    dockerfileGenerated: false,
    trackedEnvFile: false
  },
  variables: [],
  warnings: [],
  blockers: [],
  registryIssues: [],
  error: null,
  expiresAt: new Date(fixtureNowMs + 15 * 60_000).toISOString(),
  createdAt: fixtureNow,
  updatedAt: fixtureNow,
  deployedAt: null
};

export const deploymentSource = {
  id: "20202020-2020-4020-8020-202020202020",
  sourceType: "git",
  name: "Example App",
  sourceLocator: "https://git.example.com/acme/example-app.git",
  branch: "main",
  composePath: "docker-compose.yml",
  workingDir: "/srv/composebastion/deployments/example-app",
  projectName: "example-app",
  defaultHostId: host.id,
  targetHostIds: [host.id],
  safeEnvironment: {},
  hasCredential: false,
  metadata: {},
  lastDeployedAt: fixtureNow,
  createdAt: fixtureNow,
  updatedAt: fixtureNow
};

export const managedUser = {
  id: "16161616-1616-4616-8616-161616161616",
  name: "Managed Operator",
  username: "managed-operator",
  email: "managed@example.com",
  role: "operator",
  isActive: true,
  createdAt: fixtureNow
};

export const registry = {
  id: "17171717-1717-4717-8717-171717171717",
  name: "Private registry",
  url: "https://registry.example.com",
  username: "robot",
  insecure: false,
  createdAt: fixtureNow,
  updatedAt: fixtureNow
};

export const s3RecoveryTarget = {
  id: "27272727-2727-4727-8727-272727272727",
  name: "Client object storage",
  type: "s3",
  kind: "s3",
  enabled: true,
  config: {},
  endpoint: "https://s3.example.test",
  region: "eu-west-1",
  bucket: "composebastion",
  prefix: "client-a",
  forcePathStyle: true,
  basePath: null,
  provider: null,
  rcloneProvider: null,
  remotePath: null,
  remoteName: null,
  localCachePolicy: "keep",
  healthStatus: "healthy",
  healthCheckedAt: fixtureNow,
  healthError: null,
  hasCredentials: true,
  hasSecretAccessKey: true,
  hasGenericConfig: false,
  hasGenericCredentials: false,
  accessKeyId: "ACCESS-KEY",
  createdAt: fixtureNow,
  updatedAt: fixtureNow
};

export const smbRecoveryTarget = {
  ...s3RecoveryTarget,
  id: "28282828-2828-4828-8828-282828282828",
  name: "Client SMB",
  type: "rclone",
  kind: "rclone",
  endpoint: null,
  region: null,
  bucket: null,
  prefix: null,
  forcePathStyle: false,
  provider: "smb",
  rcloneProvider: "smb",
  remotePath: "backups/client-a",
  remoteName: "composebastion",
  localCachePolicy: "remote_only",
  hasSecretAccessKey: false,
  hasGenericCredentials: true,
  accessKeyId: null,
  config: {
    provider: "smb",
    smb: {
      server: "nas.internal",
      share: "backups",
      subPath: "client-a",
      domain: "WORKGROUP",
      username: "backup",
      port: 445
    }
  }
};

export const migrationPlanRun = {
  id: "18181818-1818-4818-8818-181818181818",
  planRunId: null,
  sourceHostId: host.id,
  targetHostId: fileHost.id,
  sourceAppIdentity: { kind: "stack", stackId: app.stackId, projectName: app.projectName, label: app.name },
  mode: "plan",
  status: "completed",
  recoveryPointId: null,
  plan: {
    sourceHostId: host.id,
    targetHostId: fileHost.id,
    sourceAppIdentity: { kind: "stack", stackId: app.stackId, projectName: app.projectName, label: app.name },
    intent: { strategy: "clone", options: { stopSource: false, remapPorts: true, networkMode: "clone" } },
    sourceFingerprint: "a".repeat(64),
    targetFingerprint: "b".repeat(64),
    steps: [],
    warnings: [],
    estimatedArtifacts: 3,
    estimatedVolumes: 1,
    estimatedHostFolders: 0,
    checks: {
      sourceHostAvailable: true,
      targetHostAvailable: true,
      sourceDockerAvailable: true,
      targetDockerAvailable: true,
      sourceComposeAvailable: true,
      targetComposeAvailable: true
    },
    portConflicts: [],
    volumeCollisions: [],
    nameCollisions: [],
    missingNetworks: [],
    networkConflicts: [],
    estimatedDataBytes: 1024,
    blockingIssues: []
  },
  error: null,
  createdAt: fixtureNow,
  startedAt: fixtureNow,
  completedAt: fixtureNow
};

export const recoveryPoint = {
  id: "66666666-6666-4666-8666-666666666666",
  hostId: host.id,
  name: "Web snapshot",
  appIdentity: { kind: "compose", projectName: "web", label: "Web" },
  triggerKind: "manual",
  status: "completed",
  backupTargetId: null,
  legacyVolumeBackupId: null,
  artifactCount: 1,
  completedArtifactCount: 1,
  totalBytes: 1024,
  error: null,
  metadata: {},
  createdAt: fixtureNow,
  startedAt: fixtureNow,
  completedAt: fixtureNow,
  lastDrillAt: fixtureNow,
  lastDrillStatus: "completed",
  lastDrillError: null,
  lastSuccessfulDrillAt: fixtureNow
};

export const recoveryReadiness = {
  hostId: host.id,
  appIdentity: { kind: "stack", stackId: app.stackId, projectName: "web", label: "Web" },
  label: "Web",
  status: "ready",
  score: 97,
  reasons: [],
  recommendedCaptureMode: "hot",
  lastRecoveryPoint: {
    id: recoveryPoint.id,
    status: "completed",
    createdAt: recoveryPoint.createdAt,
    completedAt: recoveryPoint.completedAt,
    verified: true,
    artifactCount: 1,
    completedArtifactCount: 1,
    backupTargetId: null,
    localUsable: true,
    remoteUsable: false,
    error: null
  },
  lastDrill: {
    lastDrillAt: recoveryPoint.lastDrillAt,
    lastDrillStatus: recoveryPoint.lastDrillStatus,
    lastDrillError: recoveryPoint.lastDrillError,
    lastSuccessfulDrillAt: recoveryPoint.lastSuccessfulDrillAt,
    passed: true
  },
  profile: null,
  targetHealth: null,
  dataMounts: [{
    type: "volume",
    containerName: "web",
    source: "/var/lib/docker/volumes/web_data/_data",
    name: "web_data",
    destination: "/data",
    readOnly: false,
    included: true,
    warning: null
  }]
};

export const recoveryProfile = {
  id: "29292929-2929-4929-8929-292929292929",
  hostId: host.id,
  appIdentity: recoveryReadiness.appIdentity,
  name: "Web recovery",
  includePaths: ["/srv/web"],
  excludePatterns: ["*.tmp"],
  restorePaths: { "/srv/web": "/srv/web-restored" },
  preCaptureCommand: null,
  postCaptureCommand: null,
  captureMode: "hot",
  createdAt: fixtureNow,
  updatedAt: fixtureNow
};

export type MockApiOptions = {
  needsSetup?: boolean;
  requiresLogin?: boolean;
  hosts?: unknown[];
  hostsReady?: Promise<void>;
  role?: "owner" | "admin" | "operator" | "viewer";
  failChannelTest?: boolean;
  appOverride?: Record<string, unknown>;
  apps?: Array<Record<string, any>>;
  containerImage?: string;
  imageTags?: string[];
  githubRepositories?: unknown[];
  resources?: unknown[];
  composeStacks?: unknown[];
  deploymentSources?: unknown[];
  deploymentAnalysis?: Record<string, unknown>;
  users?: unknown[];
  registries?: unknown[];
  jobs?: unknown[];
  selfUpdateAvailable?: boolean;
  migrationPlanRun?: unknown;
  cancelJobReady?: Promise<void>;
  containerUpdateReady?: Promise<void>;
  failContainerUpdate?: boolean;
  failUpdatePreview?: boolean;
  usageSnapshot?: Record<string, unknown>[];
  usageSnapshotFallbackReady?: Promise<void>;
  usageStreamStats?: Record<string, unknown>;
  sessions?: unknown[];
  auditEvents?: unknown[];
  auditTotal?: number;
  recoveryTargets?: unknown[];
  recoverySchedules?: unknown[];
  backups?: unknown[];
  composeVersions?: unknown[];
  channelCreateReady?: Promise<void>;
  recoveryAnalysis?: Record<string, unknown>;
  favoriteImages?: unknown[];
  catalogTemplates?: unknown[];
  failures?: Record<string, { status?: number; error: string }>;
};

const unhandledApiRequests: string[] = [];
const unexpectedPageErrors: string[] = [];
const unexpectedConsoleErrors: string[] = [];

test.beforeEach(({ page }) => {
  unhandledApiRequests.length = 0;
  unexpectedPageErrors.length = 0;
  unexpectedConsoleErrors.length = 0;
  page.on("pageerror", (error) => unexpectedPageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource: the server responded with a status of")) {
      unexpectedConsoleErrors.push(message.text());
    }
  });
});

test.afterEach(async ({ page }) => {
  // Let fire-and-forget dashboard refreshes reach the explicit route mocks
  // before the page closes, especially in WebKit where navigation settles
  // before every secondary request has been scheduled.
  await page.waitForTimeout(100);
  expect(unhandledApiRequests, "all mocked API requests must have an explicit method-aware handler").toEqual([]);
  expect(unexpectedPageErrors, "the page must not emit uncaught exceptions or unhandled rejections").toEqual([]);
  expect(unexpectedConsoleErrors, "the browser console must not emit errors").toEqual([]);
});

function allowedMockMethods(path: string): ReadonlySet<string> {
  const rules: Array<[RegExp, readonly string[]]> = [
    [/^\/api\/apps\/[^/]+\/access$/, ["PUT"]],
    [/^\/api\/me\/app-preferences$/, ["GET"]],
    [/^\/api\/me\/app-preferences\/[^/]+$/, ["PUT"]],
    [/^\/api\/me\/ui-preferences$/, ["GET", "PUT"]],
    [/^\/api\/auth\/(?:setup|login)$/, ["POST"]],
    [/^\/api\/auth\/(?:logout|logout-all)$/, ["POST"]],
    [/^\/api\/auth\/sessions\/[^/]+$/, ["DELETE"]],
    [/^\/api\/apps\/[^/]+\/(?:name|version)$/, ["PUT"]],
    [/^\/api\/alerts\/(?:channels|rules|silences)$/, ["GET", "POST"]],
    [/^\/api\/alerts\/channels\/test-history$/, ["GET"]],
    [/^\/api\/alerts\/(?:channels|rules|silences)\/[^/]+$/, ["DELETE"]],
    [/^\/api\/alerts\/channels\/[^/]+\/test$/, ["POST"]],
    [/^\/api\/config\/(?:export|import)$/, ["POST"]],
    [/^\/api\/compose\/[^/]+$/, ["PUT", "DELETE"]],
    [/^\/api\/compose\/[^/]+\/(?:deploy|stop|remove|rollback)$/, ["POST"]],
    [/^\/api\/hosts$/, ["GET", "POST"]],
    [/^\/api\/github\/repos\/[^/]+\/(?:deploy|test-host-access)$/, ["POST"]],
    [/^\/api\/deploy\/analyses$/, ["POST"]],
    [/^\/api\/deploy\/analyses\/[^/]+\/deploy$/, ["POST"]],
    [/^\/api\/deployment-runs$/, ["GET", "POST"]],
    [/^\/api\/deployment-runs\/[^/]+$/, ["GET"]],
    [/^\/api\/deployment-runs\/[^/]+\/(?:approve|cancel)$/, ["POST"]],
    [/^\/api\/deployment-sources$/, ["GET"]],
    [/^\/api\/deployment-sources\/[^/]+$/, ["PUT"]],
    [/^\/api\/deployment-sources\/[^/]+\/webhook-deliveries$/, ["GET"]],
    [/^\/api\/(?:service-accounts|api-tokens)$/, ["GET", "POST"]],
    [/^\/api\/access-grants$/, ["GET"]],
    [/^\/api\/identity\/oidc$/, ["GET", "PUT"]],
    [/^\/api\/auth\/oidc\/status$/, ["GET"]],
    [/^\/api\/service-accounts\/[^/]+$/, ["PATCH"]],
    [/^\/api\/api-tokens\/[^/]+$/, ["DELETE"]],
    [/^\/api\/(?:agents|agent-enrollments)$/, ["GET", "POST"]],
    [/^\/api\/agents\/[^/]+\/(?:rotate-credential|revoke)$/, ["POST"]],
    [/^\/api\/notification-channels$/, ["POST"]],
    [/^\/api\/notification-subscriptions$/, ["GET", "POST"]],
    [/^\/api\/notification-subscriptions\/[^/]+$/, ["DELETE"]],
    [/^\/api\/notification-deliveries$/, ["GET"]],
    [/^\/api\/notification-deliveries\/[^/]+\/retry$/, ["POST"]],
    [/^\/api\/ingress\/(?:gateways|routes)$/, ["GET", "POST"]],
    [/^\/api\/ingress\/routes\/[^/]+$/, ["DELETE"]],
    [/^\/api\/hosts\/metrics$/, ["GET"]],
    [/^\/api\/hosts\/[^/]+\/compose$/, ["GET", "POST"]],
    [/^\/api\/hosts\/[^/]+$/, ["PUT", "DELETE"]],
    [/^\/api\/hosts\/[^/]+\/actions$/, ["POST"]],
    [/^\/api\/hosts\/[^/]+\/registries\/[^/]+\/login$/, ["POST"]],
    [/^\/api\/backups$/, ["GET", "POST"]],
    [/^\/api\/backups\/health$/, ["GET"]],
    [/^\/api\/backups\/[^/]+$/, ["DELETE"]],
    [/^\/api\/backups\/[^/]+\/(?:restore|restore-host-path|verify|drill)$/, ["POST"]],
    [/^\/api\/backup-schedules$/, ["GET", "POST"]],
    [/^\/api\/backup-schedules\/[^/]+$/, ["DELETE"]],
    [/^\/api\/catalog\/templates$/, ["GET", "POST"]],
    [/^\/api\/catalog\/templates\/[^/]+$/, ["DELETE"]],
    [/^\/api\/catalog\/deploy$/, ["POST"]],
    [/^\/api\/favorite-images$/, ["GET", "POST"]],
    [/^\/api\/favorite-images\/[^/]+$/, ["DELETE"]],
    [/^\/api\/image-scans$/, ["GET", "POST"]],
    [/^\/api\/jobs\/[^/]+\/(?:cancel|retry)$/, ["POST"]],
    [/^\/api\/migrations\/(?:volume-clone|container-clone)$/, ["POST"]],
    [/^\/api\/recovery\/analyze$/, ["POST"]],
    [/^\/api\/recovery\/readiness\/analyze$/, ["POST"]],
    [/^\/api\/recovery\/points$/, ["GET", "POST"]],
    [/^\/api\/recovery\/points\/[^/]+\/drill$/, ["POST"]],
    [/^\/api\/recovery\/points\/[^/]+\/verify$/, ["POST"]],
    [/^\/api\/recovery\/restore$/, ["POST"]],
    [/^\/api\/recovery\/profiles$/, ["PUT"]],
    [/^\/api\/recovery\/profiles\/[^/]+$/, ["GET", "DELETE"]],
    [/^\/api\/recovery\/migrations\/plan$/, ["POST"]],
    [/^\/api\/recovery\/schedules$/, ["GET", "POST"]],
    [/^\/api\/recovery\/schedules\/[^/]+$/, ["DELETE"]],
    [/^\/api\/recovery\/targets$/, ["GET", "POST"]],
    [/^\/api\/recovery\/targets\/[^/]+$/, ["GET", "PATCH", "DELETE"]],
    [/^\/api\/recovery\/targets\/[^/]+\/test$/, ["POST"]],
    [/^\/api\/registries$/, ["GET", "POST"]],
    [/^\/api\/registries\/[^/]+$/, ["DELETE"]],
    [/^\/api\/self-update\/config$/, ["PUT"]],
    [/^\/api\/self-update\/(?:check|start)$/, ["POST"]],
    [/^\/api\/users$/, ["GET", "POST"]],
    [/^\/api\/users\/[^/]+$/, ["PUT", "DELETE"]]
  ];
  const matched = rules.find(([pattern]) => pattern.test(path));
  return new Set(matched?.[1] ?? ["GET"]);
}

export async function mockApi(page: Page, options: MockApiOptions = {}) {
  const requests: string[] = [];
  const requestBodies: Record<string, unknown[]> = {};
  const currentUser = { ...user, role: options.role ?? user.role };
  const hostList = options.hosts ?? [host];
  let appData = { ...app, ...(options.appOverride ?? {}) } as typeof app & Record<string, any>;
  const currentContainerResource = {
    ...containerResource,
    data: {
      ...containerResource.data,
      Image: options.containerImage ?? containerResource.data.Image
    }
  };
  let preferences: Array<Record<string, any>> = [];
  let uiPreferences = { layout: "cards", hostScope: "all", selectedHostId: null, customHostIds: [] } as Record<string, any>;
  let accessSettings = { preferredUrl: null, endpointId: null, protocol: null } as any;
  const appRows = () => (options.apps ?? [{ ...appData, branch: selectedGitRef }]).map((row) => {
    const members = (options.resources ?? [currentContainerResource]).filter((resource: any) => resource.hostId === row.hostId && row.containerIds.includes(resource.externalId)) as any[];
    const rowHost = (hostList as any[]).find((candidate) => candidate.id === row.hostId) ?? host;
    return { ...row, accessKey: row.accessKey ?? logicalAppKey(row.projectName ?? null, members[0]?.name ?? row.name, row.hostId), containerCount: members.length, observedAt: fixtureNow,
      connection: row.connection ?? resolveAppConnection(members.flatMap((resource) => containerEndpoints(rowHost, resource)), accessSettings) };
  });
  let channelTestFailed = false;
  let selectedGitRef = appData.branch;
  let deploymentFinished = false;
  let authenticated = !options.needsSetup && !options.requiresLogin;
  let usageSnapshotRequests = 0;
  const analyzedDeployment = options.deploymentAnalysis ?? deploymentAnalysis;

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const requestKey = `${request.method()} ${path}`;
    requests.push(requestKey);
    if (request.method() !== "GET" && request.postData()) {
      try {
        (requestBodies[requestKey] ??= []).push(request.postDataJSON());
      } catch {
        (requestBodies[requestKey] ??= []).push(request.postData());
      }
    }
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body)
    });

    if (!allowedMockMethods(path).has(request.method())) {
      unhandledApiRequests.push(requestKey);
      return json({ error: `Unhandled mocked API request: ${requestKey}` }, 501);
    }
    const forcedFailure = options.failures?.[requestKey];
    if (forcedFailure) {
      return json({ error: forcedFailure.error }, forcedFailure.status ?? 500);
    }

    if (path === "/api/me/app-preferences") return json({ preferences });
    if (path.startsWith("/api/me/app-preferences/") && request.method() === "PUT") {
      const row = appRows().find((row) => row.id === decodeURIComponent(path.split("/").pop()!));
      const body = request.postDataJSON();
      if (!row) return json({ error: "App not found" }, 404);
      const existing = preferences.find((item) => item.accessKey === row.accessKey && item.hostId === row.hostId);
      const preference = { hostId: row.hostId, accessKey: row.accessKey, pinned: body.pinned ?? existing?.pinned ?? false, lastOpenedAt: body.opened ? fixtureNow : existing?.lastOpenedAt ?? null };
      preferences = preferences.filter((item) => item.accessKey !== row.accessKey || item.hostId !== row.hostId).concat(preference);
      return json({ preference });
    }
    if (path === "/api/me/ui-preferences") {
      if (request.method() === "PUT") uiPreferences = request.postDataJSON();
      return json({ preferences: uiPreferences });
    }
    if (path.endsWith("/access") && path.startsWith("/api/apps/") && request.method() === "PUT") { accessSettings = request.postDataJSON(); return json({ connection: appRows()[0]?.connection }); }
    if (path === "/api/fleet/resources") {
      const ids = url.searchParams.get("hostIds")?.split(",");
      const kind = url.searchParams.get("kind");
      const rows = (options.resources ?? [currentContainerResource]).filter((row: any) => (!ids || ids.includes(row.hostId)) && (!kind || row.kind === kind));
      const offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 100);
      return json({ resources: rows.slice(offset, offset + limit), total: rows.length, nextOffset: offset + limit < rows.length ? offset + limit : null, observedAt: fixtureNow });
    }
    if (path === "/api/search") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase(), ids = url.searchParams.get("hostIds")?.split(",");
      const appResults = appRows().filter((row) => (!ids || ids.includes(row.hostId)) && [row.name, row.hostName, ...row.imageReferences, ...(row.connection?.endpoints.map((endpoint: any) => endpoint.url ?? endpoint.address) ?? [])].join(" ").toLowerCase().includes(q)).map((row) => ({ kind: "app", appId: row.id, hostId: row.hostId, label: row.name, detail: row.connection?.primary?.url ?? row.hostName, tab: "apps" }));
      const resourceTabs = { container: "containers", image: "images", network: "networks", volume: "volumes" } as Record<string, string>;
      const resourceResults = (options.resources ?? [currentContainerResource]).filter((row: any) => (!ids || ids.includes(row.hostId)) && [row.name, row.externalId].join(" ").toLowerCase().includes(q)).map((row: any) => ({ kind: "resource", resourceId: row.id, hostId: row.hostId, label: row.name, detail: row.kind, tab: resourceTabs[row.kind] }));
      const hostResults = (hostList as any[]).filter((row) => (!ids || ids.includes(row.id)) && [row.name, row.hostname].join(" ").toLowerCase().includes(q)).map((row) => ({ kind: "host", hostId: row.id, label: row.name, detail: row.hostname, tab: "hosts" }));
      return json({ results: [...appResults, ...hostResults, ...resourceResults] });
    }
    if (path === "/api/auth/setup-state") return json({ needsSetup: Boolean(options.needsSetup) });
    if (path === "/api/auth/oidc/status") return json({ enabled: false });
    if (path === "/api/auth/me") return authenticated ? json({ user: currentUser }) : json({ error: "Authentication required" }, 401);
    if (path === "/api/auth/setup" || path === "/api/auth/login") {
      authenticated = true;
      return json({ user: currentUser });
    }
    if (path === "/api/hosts" && request.method() === "POST") {
      return json({
        host,
        job: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", type: "host.check", status: "queued" }
      });
    }
    if (path === "/api/hosts") {
      if (options.hostsReady) await options.hostsReady;
      return json({ hosts: hostList });
    }
    if (path === "/api/fleet/summary") return json({
      generatedAt: fixtureNow,
      hosts: hostList.map((item: any) => ({
        hostId: item.id,
        name: item.name,
        tags: item.tags ?? [],
        connectivity: item.lastStatus === "online" ? "online" : "offline",
        agentStatus: item.connectionMode === "outbound_agent" ? "connected" : null,
        versionCompatible: true,
        resources: { containers: 1, images: 1, volumes: 1, networks: 1 },
        healthyContainers: 1,
        unhealthyContainers: 0,
        healthyStacks: 1,
        unhealthyStacks: 0,
        imageUpdates: 0,
        recoveryReady: true,
        activeAlerts: 0,
        latestDeploymentState: "succeeded",
        observedAt: fixtureNow,
        stale: false
      })),
      totals: { hosts: hostList.length, online: hostList.length, stale: 0, offline: 0, activeAlerts: 0 }
    });
    if (path === `/api/hosts/${host.id}/resources`) return json({ resources: options.resources ?? [currentContainerResource] });
    if (path === `/api/hosts/${fileHost.id}/resources`) return json({ resources: [] });
    if (path === `/api/hosts/${host.id}/containers/usage`) {
      usageSnapshotRequests += 1;
      if (usageSnapshotRequests > 1) await options.usageSnapshotFallbackReady;
      return json({
        usage: options.usageSnapshot ?? [{ ID: "web", CPUPerc: "1.2%", MemPerc: "3.4%", MemUsage: "20MiB / 512MiB" }]
      });
    }
    if (path === `/api/hosts/${fileHost.id}/containers/usage`) return json({ usage: [] });
    if (path === `/api/hosts/${host.id}/containers/usage-stream`) return route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({
        stats: options.usageStreamStats ?? {
          ID: "web",
          CPUPerc: "1.2%",
          MemPerc: "3.4%",
          MemUsage: "20MiB / 512MiB"
        }
      })}\n\n`
    });
    if (path === `/api/hosts/${fileHost.id}/containers/usage-stream`) return route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": ping\n\n"
    });
    const metricsMatch = /^\/api\/hosts\/([^/]+)\/metrics$/.exec(path);
    const metricsStreamMatch = /^\/api\/hosts\/([^/]+)\/metrics-stream$/.exec(path);
    const metricsHostId = metricsMatch?.[1] ?? metricsStreamMatch?.[1];
    if (metricsHostId && (hostList as Array<{ id: string }>).some((item) => item.id === metricsHostId)) {
      const stats = {
        hostId: metricsHostId,
        collectedAt: fixtureNow,
        cpuPercent: 12,
        load: { one: 0.42, five: 0.3, fifteen: 0.2 },
        memory: { totalBytes: 8 * 1024 * 1024 * 1024, usedBytes: 3 * 1024 * 1024 * 1024, availableBytes: 5 * 1024 * 1024 * 1024 },
        swap: { totalBytes: 0, usedBytes: 0 },
        disks: [{ mount: "/", totalBytes: 1000, usedBytes: 420, usedPercent: 42 }],
        network: null,
        containers: { running: 2, total: 3 },
        uptimeSeconds: 123456
      };
      if (metricsStreamMatch) return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ stats })}\n\n`
      });
      return json({
        specs: {
          hostId: metricsHostId,
          cpuCores: 4,
          memTotalBytes: 8 * 1024 * 1024 * 1024,
          os: "Linux",
          arch: "x86_64",
          dockerVersion: "27.0.0",
          collectedAt: fixtureNow
        },
        stats
      });
    }
    if (path === `/api/hosts/${host.id}/files`) return json({ directory: {
      path: url.searchParams.get("path") ?? "/home/docker",
      parent: null,
      entries: [{ name: "DemoApp", path: "/home/docker/DemoApp", type: "directory", size: 0, modified: "2026-06-18 10:00" }]
    } });
    if (path === `/api/hosts/${fileHost.id}/files`) return json({ directory: {
      path: url.searchParams.get("path") ?? "/home/deploy",
      parent: null,
      entries: [{ name: "OtherApp", path: "/home/deploy/OtherApp", type: "directory", size: 0, modified: "2026-06-18 10:05" }]
    } });
    if (path === `/api/hosts/${host.id}/containers/web/logs`) return json({ stdout: "server started\nready", stderr: "" });
    if (path === `/api/hosts/${host.id}/containers/web/stats`) return json({ stats: { CPUPerc: "1.2%", MemPerc: "3.4%", NetIO: "1kB / 2kB" } });
    if (path === `/api/hosts/${host.id}/containers/web/inspect`) return json({ inspect: {
      image: "nginx:latest",
      status: "running",
      restartPolicy: "unless-stopped",
      env: ["PUBLIC_URL=https://example.com", "SECRET=<redacted>"],
      mounts: [{ type: "volume", name: "web-data", destination: "/usr/share/nginx/html", readOnly: false }],
      networks: [{ name: "bridge", ipAddress: "172.17.0.2", aliases: ["web"] }],
      ports: [{ containerPort: "80", protocol: "tcp", hostIp: "0.0.0.0", hostPort: "8080" }],
      labels: { "com.composebastion.app": "web" }
    } });
    if (path === `/api/hosts/${host.id}/compose` && request.method() === "POST") return json({ stack: composeStack });
    if (path === `/api/hosts/${host.id}/compose`) return json({ stacks: options.composeStacks ?? [] });
    if (path === `/api/hosts/${fileHost.id}/compose`) return json({ stacks: [] });
    if (path === `/api/compose/${composeStack.id}/versions`) return json({ versions: options.composeVersions ?? [] });
    if (path === `/api/compose/${composeStack.id}/versions/diff`) return json({
      fromVersionNumber: 1,
      toVersionNumber: 2,
      composeChanges: [{ type: "+", line: 3, text: "image: nginx:latest" }],
      envChanged: false
    });
    if (path === "/api/hosts/metrics") return json([{
        hostId: host.id,
        name: host.name,
        online: true,
        specs: {
          hostId: host.id,
          cpuCores: 4,
          memTotalBytes: 8 * 1024 * 1024 * 1024,
          os: "Linux",
          arch: "x86_64",
          dockerVersion: "27.0.0",
          collectedAt: fixtureNow
        },
        stats: {
          hostId: host.id,
          collectedAt: fixtureNow,
          cpuPercent: 12,
          load: { one: 0.42, five: 0.3, fifteen: 0.2 },
          memory: { totalBytes: 8 * 1024 * 1024 * 1024, usedBytes: 3 * 1024 * 1024 * 1024, availableBytes: 5 * 1024 * 1024 * 1024 },
          swap: { totalBytes: 0, usedBytes: 0 },
          disks: [{ mount: "/", totalBytes: 1000, usedBytes: 420, usedPercent: 42 }],
          network: null,
          containers: { running: 2, total: 3 },
          uptimeSeconds: 123456
        }
      }]);
    if (path === "/api/backups" && request.method() === "POST") return json({
      job: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", type: "volume.backup", status: "queued" }
    });
    if (path === "/api/backups") {
      const backupRows = options.backups ?? [];
      return json({
        backups: backupRows,
        total: backupRows.length,
        limit: Number(url.searchParams.get("limit") ?? 40),
        offset: Number(url.searchParams.get("offset") ?? 0),
        hasMore: false
      });
    }
    if (path === "/api/backup-schedules" && request.method() === "POST") return json({ ok: true });
    if (path === "/api/backup-schedules") return json({ schedules: [] });
    if (path === "/api/jobs") {
      const defaultJobs = [{
        id: "33333333-3333-4333-8333-333333333333",
        correlationId: "33333333-3333-4333-8333-333333333333",
        type: "host.sync",
        status: "failed",
        hostId: host.id,
        payload: {},
        result: null,
        progress: [],
        error: "sync failed",
        createdBy: currentUser.id,
        createdAt: fixtureNow,
        updatedAt: fixtureNow,
        startedAt: fixtureNow,
        completedAt: fixtureNow
      }, {
        id: "34343434-3434-4434-8434-343434343434",
        correlationId: "34343434-3434-4434-8434-343434343434",
        type: "backup.drill",
        status: "queued",
        hostId: host.id,
        payload: {},
        result: null,
        progress: [{ id: "prepare", label: "Prepare", status: "running" }],
        error: null,
        createdBy: currentUser.id,
        createdAt: fixtureNow,
        updatedAt: fixtureNow,
        startedAt: null,
        completedAt: null
      }];
      const jobRows = options.jobs ?? defaultJobs;
      return json({
      jobs: jobRows,
      total: jobRows.length,
      limit: Number(url.searchParams.get("limit") ?? 40),
      offset: 0
    });
    }
    if (path === "/api/jobs/status") return json({ worker: {
      queued: 0,
      running: 0,
      lastJobCompletedAt: fixtureNow,
      available: true,
      activeWorkers: 1,
      lastHeartbeatAt: fixtureNow,
      state: "active"
    } });
    if (path === "/api/jobs/34343434-3434-4434-8434-343434343434/cancel" && request.method() === "POST") {
      await options.cancelJobReady;
      return json({ ok: true });
    }
    if (path === "/api/jobs/dddddddd-dddd-4ddd-8ddd-dddddddddddd") return json({
      job: {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        type: "git.cloneDeploy",
        status: "completed",
        hostId: host.id,
        payload: {},
        result: {},
        progress: [],
        error: null,
        createdBy: currentUser.id,
        createdAt: fixtureNow,
        updatedAt: fixtureNow,
        startedAt: fixtureNow,
        completedAt: fixtureNow
      }
    });
    if (path === "/api/backups/health") return json({
      health: {
        windowMs: 7 * 24 * 60 * 60 * 1000,
        proofStaleMs: 30 * 24 * 60 * 60 * 1000,
        overall: {
          hostId: null,
          hostName: "All hosts",
          status: "healthy",
          newestSuccessfulBackupAt: null,
          newestSuccessfulBackupAgeMs: null,
          scheduleIntervalMs: null,
          staleSuccessfulBackup: false,
          totalSizeBytes: 0,
          recentFailureCount: 0,
          neverVerifiedCount: 0,
          neverDrilledCount: 0,
          staleVerifiedCount: 0,
          staleDrilledCount: 0
        },
        hosts: []
      }
    });
    if (path === "/api/health/ready") return json({ ok: true, checks: { database: { ok: true }, redis: { ok: true }, backups: { ok: true }, worker: { ok: true, queued: 0, running: 0 } } });
    if (path === "/api/health") return json({ ok: true, version: packageJson.version, revision: null, buildDate: null });
    if (path === "/api/self-update") return json({
      configured: true,
      config: {
        hostId: host.id,
        workingDir: "/srv/composebastion",
        composeFile: "docker-compose.image.yml",
        versionMode: "latest",
        targetVersion: "latest"
      },
      runtime: { version: packageJson.version, revision: null, buildDate: null },
      latest: { version: options.selfUpdateAvailable ? "1.2.2" : packageJson.version, checkedAt: fixtureNow, error: null },
      updateAvailable: Boolean(options.selfUpdateAvailable),
      lastJob: null
    });
    if (path === "/api/self-update/config" && request.method() === "PUT") return json({ config: request.postDataJSON() });
    if (path === "/api/self-update/check" && request.method() === "POST") return json({
      latest: { version: "1.2.2", checkedAt: fixtureNow, error: null }
    });
    if (path === "/api/self-update/start" && request.method() === "POST") return json({
      job: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", type: "system.self_update", status: "queued" }
    });
    if (path === "/api/users" && request.method() === "POST") return json({ user: managedUser });
    if (path === "/api/users") return json({ users: options.users ?? [currentUser] });
    if (/^\/api\/users\/[^/]+$/.test(path)) return json({ ok: true, user: managedUser });
    if (path === "/api/registries" && request.method() === "POST") return json({ registry });
    if (path === "/api/registries") return json({ registries: options.registries ?? [] });
    if (/^\/api\/registries\/[^/]+$/.test(path)) return json({ ok: true });
    if (path === "/api/config/export") return json({
      backup: {
        format: "composebastion-config",
        version: 1,
        encrypted: true,
        payload: "redacted-fixture"
      }
    });
    if (path === "/api/config/import") return json({
      imported: { hosts: 1, registries: 1, repositories: 1, stacks: 1 }
    });
    if (path === "/api/favorite-images" && request.method() === "POST") return json({
      image: { id: "30303030-3030-4030-8030-303030303030", image: "nginx:latest", name: "nginx", notes: "" }
    });
    if (path === "/api/favorite-images") return json({ images: options.favoriteImages ?? [] });
    if (/^\/api\/favorite-images\/[^/]+$/.test(path)) return json({ ok: true });
    if (path === "/api/catalog/templates" && request.method() === "POST") {
      return json({ template: { ...(request.postDataJSON() as Record<string, unknown>), source: "custom" } });
    }
    if (path === "/api/catalog/templates") return json({ templates: options.catalogTemplates ?? [] });
    if (/^\/api\/catalog\/templates\/[^/]+$/.test(path) && request.method() === "DELETE") return json({ ok: true });
    if (path === "/api/catalog/external") return json({
      source: "awesome-selfhosted",
      sourceLabel: "Awesome-Selfhosted",
      sourceUrl: "https://github.com/awesome-selfhosted/awesome-selfhosted-data",
      fetchedAt: fixtureNow,
      total: 1,
      candidates: [{
        id: "awesome-selfhosted:archivebox",
        name: "ArchiveBox",
        description: "Self-hosted web archive.",
        category: "utility",
        source: "awesome-selfhosted",
        sourceLabel: "Awesome-Selfhosted",
        websiteUrl: "https://archivebox.io/",
        docsUrl: "https://archivebox.io/",
        sourceCodeUrl: "https://github.com/ArchiveBox/ArchiveBox",
        demoUrl: null,
        licenses: ["MIT"],
        platforms: ["Docker"],
        tags: ["Archiving and Digital Preservation (DP)"],
        stargazersCount: 27000,
        updatedAt: "2026-06-01",
        latestRelease: { tag: "v0.9.6", publishedAt: "2026-05-01" },
        archived: false,
        importTemplate: {
          id: "awesome-archivebox",
          name: "ArchiveBox",
          description: "Self-hosted web archive.",
          category: "utility",
          composeYaml: "services:\n  app:\n    image: replace-with-official-image:latest",
          defaultEnv: { APP_PORT: "8080" },
          suggestedVolumes: ["archivebox_data"],
          suggestedPorts: ["8080:8080"],
          docsUrl: "https://archivebox.io/"
        }
      }]
    });
    if (path === "/api/github/repos") return json({ repositories: options.githubRepositories ?? [] });
    if (path === "/api/deployment-sources") {
      return json({ sources: deploymentFinished ? [deploymentSource] : (options.deploymentSources ?? []) });
    }
    if (/^\/api\/deployment-sources\/[^/]+\/webhook-deliveries$/.test(path)) return json({ deliveries: [] });
    if (path === "/api/deployment-runs") return json({ runs: [] });
    if (path === "/api/service-accounts") return json({ serviceAccounts: [] });
    if (path === "/api/api-tokens") return json({ tokens: [] });
    if (path === "/api/access-grants") return json({ grants: [] });
    if (path === "/api/identity/oidc") return json({ provider: null });
    if (path === "/api/agents") return json({ agents: [] });
    if (path === "/api/agent-enrollments") return json({ enrollments: [] });
    if (path === "/api/notification-subscriptions") return json({ subscriptions: [] });
    if (path === "/api/notification-deliveries") return json({ deliveries: [] });
    if (path === "/api/notification-channels" && request.method() === "POST") {
      await options.channelCreateReady;
      const payload = request.postDataJSON() as Record<string, unknown>;
      return json({ channel: {
        id: "76767676-7676-4767-8767-767676767676",
        ...payload,
        signingSecret: payload.type === "webhook" ? "qualification-signing-secret" : undefined,
        createdAt: fixtureNow,
        updatedAt: fixtureNow
      } });
    }
    if (path === "/api/ingress/gateways") return json({ gateways: [] });
    if (path === "/api/ingress/routes") return json({ routes: [] });
    if (path === "/api/deploy/analyses" && request.method() === "POST") {
      return json({
        analysis: analyzedDeployment,
        job: {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          type: "deploy.analyze",
          status: "queued"
        }
      });
    }
    if (path === `/api/deploy/analyses/${analyzedDeployment.id}`) {
      return json({
        analysis: deploymentFinished
          ? { ...analyzedDeployment, status: "deployed", sourceId: deploymentSource.id, deployedAt: fixtureNow }
          : analyzedDeployment
      });
    }
    if (path === `/api/deploy/analyses/${analyzedDeployment.id}/deploy` && request.method() === "POST") {
      deploymentFinished = true;
      return json({
        analysis: { ...analyzedDeployment, status: "deployed", sourceId: deploymentSource.id, deployedAt: fixtureNow },
        job: {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          type: "deploy.execute",
          status: "queued"
        }
      });
    }
    if (path === "/api/fleet/problems") return json({ operations: unresolvedJobs(options.jobs ?? [{ id: "33333333-3333-4333-8333-333333333333", type: "host.sync", status: "failed", hostId: host.id, payload: {}, error: "sync failed", createdAt: fixtureNow } as OperationJob]).filter((operation) => !operation.hostId || !url.searchParams.get("hostIds") || url.searchParams.get("hostIds")!.split(",").includes(operation.hostId)) });
    if (path === "/api/apps") return json({ apps: appRows() });
    if (path === `/api/apps/${appData.id}/name` && request.method() === "PUT") {
      appData = { ...appData, name: (request.postDataJSON() as { name?: string }).name ?? appData.name };
      return json({ app: appData });
    }
    if (path === `/api/apps/${appData.id}/versions`) return json({
      versions: {
        repositoryUrl: appData.repositoryUrl,
        selectedRef: selectedGitRef,
        currentCommitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        options: [
          {
            kind: "branch",
            name: "main",
            ref: "main",
            label: "main",
            commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            publishedAt: null,
            htmlUrl: null,
            selected: selectedGitRef === "main",
            deployed: true,
            updateAvailable: false
          },
          {
            kind: "branch",
            name: "dev",
            ref: "dev",
            label: "dev",
            commitSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            publishedAt: null,
            htmlUrl: null,
            selected: selectedGitRef === "dev",
            deployed: false,
            updateAvailable: true
          },
          {
            kind: "release",
            name: "Version 1.1",
            ref: "v1.1.0",
            label: "Version 1.1",
            commitSha: "cccccccccccccccccccccccccccccccccccccccc",
            publishedAt: fixtureNow,
            htmlUrl: "https://github.com/example/web/releases/tag/v1.1.0",
            selected: selectedGitRef === "v1.1.0",
            deployed: false,
            updateAvailable: true
          }
        ]
      }
    });
    if (path === `/api/apps/${appData.id}/version` && request.method() === "PUT") {
      selectedGitRef = (request.postDataJSON() as { ref?: string }).ref ?? selectedGitRef;
      return json({ app: { ...appData, branch: selectedGitRef } });
    }
    if (path === `/api/compose/${composeStack.id}` && request.method() === "PUT") {
      return json({ stack: { ...composeStack, ...(request.postDataJSON() as Record<string, unknown>) } });
    }
    if (path === "/api/auth/sessions") return json({ sessions: options.sessions ?? [{
      id: "abababab-abab-4bab-8bab-abababababab",
      ipAddress: "127.0.0.1",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      createdAt: fixtureNow,
      lastSeenAt: fixtureNow,
      expiresAt: new Date(fixtureNowMs + 86_400_000).toISOString(),
      current: true
    }] });
    if (/^\/api\/auth\/sessions\/[^/]+$/.test(path)) return json({ ok: true });
    if (path === "/api/auth/logout-all") return json({ ok: true });
    if (path === "/api/alerts/channels" && request.method() === "POST") {
      await options.channelCreateReady;
      return json({ ok: true });
    }
    if (path === "/api/alerts/channels") return json({ channels: [{
      id: "77777777-7777-4777-8777-777777777777",
      name: "Ops email",
      type: "email",
      emailTo: "ops@example.com",
      webhookUrl: null,
      enabled: true,
      createdAt: fixtureNow,
      updatedAt: fixtureNow
    }] });
    if (path === "/api/alerts/rules") return json({ rules: [{
      id: "88888888-8888-4888-8888-888888888888",
      name: "CPU sustained",
      condition: "host.cpu",
      hostId: host.id,
      containerId: null,
      channelId: "77777777-7777-4777-8777-777777777777",
      enabled: true,
      params: { comparator: "gte", threshold: 85, durationSeconds: 300 },
      breachingSince: null,
      lastState: "ok",
      lastCheckedAt: fixtureNow,
      lastNotifiedAt: null,
      lastError: null,
      createdAt: fixtureNow,
      updatedAt: fixtureNow
    }] });
    if (path === "/api/alerts/silences") return json({ silences: [{
      id: "99999999-9999-4999-8999-999999999999",
      name: "Maintenance",
      hostId: host.id,
      ruleId: null,
      startsAt: fixtureNow,
      endsAt: new Date(fixtureNowMs + 3_600_000).toISOString(),
      reason: "patch window",
      createdBy: currentUser.id,
      createdAt: fixtureNow
    }] });
    if (path === "/api/alerts/history") return json({ events: [{
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      ruleId: "88888888-8888-4888-8888-888888888888",
      hostId: host.id,
      channelId: "77777777-7777-4777-8777-777777777777",
      state: "ok",
      message: "CPU recovered",
      notified: true,
      silenced: false,
      error: null,
      createdAt: fixtureNow
    }] });
    if (path === "/api/alerts/channels/77777777-7777-4777-8777-777777777777/test-history") return json({ events: [{
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      channelId: "77777777-7777-4777-8777-777777777777",
      status: "success",
      error: null,
      testedBy: currentUser.id,
      testedAt: fixtureNow
    }] });
    if (path === "/api/alerts/channels/test-history") return json({ events: [channelTestFailed ? {
      id: "edededed-eded-4ded-8ded-edededededed",
      channelId: "77777777-7777-4777-8777-777777777777",
      status: "failed",
      error: "Webhook failed with 500",
      testedBy: currentUser.id,
      testedAt: fixtureNow
    } : {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      channelId: "77777777-7777-4777-8777-777777777777",
      status: "success",
      error: null,
      testedBy: currentUser.id,
      testedAt: fixtureNow
    }] });
    if (path === "/api/alerts/channels/77777777-7777-4777-8777-777777777777/test" && request.method() === "POST") {
      if (options.failChannelTest) {
        channelTestFailed = true;
        return json({ error: "Webhook failed with 500" }, 500);
      }
      return json({
        ok: true,
        event: {
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          channelId: "77777777-7777-4777-8777-777777777777",
          status: "success",
          error: null,
          testedBy: currentUser.id,
          testedAt: fixtureNow
        }
      });
    }
    if (/^\/api\/alerts\/(?:channels|rules|silences)\/[^/]+$/.test(path) && request.method() === "DELETE") {
      return json({ ok: true });
    }
    if (path === "/api/image-updates") return json({ updates: [{
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      hostId: host.id,
      imageReference: "nginx:latest",
      currentDigest: "sha256:local",
      remoteDigest: "sha256:remote",
      status: "update_available",
      riskNote: "Mutable tag",
      affectedContainers: [{ id: "web", name: "web" }],
      affectedStacks: [{ id: appData.stackId, name: "Web" }],
      lastCheckedAt: fixtureNow,
      severityCounts: { critical: 0, high: 1, medium: 0, low: 0 }
    }] });
    if (path === "/api/image-scanner/status") return json({ status: {
      provider: "auto",
      effectiveProvider: "trivy",
      available: true,
      trivyVersion: "0.58.0",
      error: null,
      guidance: "Scanner ready."
    } });
    if (path === "/api/image-scans" && request.method() === "POST") return json({ ok: true });
    if (path === "/api/image-scans") return json({ scans: [] });
    if (path === `/api/hosts/${host.id}/image-cleanup`) return json({ candidates: [{
      imageId: "sha256:unused",
      reference: "nginx:old",
      repository: "nginx",
      tag: "old",
      size: "80.4MB",
      usedBy: [],
      eligible: true,
      reason: "unused tagged image"
    }, {
      imageId: "sha256:held",
      reference: "ghcr.io/composebastion-admin/demo-app:old",
      repository: "ghcr.io/composebastion-admin/demo-app",
      tag: "old",
      size: "560MB",
      usedBy: [{ id: "demoapp-old", name: "demoapp-old", state: "exited" }],
      eligible: false,
      reason: "held by stopped container demoapp-old"
    }] });
    if (path === "/api/image-tags") return json({ image: url.searchParams.get("image"), tags: options.imageTags ?? ["latest", "main", "beta", "dev", "v0.9.7", "v0.9.6"] });
    if (path === "/api/image-updates/preview") {
      if (options.failUpdatePreview) {
        return json({ error: "Update preview failed intentionally" }, 500);
      }
      return json({ preview: {
      hostId: host.id,
      imageReference: "nginx:latest",
      status: "update_available",
      currentDigest: "sha256:local",
      remoteDigest: "sha256:remote",
      riskNote: "Mutable tag",
      credentialHint: null,
      safeAction: "update_container",
      affectedContainers: [{ id: "web", name: "web" }],
      affectedStacks: [{ id: appData.stackId, name: "Web" }],
      severityCounts: { critical: 0, high: 1, medium: 0, low: 0 }
      } });
    }
    if (path === `/api/hosts/${host.id}/actions` && request.method() === "POST") {
      const payload = request.postDataJSON() as { type?: string } | null;
      if (payload?.type === "container.update") {
        await options.containerUpdateReady;
        if (options.failContainerUpdate) return json({ error: "Container update failed intentionally" }, 500);
        return json({ ok: true, job: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "queued" } });
      }
      return json({ ok: true, job: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "queued" } });
    }
    if (path === "/api/recovery/analyze") return json({
      analysis: options.recoveryAnalysis ?? {
        ...recoveryReadiness,
        status: "ready",
        recommendedCaptureMode: "hot",
        warnings: [],
        blockers: []
      }
    });
    if (path === "/api/recovery/readiness") return json({ readiness: [recoveryReadiness] });
    if (path === "/api/recovery/readiness/analyze") return json({ readiness: recoveryReadiness });
    if (path === "/api/recovery/points" && request.method() === "POST") return json({ point: recoveryPoint });
    if (path === "/api/recovery/points") return json({ points: [recoveryPoint] });
    if (path === "/api/recovery/profiles" && request.method() === "PUT") return json({ profile: recoveryProfile });
    if (/^\/api\/recovery\/profiles\/[^/]+$/.test(path)) return json({ ok: true });
    if (path === "/api/recovery/targets" && request.method() === "POST") return json({ target: s3RecoveryTarget });
    if (path === "/api/recovery/targets") return json({ targets: options.recoveryTargets ?? [] });
    if (/^\/api\/recovery\/targets\/[^/]+\/test$/.test(path)) return json({ ok: true });
    if (/^\/api\/recovery\/targets\/[^/]+$/.test(path)) return json({ ok: true });
    if (path === "/api/recovery/schedules") return json({ schedules: options.recoverySchedules ?? [{
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      hostId: host.id,
      name: "Nightly Web",
      appIdentity: { kind: "compose", projectName: "web", label: "Web" },
      backupTargetId: null,
      intervalMs: 24 * 60 * 60 * 1000,
      retentionCount: 7,
      nextRunAt: new Date(fixtureNowMs + 3_600_000).toISOString(),
      lastRunAt: null,
      enabled: true,
      captureMode: "hot",
      createdBy: currentUser.id,
      createdAt: fixtureNow,
      updatedAt: fixtureNow,
      lastDrillAt: fixtureNow,
      lastDrillStatus: "completed",
      lastDrillError: null,
      lastSuccessfulDrillAt: fixtureNow
    }] });
    if (/^\/api\/recovery\/schedules\/[^/]+$/.test(path)) return json({ ok: true });
    if (path === "/api/recovery/migrations") return json({ runs: [] });
    if (path === "/api/recovery/migrations/plan" && request.method() === "POST") {
      return json({ run: options.migrationPlanRun ?? migrationPlanRun });
    }
    if (path === "/api/recovery/restore" && request.method() === "POST") {
      return json({ job: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", type: "recovery.restore", status: "queued" } });
    }
    if (path === "/api/audit") return json({
      events: options.auditEvents ?? [{
        id: "f1f1f1f1-f1f1-41f1-81f1-f1f1f1f1f1f1",
        userId: currentUser.id,
        hostId: host.id,
        action: "registry.login",
        targetKind: "registry",
        targetId: registry.id,
        details: { username: "[redacted]", password: "[redacted]" },
        createdAt: fixtureNow
      }],
      total: options.auditTotal ?? 1,
      limit: Number(url.searchParams.get("limit") ?? 50),
      offset: Number(url.searchParams.get("offset") ?? 0)
    });
    if (/^\/api\/hosts\/[^/]+$/.test(path)) return json({ ok: true, host });
    if (/^\/api\/compose\/[^/]+$/.test(path) && request.method() === "DELETE") return json({ ok: true });
    if (/^\/api\/backups\/[^/]+$/.test(path) && request.method() === "DELETE") return json({ ok: true });
    if (/^\/api\/backup-schedules\/[^/]+$/.test(path) && request.method() === "DELETE") return json({ ok: true });
    if (request.method() === "POST") return json({ ok: true, job: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "queued" } });
    unhandledApiRequests.push(requestKey);
    return json({ error: `Unhandled mocked API request: ${requestKey}` }, 501);
  });

  return { requests, requestBodies, unhandledApiRequests };
}

export async function gotoApp(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
}
