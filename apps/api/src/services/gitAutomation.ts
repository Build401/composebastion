import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { v4 as uuid } from "uuid";
import { query } from "../db/pool.js";
import { decryptSecret } from "./crypto.js";
import { createDeploymentAnalysis } from "./deployments.js";
import { approveDeploymentRun, planDeploymentRunFromAnalysis } from "./deploymentRuns.js";
import { emitProductEvent } from "./productEvents.js";
import { writeAuditEvent } from "./audit.js";

type GitProvider = "github" | "gitlab" | "gitea";

function header(headers: IncomingHttpHeaders, name: string) {
  const value = headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function safeEqual(left: string, right: string) {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function normalizedRepositoryIdentity(value: string) {
  const input = value.trim();
  try {
    const url = new URL(input);
    return url.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase();
  } catch {
    const scpPath = /^[^@\s]+@[^:\s]+:(.+)$/.exec(input)?.[1];
    return (scpPath ?? input).replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase();
  }
}

function normalizedRef(value: string) {
  const ref = value.trim();
  return ref.startsWith("refs/") ? ref : `refs/heads/${ref}`;
}

function verifySignature(provider: GitProvider, secret: string, rawBody: Buffer, headers: IncomingHttpHeaders) {
  if (provider === "gitlab") {
    const supplied = header(headers, "x-gitlab-token") ?? "";
    return safeEqual(supplied, secret);
  }
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const supplied = provider === "github"
    ? (header(headers, "x-hub-signature-256") ?? "").replace(/^sha256=/, "")
    : header(headers, "x-gitea-signature") ?? "";
  return /^[a-f0-9]{64}$/i.test(supplied) && safeEqual(supplied.toLowerCase(), expected);
}

function webhookFields(provider: GitProvider, payload: any, headers: IncomingHttpHeaders) {
  if (provider === "github") {
    return {
      deliveryId: header(headers, "x-github-delivery"),
      repository: payload?.repository?.full_name,
      ref: payload?.ref,
      commitSha: payload?.after
    };
  }
  if (provider === "gitlab") {
    return {
      deliveryId: header(headers, "x-gitlab-event-uuid") ?? header(headers, "x-request-id"),
      repository: payload?.project?.path_with_namespace,
      ref: payload?.ref,
      commitSha: payload?.checkout_sha ?? payload?.after
    };
  }
  return {
    deliveryId: header(headers, "x-gitea-delivery"),
    repository: payload?.repository?.full_name,
    ref: payload?.ref,
    commitSha: payload?.after
  };
}

export async function receiveGitWebhook(
  sourceId: string,
  rawBody: Buffer,
  headers: IncomingHttpHeaders
) {
  const sourceResult = await query<any>("SELECT * FROM deployment_sources WHERE id = $1", [sourceId]);
  const source = sourceResult.rows[0];
  if (!source || source.source_type !== "git" || !source.git_provider) {
    throw Object.assign(new Error("Git deployment source not found."), { statusCode: 404 });
  }
  if (!source.webhook_secret_encrypted) {
    throw Object.assign(new Error("This deployment source has no webhook secret configured."), { statusCode: 409 });
  }
  const provider = source.git_provider as GitProvider;
  const secret = decryptSecret(source.webhook_secret_encrypted);
  if (!verifySignature(provider, secret, rawBody, headers)) {
    throw Object.assign(new Error("Webhook signature validation failed."), { statusCode: 401 });
  }
  let payload: any;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw Object.assign(new Error("Webhook payload is not valid JSON."), { statusCode: 400 });
  }
  const fields = webhookFields(provider, payload, headers);
  const commitSha = String(fields.commitSha ?? "").toLowerCase();
  const repository = String(fields.repository ?? "");
  const ref = String(fields.ref ?? "");
  const deliveryId = String(fields.deliveryId ?? "");
  if (!deliveryId || !repository || !ref || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commitSha)) {
    throw Object.assign(new Error("Webhook payload is missing its delivery ID, repository, ref, or commit SHA."), { statusCode: 400 });
  }
  const payloadDigest = createHash("sha256").update(rawBody).digest("hex");
  const inserted = await query<any>(
    `INSERT INTO git_webhook_deliveries
      (id, source_id, provider, provider_delivery_id, commit_sha, repository_identity,
       ref, signature_valid, payload_digest, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, 'received')
     ON CONFLICT (provider_delivery_id, source_id, commit_sha) DO NOTHING
     RETURNING *`,
    [uuid(), sourceId, provider, deliveryId, commitSha, repository, ref, payloadDigest]
  );
  if (!inserted.rows[0]) {
    const existing = await query<any>(
      `SELECT * FROM git_webhook_deliveries
       WHERE provider_delivery_id = $1 AND source_id = $2 AND commit_sha = $3`,
      [deliveryId, sourceId, commitSha]
    );
    return { delivery: existing.rows[0], duplicate: true };
  }

  const expectedRepository = normalizedRepositoryIdentity(source.repository_identity || source.source_locator);
  const expectedRef = normalizedRef(source.ref_pattern || source.branch || "main");
  if (normalizedRepositoryIdentity(repository) !== expectedRepository || normalizedRef(ref) !== expectedRef) {
    const ignored = await query<any>(
      `UPDATE git_webhook_deliveries
       SET status = 'ignored', completed_at = now(),
           error = 'Repository or ref did not match this deployment source.'
       WHERE id = $1 RETURNING *`,
      [inserted.rows[0].id]
    );
    return { delivery: ignored.rows[0], duplicate: false };
  }

  const host = await query<{ host_id: string }>(
    `SELECT COALESCE($2::uuid, stacks.host_id) AS host_id
     FROM deployment_sources AS sources
     LEFT JOIN LATERAL (
       SELECT host_id FROM compose_stacks
       WHERE deployment_source_id = sources.id
       ORDER BY updated_at DESC LIMIT 1
     ) AS stacks ON true
     WHERE sources.id = $1`,
    [sourceId, source.default_host_id]
  );
  const hostId = host.rows[0]?.host_id;
  if (!hostId) {
    const failed = await query<any>(
      `UPDATE git_webhook_deliveries SET status = 'failed', completed_at = now(), error = $2
       WHERE id = $1 RETURNING *`,
      [inserted.rows[0].id, "No target host is configured for this deployment source."]
    );
    return { delivery: failed.rows[0], duplicate: false };
  }

  try {
    const queued = await createDeploymentAnalysis({
      hostId,
      source: source.source_locator,
      sourceId,
      sourceType: "git",
      branch: source.branch ?? undefined,
      composePath: source.compose_path ?? undefined,
      requestedSourceRevision: commitSha
    }, null);
    const accepted = await query<any>(
      `UPDATE git_webhook_deliveries
       SET status = 'accepted', deployment_analysis_id = $2, operation_job_id = $3
       WHERE id = $1 RETURNING *`,
      [inserted.rows[0].id, queued.analysis.id, queued.job.id]
    );
    await emitProductEvent({
      eventType: "git.webhook.accepted",
      severity: "info",
      aggregateType: "deployment_source",
      aggregateId: sourceId,
      hostId,
      actorType: "system",
      payload: { provider, commitSha, ref, deliveryId, analysisId: queued.analysis.id },
      deduplicationKey: `git.webhook:${sourceId}:${deliveryId}:${commitSha}`
    });
    return { delivery: accepted.rows[0], duplicate: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await query(
      `UPDATE git_webhook_deliveries SET status = 'failed', completed_at = now(), error = $2
       WHERE id = $1`,
      [inserted.rows[0].id, message]
    );
    throw error;
  }
}

export async function finalizeGitWebhookAnalysis(analysisId: string) {
  const deliveryResult = await query<any>(
    `SELECT deliveries.*, sources.auto_deploy
     FROM git_webhook_deliveries AS deliveries
     JOIN deployment_sources AS sources ON sources.id = deliveries.source_id
     WHERE deliveries.deployment_analysis_id = $1
       AND deliveries.status = 'accepted'`,
    [analysisId]
  );
  const delivery = deliveryResult.rows[0];
  if (!delivery) return null;
  try {
    const run = await planDeploymentRunFromAnalysis(
      analysisId,
      { type: "system", id: null },
      `git:${delivery.source_id}:${delivery.commit_sha}`,
      async (client, planned) => {
        await writeAuditEvent({
          principalType: "system",
          action: "deployment_run.plan",
          hostId: planned.hostId,
          targetKind: "deployment_run",
          targetId: planned.id,
          details: { sourceId: delivery.source_id, commitSha: delivery.commit_sha, webhookDeliveryId: delivery.id }
        }, client);
      }
    );
    let jobId: string | null = null;
    if (delivery.auto_deploy) {
      const approved = await approveDeploymentRun(run.id, { type: "system", id: null }, async (client) => {
        await writeAuditEvent({
          principalType: "system",
          action: "deployment_run.approve",
          hostId: run.hostId,
          targetKind: "deployment_run",
          targetId: run.id,
          details: { automatic: true, sourceId: delivery.source_id }
        }, client);
      });
      jobId = approved.job.id;
    }
    await query(
      `UPDATE git_webhook_deliveries
       SET status = 'processed', deployment_run_id = $2,
           operation_job_id = COALESCE($3, operation_job_id), completed_at = now(), error = null
       WHERE id = $1`,
      [delivery.id, run.id, jobId]
    );
    return { run, autoDeployed: Boolean(delivery.auto_deploy), jobId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await query(
      `UPDATE git_webhook_deliveries
       SET status = 'failed', completed_at = now(), error = $2
       WHERE id = $1`,
      [delivery.id, message]
    );
    await emitProductEvent({
      eventType: "git.webhook.failed",
      severity: "error",
      aggregateType: "deployment_source",
      aggregateId: delivery.source_id,
      actorType: "system",
      payload: { analysisId, commitSha: delivery.commit_sha, error: message },
      deduplicationKey: `git.webhook.failed:${delivery.id}`
    });
    throw error;
  }
}

export async function listGitWebhookDeliveries(sourceId?: string, limit = 100) {
  const result = sourceId
    ? await query<any>(
        "SELECT * FROM git_webhook_deliveries WHERE source_id = $1 ORDER BY received_at DESC LIMIT $2",
        [sourceId, Math.max(1, Math.min(500, limit))]
      )
    : await query<any>(
        "SELECT * FROM git_webhook_deliveries ORDER BY received_at DESC LIMIT $1",
        [Math.max(1, Math.min(500, limit))]
      );
  return result.rows;
}

async function targetHostForSource(source: any) {
  const host = await query<{ host_id: string }>(
    `SELECT COALESCE($2::uuid, stacks.host_id) AS host_id
     FROM deployment_sources AS sources
     LEFT JOIN LATERAL (
       SELECT host_id FROM compose_stacks
       WHERE deployment_source_id = sources.id
       ORDER BY updated_at DESC LIMIT 1
     ) AS stacks ON true
     WHERE sources.id = $1`,
    [source.id, source.default_host_id]
  );
  return host.rows[0]?.host_id ?? null;
}

export async function pollDueDeploymentSources(limit = 10) {
  const sources = await query<any>(
    `SELECT sources.*
     FROM deployment_sources AS sources
     LEFT JOIN git_poll_states AS states ON states.source_id = sources.id
     WHERE sources.source_type = 'git'
       AND sources.git_provider IS NOT NULL
       AND (states.source_id IS NULL OR (states.next_poll_at <= now() AND states.deployment_analysis_id IS NULL))
     ORDER BY COALESCE(states.next_poll_at, sources.created_at)
     LIMIT $1`,
    [Math.max(1, Math.min(50, limit))]
  );
  let queued = 0;
  for (const source of sources.rows) {
    const hostId = await targetHostForSource(source);
    if (!hostId) continue;
    try {
      const analysis = await createDeploymentAnalysis({
        hostId,
        source: source.source_locator,
        sourceId: source.id,
        sourceType: "git",
        branch: source.branch ?? undefined,
        composePath: source.compose_path ?? undefined
      }, null);
      await query(
        `INSERT INTO git_poll_states (source_id, deployment_analysis_id, next_poll_at, updated_at)
         VALUES ($1, $2, now() + ($3 || ' seconds')::interval, now())
         ON CONFLICT (source_id) DO UPDATE
         SET deployment_analysis_id = EXCLUDED.deployment_analysis_id,
             next_poll_at = EXCLUDED.next_poll_at,
             updated_at = now()`,
        [source.id, analysis.analysis.id, source.polling_interval_seconds ?? 300]
      );
      queued += 1;
    } catch (error) {
      await query(
        `INSERT INTO git_poll_states
          (source_id, next_poll_at, consecutive_failures, last_error, updated_at)
         VALUES ($1, now() + interval '5 minutes', 1, $2, now())
         ON CONFLICT (source_id) DO UPDATE
         SET deployment_analysis_id = null,
             next_poll_at = now() + interval '5 minutes',
             consecutive_failures = git_poll_states.consecutive_failures + 1,
             last_error = EXCLUDED.last_error,
             updated_at = now()`,
        [source.id, error instanceof Error ? error.message : String(error)]
      );
    }
  }
  return { checked: sources.rows.length, queued };
}

export async function finalizeGitPollingAnalysis(analysisId: string) {
  const stateResult = await query<any>(
    `SELECT states.*, analyses.source_revision, analyses.source_id, analyses.host_id,
            sources.auto_deploy, sources.polling_interval_seconds,
            stacks.source_current_commit_sha
     FROM git_poll_states AS states
     JOIN deployment_analyses AS analyses ON analyses.id = states.deployment_analysis_id
     JOIN deployment_sources AS sources ON sources.id = states.source_id
     LEFT JOIN LATERAL (
       SELECT source_current_commit_sha FROM compose_stacks
       WHERE deployment_source_id = states.source_id
       ORDER BY updated_at DESC LIMIT 1
     ) AS stacks ON true
     WHERE states.deployment_analysis_id = $1`,
    [analysisId]
  );
  const state = stateResult.rows[0];
  if (!state) return null;
  const previous = state.last_seen_commit_sha ?? state.source_current_commit_sha;
  if (!state.source_revision || state.source_revision === previous) {
    await query(
      `UPDATE git_poll_states
       SET deployment_analysis_id = null,
           last_seen_commit_sha = COALESCE($2, last_seen_commit_sha),
           last_success_at = now(), next_poll_at = now() + ($3 || ' seconds')::interval,
           consecutive_failures = 0, last_error = null, updated_at = now()
       WHERE source_id = $1`,
      [state.source_id, state.source_revision, state.polling_interval_seconds]
    );
    return { changed: false };
  }
  try {
    const run = await planDeploymentRunFromAnalysis(
      analysisId,
      { type: "system", id: null },
      `git:${state.source_id}:${state.source_revision}`
    );
    let jobId: string | null = null;
    if (state.auto_deploy) {
      const approved = await approveDeploymentRun(run.id, { type: "system", id: null });
      jobId = approved.job.id;
    }
    await query(
      `UPDATE git_poll_states
       SET deployment_analysis_id = null, last_seen_commit_sha = $2,
           last_success_at = now(), next_poll_at = now() + ($3 || ' seconds')::interval,
           consecutive_failures = 0, last_error = null, updated_at = now()
       WHERE source_id = $1`,
      [state.source_id, state.source_revision, state.polling_interval_seconds]
    );
    return { changed: true, run, jobId };
  } catch (error) {
    await query(
      `UPDATE git_poll_states
       SET deployment_analysis_id = null, next_poll_at = now() + interval '5 minutes',
           consecutive_failures = consecutive_failures + 1, last_error = $2, updated_at = now()
       WHERE source_id = $1`,
      [state.source_id, error instanceof Error ? error.message : String(error)]
    );
    throw error;
  }
}
