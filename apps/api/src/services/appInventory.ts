import { z } from "zod";
import { sanitizeUrlDiagnosticText, resourceKindSchema, type AuthPrincipal, type ResourceSnapshot } from "@composebastion/shared";
import { query } from "../db/pool.js";
import { effectiveGlobalRole, effectiveHostRole, listAuthorizedHostIds } from "./authorization.js";
import { mapResource } from "./mappers.js";
import { listApps } from "./apps.js";

const hostIdsSchema = z.string().max(20000).optional().transform((value) => value === undefined ? undefined : value ? value.split(",") : []).pipe(z.array(z.string().uuid().transform((id) => id.toLowerCase())).max(500).optional());
export const fleetResourceQuerySchema = z.object({
  hostIds: hostIdsSchema, kind: resourceKindSchema.optional(), q: z.string().trim().max(255).default(""),
  offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(100)
});
export const searchQuerySchema = z.object({ hostIds: hostIdsSchema, q: z.string().trim().min(2).max(2048), limit: z.coerce.number().int().min(1).max(50).default(20) });
const publicFields = ["Names", "Image", "State", "Status", "Ports", "Size", "Repository", "Tag", "ID", "CreatedSince", "Containers", "Name", "Driver", "Scope", "IPv6"];
export function inventoryResource(resource: ResourceSnapshot): ResourceSnapshot {
  const data: Record<string, unknown> = {};
  for (const field of publicFields) if (resource.data[field] !== undefined) data[field] = resource.data[field];
  const labels: Record<string, string> = {};
  const raw = resource.data.Labels;
  for (const key of ["com.docker.compose.project", "com.docker.compose.service"]) {
    if (raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as Record<string, unknown>)[key] === "string") labels[key] = String((raw as Record<string, unknown>)[key]);
    if (typeof raw === "string") {
      const pair = raw.split(",").find((pair) => pair.trim().startsWith(`${key}=`));
      if (pair) labels[key] = pair.trim().slice(key.length + 1);
    }
  }
  if (Object.keys(labels).length) data.Labels = labels;
  return { ...resource, data };
}
async function scopedIds(principal: AuthPrincipal, requested?: string[]) {
  const ids = await listAuthorizedHostIds(principal);
  return requested ? ids.filter((id) => requested.includes(id)) : ids;
}
export async function listFleetResources(input: z.infer<typeof fleetResourceQuerySchema>, principal: AuthPrincipal) {
  const ids = await scopedIds(principal, input.hostIds);
  const params = [ids, input.kind ?? null, input.q, input.limit, input.offset];
  const predicate = "host_id = ANY($1::uuid[]) AND ($2::text IS NULL OR kind = $2) AND ($3::text = '' OR strpos(lower(name || ' ' || external_id || ' ' || COALESCE(data->>'Image', '') || ' ' || COALESCE(data->>'Repository', '')), lower($3)) > 0)";
  const [rows, count] = await Promise.all([
    query<any>(`SELECT * FROM resource_snapshots WHERE ${predicate} ORDER BY host_id, kind, name, id LIMIT $4 OFFSET $5`, params),
    query<{ total: string; observed_at: string | null }>(`SELECT count(*)::text AS total, min(updated_at)::text AS observed_at FROM resource_snapshots WHERE ${predicate}`, params.slice(0, 3))
  ]);
  const total = Number(count.rows[0]?.total ?? 0);
  return { resources: rows.rows.map(mapResource).map(inventoryResource), total, observedAt: count.rows[0]?.observed_at ? new Date(count.rows[0].observed_at).toISOString() : null,
    nextOffset: input.offset + rows.rows.length < total ? input.offset + rows.rows.length : null };
}
export async function searchInventory(input: z.infer<typeof searchQuerySchema>, principal: AuthPrincipal) {
  const ids = await scopedIds(principal, input.hostIds);
  const [hosts, resources, apps] = await Promise.all([
    query<{ id: string; name: string; hostname: string }>("SELECT id, name, hostname FROM docker_hosts WHERE id = ANY($1::uuid[]) AND strpos(lower(name || ' ' || hostname || ' ' || COALESCE(browser_address, '')), lower($2)) > 0 ORDER BY name LIMIT $3", [ids, input.q, input.limit]),
    listFleetResources({ hostIds: ids, q: input.q, offset: 0, limit: input.limit }, principal),
    listApps(undefined, principal)
  ]);
  const queryText = input.q.toLowerCase();
  const appResults = apps.filter((app) => ids.includes(app.hostId) && [app.name, app.hostName, ...app.imageReferences, ...(app.connection?.endpoints.map((endpoint) => endpoint.url ?? endpoint.address) ?? [])].join(" ").toLowerCase().includes(queryText))
    .slice(0, input.limit).map((app) => ({ kind: "app", hostId: app.hostId, appId: app.id, label: app.name, detail: app.connection?.primary?.url ?? app.hostName, tab: "apps" }));
  const resourceTabs = { container: "containers", image: "images", network: "networks", volume: "volumes" };
  return { results: [...appResults,
    ...hosts.rows.map((host) => ({ kind: "host", hostId: host.id, label: host.name, detail: host.hostname, tab: "hosts" })),
    ...resources.resources.map((resource) => ({ kind: "resource", hostId: resource.hostId, resourceId: resource.id, label: resource.name, detail: resource.kind, tab: resourceTabs[resource.kind] }))].slice(0, input.limit) };
}


export async function listUnresolvedOperations(principal: AuthPrincipal, requested?: string[]) {
  const ids = await scopedIds(principal, requested);
  const global = !!effectiveGlobalRole(principal);
  const rows = await query<any>(`WITH terminal AS (
    SELECT jobs.id, jobs.host_id, jobs.type, jobs.status, jobs.error, jobs.created_at, hosts.tags,
      row_number() OVER (PARTITION BY jobs.host_id, split_part(jobs.type, '.', 1),
        COALESCE(jobs.payload->>'containerId', jobs.payload->>'stackId', jobs.payload->>'appId',
          jobs.payload->>'recoveryPointId', jobs.payload->>'sourceId', jobs.payload->>'volumeName',
          jobs.payload->>'analysisId', jobs.payload->>'sourcePath', jobs.payload->>'workingDir', 'host')
        ORDER BY jobs.created_at DESC, jobs.id DESC) AS position
    FROM operation_jobs AS jobs LEFT JOIN docker_hosts AS hosts ON hosts.id = jobs.host_id
    WHERE jobs.status IN ('completed', 'failed')
      AND (jobs.host_id = ANY($1::uuid[]) OR ($2::boolean AND jobs.host_id IS NULL AND jobs.type LIKE 'system.%'))
  ) SELECT * FROM terminal WHERE status = 'failed' AND
    (position = 1 OR error LIKE '%WORKER_LOST%' OR error LIKE '%REMOTE_OUTCOME_UNKNOWN%')
    ORDER BY created_at DESC, id DESC`, [ids, global]);
  return rows.rows.map((row) => {
    const role = row.host_id ? effectiveHostRole(principal, { id: row.host_id, tags: row.tags ?? [] }) : effectiveGlobalRole(principal);
    return { id: row.id, hostId: row.host_id, type: row.type, createdAt: new Date(row.created_at).toISOString(),
      error: role === "viewer" && row.error ? "Operation failed; details require operator access." : (sanitizeUrlDiagnosticText(row.error) as string | null)?.slice(0, 400) ?? null };
  });
}
