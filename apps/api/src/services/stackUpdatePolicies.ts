import {
  compareReleaseVersions,
  isStableReleaseVersion,
  parseReleaseVersion
} from "@composebastion/shared";
import { query, withTransaction } from "../db/pool.js";
import { writeAuditEvent } from "./audit.js";
import {
  checkImageUpdatesForHost,
  findRegistryAuthForReference
} from "./imageUpdates.js";
import { inspectServiceImagesFromCompose } from "./composeImages.js";
import {
  fetchRegistryManifestDigests,
  fetchRegistryTags,
  parseImageReference
} from "./registryManifest.js";
import {
  enqueueJobInTransaction,
  lockComposeStackForMutation,
  notifyJobQueued
} from "./jobs.js";
import { recordStackVersionInTransaction } from "./stackVersions.js";

type UpdateChannel = "digest" | "patch" | "minor";

type ImageUpdateRow = {
  image_reference: string;
  remote_digest: string | null;
  status: string;
};

type PlannedImageUpdate = {
  service: string;
  currentReference: string;
  targetReference: string;
  lockedReference: string;
  digest: string;
};

function normalizedChannel(value: unknown): UpdateChannel {
  return value === "patch" || value === "minor" ? value : "digest";
}

function versionParts(value: string) {
  const parsed = parseReleaseVersion(value);
  if (!parsed || !isStableReleaseVersion(parsed)) return null;
  const [major, minor, patch] = parsed.split(".").map(Number);
  return { parsed, major: major!, minor: minor!, patch: patch! };
}

export function selectAllowedUpdateTag(
  currentTag: string,
  tags: string[],
  channel: Exclude<UpdateChannel, "digest">
) {
  const current = versionParts(currentTag);
  if (!current) return null;
  return tags
    .map((tag) => ({ tag, version: versionParts(tag) }))
    .filter((candidate): candidate is { tag: string; version: NonNullable<ReturnType<typeof versionParts>> } => {
      if (!candidate.version) return false;
      if (candidate.version.major !== current.major) return false;
      if (channel === "patch" && candidate.version.minor !== current.minor) return false;
      return (compareReleaseVersions(candidate.version.parsed, current.parsed) ?? 0) > 0;
    })
    .sort((left, right) =>
      compareReleaseVersions(right.version.parsed, left.version.parsed) ?? 0
    )[0]?.tag ?? null;
}

function replaceImageTag(imageReference: string, tag: string) {
  const withoutDigest = imageReference.split("@", 1)[0]!;
  const slash = withoutDigest.lastIndexOf("/");
  const colon = withoutDigest.lastIndexOf(":");
  const repository = colon > slash
    ? withoutDigest.slice(0, colon)
    : withoutDigest;
  return `${repository}:${tag}`;
}

function lockedImageReference(imageReference: string, digest: string) {
  const normalizedDigest = digest.replace(/^sha256:/, "");
  if (!/^[a-f0-9]{64}$/.test(normalizedDigest)) {
    throw new Error(`Registry returned an invalid digest for ${imageReference}`);
  }
  return `${imageReference.split("@", 1)[0]}@sha256:${normalizedDigest}`;
}

async function planVersionUpdate(
  service: string,
  imageReference: string,
  channel: Exclude<UpdateChannel, "digest">
): Promise<PlannedImageUpdate | null> {
  const parsed = parseImageReference(imageReference);
  if (parsed.digest || !versionParts(parsed.tag)) return null;
  const auth = await findRegistryAuthForReference(imageReference);
  const tags = await fetchRegistryTags(imageReference, auth ?? undefined);
  const targetTag = selectAllowedUpdateTag(parsed.tag, tags, channel);
  if (!targetTag) return null;
  const targetReference = replaceImageTag(imageReference, targetTag);
  const manifest = await fetchRegistryManifestDigests(
    targetReference,
    auth ?? undefined
  );
  return {
    service,
    currentReference: imageReference,
    targetReference,
    lockedReference: lockedImageReference(targetReference, manifest.digest),
    digest: manifest.digest.replace(/^sha256:/, "")
  };
}

