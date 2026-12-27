import { createHash } from "node:crypto";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { parse as parseYaml } from "yaml";
import { v4 as uuid } from "uuid";
import {
  deploymentHealthGateSchema,
  deploymentPolicySchema,
  deploymentRunSchema,
  partialWithoutDefaults,
  type AuthPrincipal,
  type DeploymentHealthGate,
  type DeploymentRun,
  type DeploymentRunState
} from "@composebastion/shared";
import { z } from "zod";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db/pool.js";
import { hostScopeSql } from "./authorization.js";
import { activeIngressHealthProbe } from "./ingress.js";
import { buildComposeImageLock } from "./composeImageLock.js";
import { inspectServiceImagesFromCompose } from "./composeImages.js";
import { executeDockerAction, runDocker } from "./docker.js";
import { findRegistryAuthForReference } from "./imageUpdates.js";
import {
  enqueueJobInTransaction,
  notifyJobQueued,
  type JobExecutionFence
} from "./jobs.js";
import { fetchRegistryManifestDigests, parseImageReference } from "./registryManifest.js";
import { createRecoveryPoint, runRecoveryCreate } from "./recoveryCenter.js";
import { emitProductEvent } from "./productEvents.js";
import { decryptSecret } from "./crypto.js";
import { analyzeDeployment, executeDeployment, restoreGitDeploymentRevision } from "./deployments.js";

const planDeploymentRunSchema = z.object({
  stackId: z.string().uuid(),
  idempotencyKey: z.string().trim().min(1).max(255).optional(),
  policy: partialWithoutDefaults(deploymentPolicySchema).optional(),
  healthGate: partialWithoutDefaults(deploymentHealthGateSchema).optional()
});

const activeStates: DeploymentRunState[] = [
  "planned",
  "awaiting_approval",
  "preparing",
  "deploying",
  "verifying",
  "rolling_back"
];

const terminalStates: DeploymentRunState[] = [
  "succeeded",
  "rolled_back",
  "failed",
  "rollback_failed",
  "cancelled"
];

export type DeploymentActor =
  | { id: string; type: "user" | "service_account" }
  | { id: null; type: "system" };