function planDigestUpdate(
  service: string,
  imageReference: string,
  update: ImageUpdateRow | undefined
): PlannedImageUpdate | null {
  if (update?.status !== "update_available" || !update.remote_digest) return null;
  return {
    service,
    currentReference: imageReference,
    targetReference: imageReference,
    lockedReference: lockedImageReference(imageReference, update.remote_digest),
    digest: update.remote_digest.replace(/^sha256:/, "")
  };
}

async function planStackImageUpdates(
  stack: { compose_yaml: string; env?: string | null; update_policy_channel?: unknown },
  updateRows: ImageUpdateRow[]
) {
  const channel = normalizedChannel(stack.update_policy_channel);
  const inspection = inspectServiceImagesFromCompose(
    stack.compose_yaml,
    stack.env ?? ""
  );
  if (inspection.unresolved) return [];
  const rows = new Map(updateRows.map((row) => [row.image_reference, row]));
  const versionPlans = new Map<string, Promise<PlannedImageUpdate | null>>();
  const planned: PlannedImageUpdate[] = [];
  for (const service of inspection.services) {
    const parsed = parseImageReference(service.image);
    if (channel !== "digest" && !parsed.digest && versionParts(parsed.tag)) {
      let versionPlan = versionPlans.get(service.image);
      if (!versionPlan) {
        versionPlan = planVersionUpdate(service.service, service.image, channel);
        versionPlans.set(service.image, versionPlan);
      }
      const resolved = await versionPlan;
      if (resolved) planned.push({ ...resolved, service: service.service });
      continue;
    }
    const digestPlan = planDigestUpdate(
      service.service,
      service.image,
      rows.get(service.image)
    );
    if (digestPlan) planned.push(digestPlan);
  }
  return planned;
}

export async function runStackUpdatePolicies() {
  const stacks = await query<any>(
    `SELECT * FROM compose_stacks
     WHERE update_policy_enabled = true
       AND status IN ('deployed', 'created')
     ORDER BY updated_at ASC`
  );

  let triggered = 0;
  for (const stack of stacks.rows) {
    const inspection = inspectServiceImagesFromCompose(
      stack.compose_yaml,
      stack.env ?? ""
    );
    if (inspection.services.length === 0 || inspection.unresolved) continue;

    await checkImageUpdatesForHost(stack.host_id);
    const references = [...new Set(inspection.services.map((item) => item.image))];
    const available = await query<ImageUpdateRow>(
      `SELECT image_reference, remote_digest, status
       FROM image_update_checks
       WHERE host_id = $1
         AND image_reference = ANY($2::text[])
       ORDER BY image_reference ASC`,
      [stack.host_id, references]
    );
    const plan = await planStackImageUpdates(stack, available.rows);
    if (plan.length === 0) continue;

    const scheduled = await withTransaction(async (client) => {
      const current = await lockComposeStackForMutation<any>(client, stack.id);
      if (
        !current
        || !current.update_policy_enabled
        || !["deployed", "created"].includes(String(current.status))
        || current.compose_yaml !== stack.compose_yaml
        || (current.env ?? "") !== (stack.env ?? "")
        || normalizedChannel(current.update_policy_channel)
          !== normalizedChannel(stack.update_policy_channel)
      ) {
        return null;
      }

      const imageOverrides = Object.fromEntries(
        plan.map((item) => [item.service, item.lockedReference])
      );
      const channel = normalizedChannel(current.update_policy_channel);
      await recordStackVersionInTransaction(client, {
        stackId: current.id,
        composeYaml: current.compose_yaml,
        env: current.env ?? "",
        source: "deploy",
        note: `Auto-update policy (${channel}) will deploy ${plan.length} locked image(s)`
      });
      const job = await enqueueJobInTransaction(client, {
        type: "compose.deploy",
        hostId: current.host_id,
        payload: {
          stackId: current.id,
          pullBeforeDeploy: true,
          imageOverrides
        }
      });
      await writeAuditEvent({
        userId: null,
        hostId: current.host_id,
        action: "compose.auto_update",
        targetKind: "compose_stack",
        targetId: current.id,
        details: {
          channel,
          images: plan.map((item) => ({
            service: item.service,
            from: item.currentReference,
            to: item.targetReference,
            digest: item.digest
          })),
          jobId: job.id
        }
      }, client);
      return { job };
    });
    if (!scheduled) continue;
    await notifyJobQueued(scheduled.job.id);
    triggered += 1;
  }

  return { checked: stacks.rows.length, triggered };
}