function digest(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function iso(value: Date | string | null | undefined) {
  return value ? new Date(value).toISOString() : null;
}

function mapDeploymentRun(row: any): DeploymentRun {
  return deploymentRunSchema.parse({
    id: row.id,
    stackId: row.stack_id,
    hostId: row.host_id,
    targetKey: row.target_key,
    sourceId: row.source_id,
    state: row.state,
    sourceRevision: row.source_revision,
    uploadedSourceDigest: row.uploaded_source_digest,
    composeDigest: row.compose_digest,
    environmentDigest: row.environment_digest,
    imageLockDigest: row.image_lock_digest,
    resolvedImages: row.resolved_images ?? {},
    previousStackVersionId: row.previous_stack_version_id,
    triggerPrincipalType: row.trigger_principal_type,
    triggerPrincipalId: row.trigger_principal_id,
    idempotencyKey: row.idempotency_key,
    recoveryPointId: row.recovery_point_id,
    policy: row.policy ?? {},
    healthGate: row.health_gate ?? {},
    plan: row.plan ?? {},
    healthEvidence: row.health_evidence ?? {},
    rollbackEvidence: row.rollback_evidence ?? {},
    error: row.error,
    cancellationRequestedAt: iso(row.cancellation_requested_at),
    mutationStartedAt: iso(row.mutation_started_at),
    completedAt: iso(row.completed_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  });
}

function repositoryWithoutTag(imageReference: string) {
  const withoutDigest = imageReference.split("@", 1)[0]!;
  const slash = withoutDigest.lastIndexOf("/");
  const colon = withoutDigest.lastIndexOf(":");
  return colon > slash ? withoutDigest.slice(0, colon) : withoutDigest;
}

function lockedReference(imageReference: string, imageDigest: string) {
  return `${repositoryWithoutTag(imageReference)}@sha256:${imageDigest.replace(/^sha256:/, "")}`;
}

async function resolveImagePlan(
  hostId: string,
  composeYaml: string,
  environment: string
) {
  const inspection = inspectServiceImagesFromCompose(composeYaml, environment);
  if (inspection.unresolved) {
    throw Object.assign(new Error("Resolve every image environment variable before creating a Safe Deploy plan."), { statusCode: 409 });
  }
  if (inspection.services.length === 0) {
    throw Object.assign(new Error("The stack has no registry-backed service images to pin."), { statusCode: 409 });
  }

  const references = [...new Set(inspection.services.map((service) => service.image))];
  const imageOverrides = await resolveCandidateImageOverrides(inspection.services);
  const previousImageOverrides = await resolveCurrentImageOverrides(hostId, composeYaml, environment);
  return { imageOverrides, previousImageOverrides };
}

async function resolveCandidateImageOverrides(
  services: Array<{ service: string; image: string }>
) {
  const references = [...new Set(services.map((service) => service.image))];
  const candidateByReference = new Map<string, string>();
  for (const reference of references) {
    const parsed = parseImageReference(reference);
    const auth = await findRegistryAuthForReference(reference);
    const resolution = parsed.digest
      ? { digest: parsed.digest }
      : await fetchRegistryManifestDigests(reference, auth
        ? {
            username: auth.username,
            password: auth.password,
            insecure: auth.insecure,
            trustedOrigin: auth.trustedOrigin
          }
        : undefined);
    candidateByReference.set(reference, lockedReference(reference, resolution.digest));
  }
  return Object.fromEntries(services.map(({ service, image }) => [service, candidateByReference.get(image)!]));
}

async function resolveCurrentImageOverrides(
  hostId: string,
  composeYaml: string,
  environment: string
) {
  const inspection = inspectServiceImagesFromCompose(composeYaml, environment);
  if (inspection.unresolved || inspection.services.length === 0) {
    throw Object.assign(new Error("Safe rollback requires resolvable images in the current Compose configuration."), { statusCode: 409 });
  }
  const references = [...new Set(inspection.services.map((service) => service.image))];
  const current = await query<{ image_reference: string; current_digest: string | null }>(
    `SELECT image_reference, current_digest
     FROM image_update_checks
     WHERE host_id = $1 AND image_reference = ANY($2::text[])`,
    [hostId, references]
  );
  const currentDigests = new Map(current.rows.map((row) => [row.image_reference, row.current_digest]));
  const previousByReference = new Map<string, string>();

  for (const reference of references) {
    const parsed = parseImageReference(reference);
    const previousDigest = parsed.digest ?? currentDigests.get(reference);
    if (!previousDigest) {
      throw Object.assign(
        new Error(`Safe rollback needs the currently running digest for ${reference}. Sync this host and check image updates, then plan again.`),
        { statusCode: 409 }
      );
    }
    previousByReference.set(reference, lockedReference(reference, previousDigest));
  }

  return Object.fromEntries(inspection.services.map(({ service, image }) => [
    service,
    previousByReference.get(image)!
  ]));
}

function stackHasPersistentData(composeYaml: string) {
  const parsed = parseYaml(composeYaml, { merge: true }) as {
    services?: Record<string, { volumes?: unknown } | null>;
  } | null;
  return Object.values(parsed?.services ?? {}).some((service) => (
    service && Array.isArray(service.volumes) && service.volumes.length > 0
  ));
}

async function findRecoveryProfile(client: PoolClient, hostId: string, stackId: string) {
  const result = await client.query<{ id: string }>(
    `SELECT id
     FROM recovery_profiles
     WHERE host_id = $1
       AND app_identity->>'kind' IN ('stack', 'compose')
       AND app_identity->>'stackId' = $2
     ORDER BY updated_at DESC
     LIMIT 1`,
    [hostId, stackId]
  );
  return result.rows[0]?.id ?? null;
}

async function insertTransition(
  client: PoolClient,
  runId: string,
  fromState: DeploymentRunState | null,
  toState: DeploymentRunState,
  evidence: Record<string, unknown> = {},
  error: string | null = null
) {
  await client.query(
    `INSERT INTO deployment_run_transitions
      (id, deployment_run_id, from_state, to_state, evidence, error)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [uuid(), runId, fromState, toState, evidence, error]
  );
}

export async function planDeploymentRun(
  input: unknown,
  actor: DeploymentActor,
  onPlanned?: (client: PoolClient, run: DeploymentRun) => Promise<void>
) {
  const parsed = planDeploymentRunSchema.parse(input);
  const stackResult = await query<any>(
    `SELECT stacks.*, versions.id AS previous_version_id
     FROM compose_stacks AS stacks
     LEFT JOIN compose_stack_versions AS versions ON versions.id = stacks.current_version_id
     WHERE stacks.id = $1`,
    [parsed.stackId]
  );
  const stack = stackResult.rows[0];
  if (!stack) throw Object.assign(new Error("Compose stack not found."), { statusCode: 404 });
  if (!String(stack.compose_yaml ?? "").trim()) {
    throw Object.assign(new Error("The stack has no saved Compose configuration."), { statusCode: 409 });
  }

  const policy = deploymentPolicySchema.parse(parsed.policy ?? {});
  const routeProbeUrl = parsed.healthGate?.probeUrl ? null : await activeIngressHealthProbe(parsed.stackId);
  const healthGate = deploymentHealthGateSchema.parse({
    ...(routeProbeUrl ? { probeUrl: routeProbeUrl, validateTls: true } : {}),
    ...(parsed.healthGate ?? {})
  });
  const imagePlan = await resolveImagePlan(stack.host_id, stack.compose_yaml, stack.env ?? "");
  const imageLockYaml = buildComposeImageLock(imagePlan.imageOverrides);
  const stateful = stackHasPersistentData(stack.compose_yaml);
  const runId = uuid();
  const idempotencyKey = parsed.idempotencyKey ?? `deployment-run:${runId}`;

  const result = await withTransaction(async (client) => {
    const lockedStack = (
      await client.query<any>("SELECT * FROM compose_stacks WHERE id = $1 FOR UPDATE", [parsed.stackId])
    ).rows[0];
    if (!lockedStack || new Date(lockedStack.updated_at).getTime() !== new Date(stack.updated_at).getTime()) {
      throw Object.assign(new Error("The stack changed while its Safe Deploy plan was being resolved. Plan it again."), { statusCode: 409 });
    }
    const recoveryProfileId = stateful
      ? await findRecoveryProfile(client, stack.host_id, parsed.stackId)
      : null;
    if (stateful && !recoveryProfileId) {
      throw Object.assign(
        new Error("This stack has persistent mounts. Create a ready Recovery Center profile before planning Safe Deploy."),
        { statusCode: 409 }
      );
    }
    const sourceRevision = typeof stack.source_current_commit_sha === "string"
      && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(stack.source_current_commit_sha)
      ? stack.source_current_commit_sha
      : null;
    const composeDigest = digest(stack.compose_yaml);
    const environmentDigest = digest(stack.env ?? "");
    const inserted = await client.query<any>(
      `INSERT INTO deployment_runs (
         id, stack_id, host_id, target_key, source_id, state,
         source_revision, uploaded_source_digest, compose_digest, environment_digest,
         image_lock_digest, image_lock_yaml, resolved_images, previous_stack_version_id,
         trigger_principal_type, trigger_principal_id, idempotency_key,
         recovery_capture_state, policy, health_gate, plan, reconciliation_state
       ) VALUES (
         $1, $2, $3, $4, $5, 'awaiting_approval',
         $6, $7, $8, $9, $10, $11, $12, $13,
         $14, $15, $16, $17, $18, $19, $20, 'pending'
       )
       RETURNING *`,
      [
        runId,
        stack.id,
        stack.host_id,
        stack.project_name,
        stack.deployment_source_id ?? null,
        sourceRevision,
        sourceRevision ? null : composeDigest,
        composeDigest,
        environmentDigest,
        digest(imageLockYaml),
        imageLockYaml,
        imagePlan.imageOverrides,
        stack.previous_version_id ?? stack.current_version_id ?? null,
        actor.type,
        actor.id,
        idempotencyKey,
        stateful ? "pending" : "not_required",
        policy,
        healthGate,
        {
          projectName: stack.project_name,
          stackName: stack.name,
          stateful,
          recoveryProfileId,
          imageOverrides: imagePlan.imageOverrides,
          previousImageOverrides: imagePlan.previousImageOverrides
        }
      ]
    );
    await insertTransition(client, runId, null, "planned", { immutablePlanCreated: true });
    await insertTransition(client, runId, "planned", "awaiting_approval", { approvalMode: policy.approvalMode });
    const run = mapDeploymentRun(inserted.rows[0]);
    await emitProductEvent({
      eventType: "deployment.planned",
      severity: "info",
      aggregateType: "deployment_run",
      aggregateId: runId,
      hostId: stack.host_id,
      actorType: actor.type,
      actorId: actor.id,
      payload: { stackId: stack.id, projectName: stack.project_name },
      deduplicationKey: `deployment.planned:${runId}`
    }, client);
    await onPlanned?.(client, run);
    return run;
  });
  return result;
}

export async function planDeploymentRunFromAnalysis(
  analysisId: string,
  actor: DeploymentActor,
  idempotencyKey: string,
  onPlanned?: (client: PoolClient, run: DeploymentRun) => Promise<void>,
  options: {
    allowInitialDeployment?: boolean;
    approvalMode?: "manual" | "automatic";
    githubCompatibility?: {
      repositoryId: string;
      repositoryUrl: string;
      branch: string;
      composePath: string;
      mode: "api" | "host_clone";
    };
  } = {}
) {
  const existing = await query<any>(
    `SELECT * FROM deployment_runs
     WHERE trigger_principal_type = $1
       AND trigger_principal_id IS NOT DISTINCT FROM $2::uuid
       AND idempotency_key = $3`,
    [actor.type, actor.id, idempotencyKey]
  );
  if (existing.rows[0]) return mapDeploymentRun(existing.rows[0]);
  const analysisResult = await query<any>(
    `SELECT analyses.*
     FROM deployment_analyses AS analyses
     WHERE analyses.id = $1`,
    [analysisId]
  );
  const analysis = analysisResult.rows[0];
  if (!analysis) throw Object.assign(new Error("Deployment analysis not found."), { statusCode: 404 });
  if (analysis.status !== "ready" || !analysis.source_revision) {
    throw Object.assign(new Error("The Git deployment analysis is not ready with an immutable revision."), { statusCode: 409 });
  }
  if (Array.isArray(analysis.blockers) && analysis.blockers.length > 0) {
    throw Object.assign(new Error("The Git deployment analysis has unresolved blockers."), { statusCode: 409 });
  }
  const stackResult = await query<any>(
    `SELECT stacks.*, versions.id AS previous_version_id
     FROM compose_stacks AS stacks
     LEFT JOIN compose_stack_versions AS versions ON versions.id = stacks.current_version_id
     WHERE stacks.host_id = $1
       AND stacks.project_name = $2
       AND ($3::uuid IS NULL OR stacks.deployment_source_id = $3)
     ORDER BY (stacks.deployment_source_id = $3) DESC, stacks.updated_at DESC
     LIMIT 1`,
    [analysis.host_id, analysis.project_name, analysis.source_id]
  );
  const stack = stackResult.rows[0];
  if (!stack && !options.allowInitialDeployment) {
    throw Object.assign(
      new Error("Git automation currently requires an existing stack linked to this deployment source so rollback has a known target."),
      { statusCode: 409 }
    );
  }
  if (stack && analysis.source_type !== "git" && stack.source_working_dir) {
    throw Object.assign(
      new Error("API-mode compatibility deployment cannot replace an existing folder-backed stack. Use host-clone mode so its checkout and rollback binding remain intact."),
      { statusCode: 409 }
    );
  }
  if (stack && (!stack.previous_version_id || (analysis.source_type === "git" && !stack.source_current_commit_sha))) {
    throw Object.assign(
      new Error("Git automation requires a current version and exact deployed Git revision before it can guarantee rollback."),
      { statusCode: 409 }
    );
  }
  const previousSourceRevision = stack?.source_current_commit_sha
    ? String(stack.source_current_commit_sha).toLowerCase()
    : null;
  if (analysis.source_type === "git" && previousSourceRevision && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(previousSourceRevision)) {
    throw Object.assign(new Error("The currently deployed Git revision is not an exact commit SHA."), { statusCode: 409 });
  }
  const environment = analysis.env_encrypted ? decryptSecret(analysis.env_encrypted) : "";
  const candidateInspection = inspectServiceImagesFromCompose(analysis.compose_yaml, environment);
  if (candidateInspection.unresolved || candidateInspection.services.length === 0) {
    throw Object.assign(new Error("Resolve every candidate image before creating the Git Safe Deploy plan."), { statusCode: 409 });
  }
  const imageOverrides = await resolveCandidateImageOverrides(candidateInspection.services);
  const previousImageOverrides = stack
    ? await resolveCurrentImageOverrides(stack.host_id, stack.compose_yaml, stack.env ?? "")
    : {};
  const imageLockYaml = buildComposeImageLock(imageOverrides);
  const stateful = stackHasPersistentData(analysis.compose_yaml)
    || Boolean(stack && stackHasPersistentData(stack.compose_yaml));
  const policy = deploymentPolicySchema.parse({ approvalMode: options.approvalMode ?? "manual" });
  const routeProbeUrl = stack ? await activeIngressHealthProbe(stack.id) : null;
  const healthGate = deploymentHealthGateSchema.parse(routeProbeUrl ? { probeUrl: routeProbeUrl, validateTls: true } : {});
  const runId = uuid();

  return withTransaction(async (client) => {
    const lockedAnalysis = (
      await client.query<any>("SELECT * FROM deployment_analyses WHERE id = $1 FOR UPDATE", [analysisId])
    ).rows[0];
    if (!lockedAnalysis || lockedAnalysis.status !== "ready" || lockedAnalysis.source_revision !== analysis.source_revision) {
      throw Object.assign(new Error("The analyzed Git revision changed before it could be planned."), { statusCode: 409 });
    }
    if (stack) {
      await client.query("SELECT id FROM compose_stacks WHERE id = $1 FOR UPDATE", [stack.id]);
    }
    const recoveryProfileId = stateful && stack
      ? await findRecoveryProfile(client, stack.host_id, stack.id)
      : null;
    if (stateful && !recoveryProfileId) {
      throw Object.assign(
        new Error(
          stack
            ? "This Git deployment is stateful. Create a ready Recovery Center profile before accepting Git triggers."
            : "A first stateful deployment cannot be automated safely because no existing stack can own a pre-deploy recovery profile. Deploy it manually once, create a ready Recovery Center profile, then retry."
        ),
        { statusCode: 409 }
      );
    }
    const inserted = await client.query<any>(
      `INSERT INTO deployment_runs (
         id, stack_id, host_id, target_key, source_id, state,
         source_revision, uploaded_source_digest, compose_digest, environment_digest,
         image_lock_digest, image_lock_yaml, resolved_images, previous_stack_version_id,
         trigger_principal_type, trigger_principal_id, idempotency_key,
         recovery_capture_state, policy, health_gate, plan, reconciliation_state
       ) VALUES (
         $1, $2, $3, $4, $5, 'awaiting_approval',
         $6, null, $7, $8, $9, $10, $11, $12,
         $13, $14, $15, $16, $17, $18, $19, 'pending'
       ) RETURNING *`,
      [
        runId,
        stack?.id ?? null,
        analysis.host_id,
        analysis.project_name,
        analysis.source_id,
        analysis.source_revision,
        analysis.compose_sha256,
        analysis.environment_sha256,
        digest(imageLockYaml),
        imageLockYaml,
        imageOverrides,
        stack?.previous_version_id ?? stack?.current_version_id ?? null,
        actor.type,
        actor.id,
        idempotencyKey,
        stateful ? "pending" : "not_required",
        policy,
        healthGate,
        {
          projectName: analysis.project_name,
          stackName: stack?.name ?? analysis.display_name,
          analysisId,
          previousSourceRevision,
          initialDeployment: !stack,
          analysisSourceType: analysis.source_type,
          stateful,
          recoveryProfileId,
          imageOverrides,
          previousImageOverrides,
          previousSource: stack ? {
            type: stack.source_type ?? null,
            repositoryUrl: stack.source_repository_url ?? null,
            branch: stack.source_branch ?? null,
            workingDir: stack.source_working_dir ?? null,
            composePath: stack.source_compose_path ?? null,
            currentCommitSha: stack.source_current_commit_sha ?? null,
            latestCommitSha: stack.source_latest_commit_sha ?? null,
            deploymentSourceId: stack.deployment_source_id ?? null
          } : null,
          githubCompatibility: options.githubCompatibility ?? null
        }
      ]
    );
    await insertTransition(client, runId, null, "planned", {
      immutablePlanCreated: true,
      sourceRevision: analysis.source_revision,
      analysisId
    });
    await insertTransition(client, runId, "planned", "awaiting_approval", { approvalMode: "manual" });
    const run = mapDeploymentRun(inserted.rows[0]);
    await emitProductEvent({
      eventType: "deployment.planned",
      severity: "info",
      aggregateType: "deployment_run",
      aggregateId: runId,
      hostId: analysis.host_id,
      actorType: actor.type,
      actorId: actor.id,
      payload: { stackId: stack?.id ?? null, analysisId, sourceRevision: analysis.source_revision },
      deduplicationKey: `deployment.planned:${runId}`
    }, client);
    await onPlanned?.(client, run);
    return run;
  });
}

export async function listDeploymentRuns(limit = 100, principal?: AuthPrincipal) {
  const scope = principal ? hostScopeSql(principal, "hosts", 2) : { sql: "TRUE", params: [] };
  const result = await query<any>(
    `SELECT runs.* FROM deployment_runs AS runs
     JOIN docker_hosts AS hosts ON hosts.id = runs.host_id
     WHERE ${scope.sql}
     ORDER BY runs.created_at DESC
     LIMIT $1`,
    [Math.max(1, Math.min(500, limit)), ...scope.params]
  );
  return result.rows.map(mapDeploymentRun);
}

export async function getDeploymentRun(id: string, principal?: AuthPrincipal) {
  const scope = principal ? hostScopeSql(principal, "hosts", 2) : { sql: "TRUE", params: [] };
  const [run, transitions] = await Promise.all([
    query<any>(
      `SELECT runs.* FROM deployment_runs AS runs
       JOIN docker_hosts AS hosts ON hosts.id = runs.host_id
       WHERE runs.id = $1 AND ${scope.sql}`,
      [id, ...scope.params]
    ),
    query<any>(
      `SELECT id, from_state, to_state, evidence, error, created_at
       FROM deployment_run_transitions
       WHERE deployment_run_id = $1
       ORDER BY created_at, id`,
      [id]
    )
  ]);
  if (!run.rows[0]) return null;
  return {
    run: mapDeploymentRun(run.rows[0]),
    transitions: transitions.rows.map((row) => ({
      id: row.id,
      fromState: row.from_state,
      toState: row.to_state,
      evidence: row.evidence ?? {},
      error: row.error,
      createdAt: iso(row.created_at)!
    }))
  };
}

export async function approveDeploymentRun(
  id: string,
  actor: DeploymentActor,
  onApproved?: (client: PoolClient, run: DeploymentRun) => Promise<void>
) {
  const result = await withTransaction(async (client) => {
    const selected = await client.query<any>("SELECT * FROM deployment_runs WHERE id = $1 FOR UPDATE", [id]);
    const row = selected.rows[0];
    if (!row) throw Object.assign(new Error("Deployment run not found."), { statusCode: 404 });
    if (row.state !== "awaiting_approval") {
      throw Object.assign(new Error("Only a deployment awaiting approval can be approved."), { statusCode: 409 });
    }
    const job = await enqueueJobInTransaction(
      client,
      { type: "deployment.run", hostId: row.host_id, payload: { runId: id, stackId: row.stack_id } },
      actor.type === "user" ? actor.id : undefined,
      `deployment-run:${id}`
    );
    const updated = await client.query<any>(
      `UPDATE deployment_runs SET operation_job_id = $2, updated_at = now()
       WHERE id = $1 AND state = 'awaiting_approval'
       RETURNING *`,
      [id, job.id]
    );
    const run = mapDeploymentRun(updated.rows[0]);
    await emitProductEvent({
      eventType: "deployment.approved",
      severity: "info",
      aggregateType: "deployment_run",
      aggregateId: id,
      hostId: row.host_id,
      actorType: actor.type,
      actorId: actor.id,
      payload: { jobId: job.id },
      deduplicationKey: `deployment.approved:${id}`
    }, client);
    await onApproved?.(client, run);
    return { run, job };
  });
  await notifyJobQueued(result.job.id);
  return result;
}

export async function bindDeploymentRunToActiveJob(
  id: string,
  actor: DeploymentActor,
  executionFence: JobExecutionFence
) {
  if (!executionFence.jobId) throw new Error("The compatibility deployment has no active job binding.");
  return executionFence.withActiveLease(async (client) => {
    const selected = await client.query<any>(
      "SELECT * FROM deployment_runs WHERE id = $1 FOR UPDATE",
      [id]
    );
    const row = selected.rows[0];
    if (!row) throw new Error("Deployment run not found.");
    if (row.state !== "awaiting_approval") {
      throw new Error("Only a deployment awaiting approval can be bound to an active compatibility job.");
    }
    const updated = await client.query<any>(
      `UPDATE deployment_runs
       SET operation_job_id = $2, updated_at = now()
       WHERE id = $1 AND state = 'awaiting_approval'
       RETURNING *`,
      [id, executionFence.jobId]
    );
    if (!updated.rows[0]) throw new Error("The deployment run changed before approval could be recorded.");
    await emitProductEvent({
      eventType: "deployment.approved",
      severity: "info",
      aggregateType: "deployment_run",
      aggregateId: id,
      hostId: row.host_id,
      actorType: actor.type,
      actorId: actor.id,
      payload: { jobId: executionFence.jobId, compatibilityRoute: true },
      deduplicationKey: `deployment.approved:${id}`
    }, client);
    return mapDeploymentRun(updated.rows[0]);
  });
}

export async function executeGithubCompatibilityDeployment(
  input: {
    analysisId: string;
    repositoryId: string;
    repositoryUrl: string;
    branch: string;
    composePath: string;
    mode: "api" | "host_clone";
  },
  createdBy: string | null,
  executionFence: JobExecutionFence
) {
  const actor: DeploymentActor = createdBy
    ? { type: "user", id: createdBy }
    : { type: "system", id: null };
  const analyzed = await analyzeDeployment(
    input.analysisId,
    executionFence,
    executionFence.jobId && executionFence.attemptCount !== undefined
      ? { jobId: executionFence.jobId, attemptCount: executionFence.attemptCount }
      : undefined
  );
  const run = await planDeploymentRunFromAnalysis(
    input.analysisId,
    actor,
    `github-compatibility:${executionFence.jobId ?? input.analysisId}`,
    undefined,
    {
      allowInitialDeployment: true,
      approvalMode: "automatic",
      githubCompatibility: {
        repositoryId: input.repositoryId,
        repositoryUrl: input.repositoryUrl,
        branch: input.branch,
        composePath: input.composePath,
        mode: input.mode
      }
    }
  );
  await bindDeploymentRunToActiveJob(run.id, actor, executionFence);
  const result = await executeSafeDeploymentRun(run.id, executionFence);
  return { ...result, analysis: analyzed.analysis, runId: run.id };
}

export async function cancelDeploymentRun(
  id: string,
  actor: DeploymentActor,
  onCancelled?: (client: PoolClient, run: DeploymentRun) => Promise<void>
) {
  return withTransaction(async (client) => {
    const selected = await client.query<any>("SELECT * FROM deployment_runs WHERE id = $1 FOR UPDATE", [id]);
    const row = selected.rows[0];
    if (!row) throw Object.assign(new Error("Deployment run not found."), { statusCode: 404 });
    if (terminalStates.includes(row.state)) return mapDeploymentRun(row);
    const beforeMutation = row.mutation_started_at === null;
    const nextState = beforeMutation ? "cancelled" : row.state;
    const updated = await client.query<any>(
      `UPDATE deployment_runs
       SET state = $2,
           cancellation_requested_at = now(),
           completed_at = CASE WHEN $3::boolean THEN now() ELSE completed_at END,
           reconciliation_state = CASE WHEN $3::boolean THEN 'reconciled' ELSE reconciliation_state END,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, nextState, beforeMutation]
    );
    if (beforeMutation) {
      if (row.operation_job_id) {
        await client.query(
          `UPDATE operation_jobs
           SET status = 'canceled', error = 'Canceled before start', completed_at = now(), updated_at = now()
           WHERE id = $1 AND status = 'queued'`,
          [row.operation_job_id]
        );
      }
      await insertTransition(client, id, row.state, "cancelled", { beforeMutation: true });
    }
    const run = mapDeploymentRun(updated.rows[0]);
    await emitProductEvent({
      eventType: "deployment.cancellation_requested",
      severity: "warning",
      aggregateType: "deployment_run",
      aggregateId: id,
      hostId: row.host_id,
      actorType: actor.type,
      actorId: actor.id,
      payload: { beforeMutation },
      deduplicationKey: `deployment.cancellation_requested:${id}`
    }, client);
    await onCancelled?.(client, run);
    return run;
  });
}

async function workerTransition(
  executionFence: JobExecutionFence,
  id: string,
  expected: DeploymentRunState[],
  next: DeploymentRunState,
  values: {
    recoveryPointId?: string;
    recoveryCaptureState?: "pending" | "not_required" | "ready" | "failed";
    healthEvidence?: Record<string, unknown>;
    rollbackEvidence?: Record<string, unknown>;
    error?: string | null;
    reconciliationState?: "pending" | "reconciled" | "manual_intervention_required";
    mutationStarted?: boolean;
    completed?: boolean;
    event?: {
      eventType: string;
      severity: "info" | "warning" | "error" | "critical";
      hostId: string;
      payload: Record<string, unknown>;
    };
  } = {}
) {
  return executionFence.withActiveLease(async (client) => {
    const selected = await client.query<any>("SELECT * FROM deployment_runs WHERE id = $1 FOR UPDATE", [id]);
    const row = selected.rows[0];
    if (!row || !expected.includes(row.state)) {
      throw new Error(`Deployment run ${id} cannot transition to ${next} from ${row?.state ?? "missing"}.`);
    }
    const updated = await client.query<any>(
      `UPDATE deployment_runs
       SET state = $2,
           recovery_point_id = COALESCE($3, recovery_point_id),
           recovery_capture_state = COALESCE($4, recovery_capture_state),
           health_evidence = COALESCE($5, health_evidence),
           rollback_evidence = COALESCE($6, rollback_evidence),
           error = $7,
           reconciliation_state = COALESCE($8, reconciliation_state),
           mutation_started_at = CASE WHEN $9::boolean THEN COALESCE(mutation_started_at, now()) ELSE mutation_started_at END,
           completed_at = CASE WHEN $10::boolean THEN now() ELSE completed_at END,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        next,
        values.recoveryPointId ?? null,
        values.recoveryCaptureState ?? null,
        values.healthEvidence ?? null,
        values.rollbackEvidence ?? null,
        values.error ?? null,
        values.reconciliationState ?? null,
        values.mutationStarted ?? false,
        values.completed ?? false
      ]
    );
    await insertTransition(client, id, row.state, next, {
      ...(values.recoveryPointId ? { recoveryPointId: values.recoveryPointId } : {}),
      ...(values.healthEvidence ? { healthEvidence: values.healthEvidence } : {}),
      ...(values.rollbackEvidence ? { rollbackEvidence: values.rollbackEvidence } : {})
    }, values.error ?? null);
    if (values.event) {
      await emitProductEvent({
        eventType: values.event.eventType,
        severity: values.event.severity,
        aggregateType: "deployment_run",
        aggregateId: id,
        hostId: values.event.hostId,
        actorType: "system",
        payload: values.event.payload,
        deduplicationKey: `${values.event.eventType}:${id}`
      }, client);
    }
    return updated.rows[0];
  });
}

class DeploymentCancellation extends Error {}

async function assertRunNotCancelled(id: string) {
  const result = await query<{ cancellation_requested_at: Date | null }>(
    "SELECT cancellation_requested_at FROM deployment_runs WHERE id = $1",
    [id]
  );
  if (result.rows[0]?.cancellation_requested_at) throw new DeploymentCancellation("Deployment cancelled by operator.");
}

type ContainerState = {
  Id?: string;
  Name?: string;
  State?: { Running?: boolean; Status?: string; StartedAt?: string; Health?: { Status?: string } };
};

function requestHealthProbe(urlValue: string, validateTls: boolean) {
  return new Promise<number>((resolve, reject) => {
    const url = new URL(urlValue);
    const onResponse = (response: { statusCode?: number; resume: () => void }) => {
      const status = response.statusCode ?? 0;
      response.resume();
      resolve(status);
    };
    const request = url.protocol === "https:"
      ? httpsGet(url, { rejectUnauthorized: validateTls }, onResponse)
      : url.protocol === "http:"
        ? httpGet(url, onResponse)
        : null;
    if (!request) {
      reject(new Error("Health probes support only HTTP and HTTPS URLs."));
      return;
    }
    request.setTimeout(10_000, () => request.destroy(new Error("Health probe timed out.")));
    request.on("error", reject);
  });
}

export async function evaluateDeploymentHealthGate(
  hostId: string,
  projectName: string,
  gate: DeploymentHealthGate,
  options: {
    now?: () => number;
    sleep?: (milliseconds: number) => Promise<void>;
    inspect?: () => Promise<ContainerState[]>;
    probe?: (url: string, validateTls: boolean) => Promise<number>;
  } = {}
) {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const inspect = options.inspect ?? (async () => {
    const listed = await runDocker(
      hostId,
      `docker ps -a --filter label=com.docker.compose.project=${JSON.stringify(projectName)} --format '{{.ID}}'`,
      60_000
    );
    const ids = listed.stdout.split(/\s+/).filter(Boolean);
    if (ids.length === 0) return [];
    const result = await runDocker(hostId, `docker inspect ${ids.map((id) => JSON.stringify(id)).join(" ")}`, 60_000);
    return JSON.parse(result.stdout) as ContainerState[];
  });
  const probe = options.probe ?? requestHealthProbe;

  const started = now();
  let runningSince: number | null = null;
  let stableContainerSignature: string | null = null;
  let consecutiveProbeSuccesses = 0;
  let lastContainers: ContainerState[] = [];
  while (now() - started <= gate.timeoutSeconds * 1000) {
    lastContainers = await inspect();
    const containersHealthy = lastContainers.length > 0 && lastContainers.every((container) => {
      if (!container.State?.Running) return false;
      return container.State.Health ? container.State.Health.Status === "healthy" : true;
    });
    const containersWithoutChecks = lastContainers.filter((container) => !container.State?.Health);
    if (containersHealthy) {
      const nextSignature = containersWithoutChecks
        .map((container) => `${container.Id ?? container.Name ?? "unknown"}:${container.State?.StartedAt ?? "unknown"}`)
        .sort()
        .join("|");
      if (nextSignature !== stableContainerSignature) {
        stableContainerSignature = nextSignature;
        runningSince = now();
      } else {
        runningSince ??= now();
      }
      const stable = containersWithoutChecks.length === 0
        || now() - runningSince >= gate.runningStabilitySeconds * 1000;
      if (stable) {
        if (!gate.probeUrl) {
          return { ok: true, elapsedMs: now() - started, containers: lastContainers, probeSuccesses: 0 };
        }
        const status = await probe(gate.probeUrl, gate.validateTls).catch(() => 0);
        consecutiveProbeSuccesses = status >= 200 && status <= 399 ? consecutiveProbeSuccesses + 1 : 0;
        if (consecutiveProbeSuccesses >= gate.probeSuccesses) {
          return {
            ok: true,
            elapsedMs: now() - started,
            containers: lastContainers,
            probeSuccesses: consecutiveProbeSuccesses,
            probeStatus: status
          };
        }
      }
    } else {
      runningSince = null;
      stableContainerSignature = null;
      consecutiveProbeSuccesses = 0;
    }
    await sleep(gate.probeIntervalSeconds * 1000);
  }
  return {
    ok: false,
    elapsedMs: now() - started,
    containers: lastContainers,
    probeSuccesses: consecutiveProbeSuccesses,
    reason: "Health gate timed out before every service was healthy and stable."
  };
}

type CompatibilitySourceSnapshot = {
  type: string | null;
  repositoryUrl: string | null;
  branch: string | null;
  workingDir: string | null;
  composePath: string | null;
  currentCommitSha: string | null;
  latestCommitSha: string | null;
  deploymentSourceId: string | null;
};

async function bindCompatibilityDeploymentSuccess(
  runId: string,
  stackId: string,
  sourceRevision: string,
  compatibility: {
    repositoryId: string;
    repositoryUrl: string;
    branch: string;
    composePath: string;
    mode: "api" | "host_clone";
  },
  executionFence: JobExecutionFence
) {
  await executionFence.withActiveLease(async (client) => {
    const stackSource = compatibility.mode === "host_clone" ? "git" : "github";
    const updated = await client.query(
      `UPDATE compose_stacks
       SET source_type = $2,
           source_repository_url = $3,
           source_branch = $4,
           source_working_dir = CASE WHEN $2 = 'github' THEN null ELSE source_working_dir END,
           source_compose_path = CASE WHEN $2 = 'github' THEN $5 ELSE source_compose_path END,
           source_current_commit_sha = $6,
           source_latest_commit_sha = $6,
           source_checked_at = now(),
           source_check_error = null,
           updated_at = now()
       WHERE id = $1
       RETURNING id`,
      [stackId, stackSource, compatibility.repositoryUrl, compatibility.branch, compatibility.composePath, sourceRevision]
    );
    if (!updated.rows[0]) throw new Error("The deployed compatibility stack could not be bound to its GitHub revision.");
    await client.query(
      `UPDATE github_repositories
       SET last_deployed_at = now(),
           last_deployed_commit_sha = $2,
           latest_commit_sha = $2,
           update_checked_at = now(),
           update_check_error = null,
           last_error = null,
           updated_at = now()
       WHERE id = $1`,
      [compatibility.repositoryId, sourceRevision]
    );
    await client.query(
      `UPDATE deployment_runs
       SET stack_id = COALESCE(stack_id, $2), updated_at = now()
       WHERE id = $1
         AND (stack_id IS NULL OR stack_id = $2)`,
      [runId, stackId]
    );
  });
}

async function restoreCompatibilityStackVersion(
  stackId: string,
  previousVersionId: string,
  previousSource: CompatibilitySourceSnapshot | null,
  executionFence: JobExecutionFence
) {
  await executionFence.withActiveLease(async (client) => {
    const restored = await client.query(
      `UPDATE compose_stacks AS stacks
       SET compose_yaml = versions.compose_yaml,
           env = versions.env,
           current_version_id = versions.id,
           source_type = $3,
           source_repository_url = $4,
           source_branch = $5,
           source_working_dir = $6,
           source_compose_path = $7,
           source_current_commit_sha = $8,
           source_latest_commit_sha = $9,
           deployment_source_id = $10,
           updated_at = now()
       FROM compose_stack_versions AS versions
       WHERE stacks.id = $1
         AND versions.id = $2
         AND versions.stack_id = stacks.id
       RETURNING stacks.id`,
      [
        stackId,
        previousVersionId,
        previousSource?.type ?? null,
        previousSource?.repositoryUrl ?? null,
        previousSource?.branch ?? null,
        previousSource?.workingDir ?? null,
        previousSource?.composePath ?? null,
        previousSource?.currentCommitSha ?? null,
        previousSource?.latestCommitSha ?? null,
        previousSource?.deploymentSourceId ?? null
      ]
    );
    if (!restored.rows[0]) throw new Error("The previous stack version is unavailable for compatibility rollback.");
  });
}

export async function executeSafeDeploymentRun(
  id: string,
  executionFence: JobExecutionFence
) {
  await executionFence.assertActive();
  const selected = await query<any>(
    `SELECT runs.*,
            COALESCE(stacks.project_name, runs.plan->>'projectName') AS project_name,
            stacks.compose_yaml,
            stacks.env
     FROM deployment_runs AS runs
     LEFT JOIN compose_stacks AS stacks ON stacks.id = runs.stack_id
     WHERE runs.id = $1`,
    [id]
  );
  const initial = selected.rows[0];
  if (!initial) throw new Error("Deployment run not found.");
  const policy = deploymentPolicySchema.parse(initial.policy ?? {});
  const gate = deploymentHealthGateSchema.parse(initial.health_gate ?? {});
  const plan = initial.plan as {
    stateful?: boolean;
    recoveryProfileId?: string | null;
    imageOverrides?: Record<string, string>;
    previousImageOverrides?: Record<string, string>;
    projectName?: string;
    analysisId?: string;
    previousSourceRevision?: string | null;
    initialDeployment?: boolean;
    analysisSourceType?: string;
    previousSource?: CompatibilitySourceSnapshot | null;
    githubCompatibility?: {
      repositoryId: string;
      repositoryUrl: string;
      branch: string;
      composePath: string;
      mode: "api" | "host_clone";
    } | null;
  };
  let mutationStarted = false;
  let recoveryPointId: string | null = null;
  let deployedStackId: string | null = initial.stack_id ?? null;

  try {
    await assertRunNotCancelled(id);
    await workerTransition(executionFence, id, ["awaiting_approval"], "preparing");
    if (plan.stateful) {
      if (!plan.recoveryProfileId || !initial.stack_id) throw new Error("Stateful Safe Deploy is missing its recovery profile binding.");
      const point = await createRecoveryPoint({
        hostId: initial.host_id,
        name: `Pre-deploy recovery · ${initial.project_name}`,
        appIdentity: { kind: "stack", stackId: initial.stack_id, projectName: initial.project_name },
        profileId: plan.recoveryProfileId,
        triggerKind: "policy",
        captureMode: "hot",
        stopFirst: false
      }, initial.trigger_principal_id);
      recoveryPointId = point.id;
      await workerTransition(executionFence, id, ["preparing"], "preparing", {
        recoveryPointId,
        recoveryCaptureState: "pending"
      });
      await runRecoveryCreate(initial.host_id, recoveryPointId, { executionFence });
      const captured = await query<{ status: string }>("SELECT status FROM recovery_points WHERE id = $1", [recoveryPointId]);
      if (captured.rows[0]?.status !== "completed") {
        throw new Error("Pre-deploy recovery capture did not complete successfully.");
      }
      await workerTransition(executionFence, id, ["preparing"], "preparing", {
        recoveryPointId,
        recoveryCaptureState: "ready"
      });
    }

    await assertRunNotCancelled(id);
    await workerTransition(executionFence, id, ["preparing"], "deploying", { mutationStarted: true });
    mutationStarted = true;
    if (plan.analysisId) {
      await executionFence.withActiveLease(async (client) => {
        const queued = await client.query(
          `UPDATE deployment_analyses
           SET status = 'deploying', error = null, updated_at = now()
           WHERE id = $1 AND status = 'ready'
           RETURNING id`,
          [plan.analysisId]
        );
        if (!queued.rows[0]) throw new Error("The Git analysis is no longer ready for Safe Deploy.");
      });
      const deployed = await executeDeployment(
        plan.analysisId,
        executionFence,
        { jobId: executionFence.jobId!, attemptCount: executionFence.attemptCount! },
        { imageOverrides: plan.imageOverrides ?? {} }
      );
      deployedStackId = deployed.stackId;
      if (!deployedStackId) throw new Error("Safe Deploy completed without a durable stack identifier.");
      await executionFence.withActiveLease(async (client) => {
        const bound = await client.query(
          `UPDATE deployment_runs
           SET stack_id = COALESCE(stack_id, $2), updated_at = now()
           WHERE id = $1
             AND (stack_id IS NULL OR stack_id = $2)
           RETURNING id`,
          [id, deployedStackId]
        );
        if (!bound.rows[0]) throw new Error("The Safe Deploy stack binding changed during execution.");
      });
    } else {
      await executeDockerAction({
        type: "compose.deploy",
        hostId: initial.host_id,
        payload: {
          stackId: initial.stack_id,
          pullBeforeDeploy: true,
          imageOverrides: plan.imageOverrides ?? {}
        }
      }, executionFence);
    }
    await assertRunNotCancelled(id);
    await workerTransition(executionFence, id, ["deploying"], "verifying");
    const health = await evaluateDeploymentHealthGate(initial.host_id, initial.project_name, gate);
    if (!health.ok) throw new Error(health.reason);
    if (plan.githubCompatibility) {
      if (!deployedStackId || !initial.source_revision) {
        throw new Error("The compatibility deployment is missing its stack or immutable source revision.");
      }
      await bindCompatibilityDeploymentSuccess(
        id,
        deployedStackId,
        initial.source_revision,
        plan.githubCompatibility,
        executionFence
      );
    }
    await workerTransition(executionFence, id, ["verifying"], "succeeded", {
      healthEvidence: health,
      reconciliationState: "reconciled",
      completed: true,
      event: {
        eventType: "deployment.succeeded",
        severity: "info",
        hostId: initial.host_id,
        payload: { stackId: initial.stack_id, recoveryPointId }
      }
    });
    return { runId: id, state: "succeeded", recoveryPointId, health };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cancelled = error instanceof DeploymentCancellation;
    if (!mutationStarted) {
      await workerTransition(executionFence, id, ["preparing", "awaiting_approval"], cancelled ? "cancelled" : "failed", {
        recoveryPointId: recoveryPointId ?? undefined,
        recoveryCaptureState: recoveryPointId ? "failed" : undefined,
        error: message,
        reconciliationState: "reconciled",
        completed: true,
        event: {
          eventType: cancelled ? "deployment.cancelled" : "deployment.failed",
          severity: cancelled ? "warning" : "critical",
          hostId: initial.host_id,
          payload: { beforeMutation: true, recoveryPointId, error: message }
        }
      });
      throw error;
    }

    await workerTransition(executionFence, id, ["deploying", "verifying"], "rolling_back", { error: message });
    try {
      if (plan.analysisId) {
        if (!deployedStackId) throw new Error("Configuration rollback is missing its deployed stack binding.");
        if (plan.initialDeployment) {
          await executeDockerAction({
            type: "compose.remove",
            hostId: initial.host_id,
            payload: { stackId: deployedStackId, removeVolumes: false }
          }, executionFence);
        } else if (plan.analysisSourceType === "git") {
          if (!initial.previous_stack_version_id || !plan.previousSourceRevision) {
            throw new Error("Git configuration rollback is missing its previous version or revision binding.");
          }
          await restoreGitDeploymentRevision({
            analysisId: plan.analysisId,
            previousVersionId: initial.previous_stack_version_id,
            previousRevision: plan.previousSourceRevision,
            imageOverrides: plan.previousImageOverrides ?? {}
          }, executionFence);
        } else {
          if (!initial.previous_stack_version_id) {
            throw new Error("Configuration rollback is missing its previous stack version binding.");
          }
          await restoreCompatibilityStackVersion(
            deployedStackId,
            initial.previous_stack_version_id,
            plan.previousSource ?? null,
            executionFence
          );
          await executeDockerAction({
            type: "compose.deploy",
            hostId: initial.host_id,
            payload: {
              stackId: deployedStackId,
              pullBeforeDeploy: false,
              imageOverrides: plan.previousImageOverrides ?? {}
            }
          }, executionFence);
        }
      } else {
        await executeDockerAction({
          type: "compose.deploy",
          hostId: initial.host_id,
          payload: {
            stackId: initial.stack_id,
            pullBeforeDeploy: false,
            imageOverrides: plan.previousImageOverrides ?? {}
          }
        }, executionFence);
      }
      const rollbackEvidence = {
        configurationRestored: true,
        imagesRestored: true,
        dataRestored: false,
        recoveryPointId,
        failure: message
      };
      await workerTransition(executionFence, id, ["rolling_back"], cancelled ? "cancelled" : "rolled_back", {
        rollbackEvidence,
        error: message,
        reconciliationState: "reconciled",
        completed: true,
        event: {
          eventType: cancelled ? "deployment.cancelled" : "deployment.rolled_back",
          severity: "critical",
          hostId: initial.host_id,
          payload: rollbackEvidence
        }
      });
    } catch (rollbackError) {
      const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
      const rollbackEvidence = {
        configurationRestored: false,
        imagesRestored: false,
        dataRestored: false,
        recoveryPointId,
        failure: message,
        rollbackFailure: rollbackMessage
      };
      await workerTransition(executionFence, id, ["rolling_back"], "rollback_failed", {
        rollbackEvidence,
        error: `${message}; configuration rollback failed: ${rollbackMessage}`,
        reconciliationState: "manual_intervention_required",
        completed: true,
        event: {
          eventType: "deployment.rollback_failed",
          severity: "critical",
          hostId: initial.host_id,
          payload: rollbackEvidence
        }
      });
    }
    throw error;
  }
}

export { activeStates };
