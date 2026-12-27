import { isIP } from "node:net";
import { promises as dns } from "node:dns";
import { v4 as uuid } from "uuid";
import type { AuthPrincipal, IngressGateway, IngressRoute, IngressValidationEvidence } from "@composebastion/shared";
import { ingressGatewayCreateSchema, ingressRouteCreateSchema } from "@composebastion/shared";
import type { PoolClient } from "pg";
import { stringify as stringifyYaml } from "yaml";
import { query, withTransaction } from "../db/pool.js";
import { hostScopeSql } from "./authorization.js";
import { emitProductEvent } from "./productEvents.js";
import { enqueueJobInTransaction, lockComposeStackForMutation, notifyJobQueued } from "./jobs.js";
import { recordStackVersionInTransaction } from "./stackVersions.js";
import {
  applyManagedIngressLabels,
  declaredServicePorts,
  removeManagedIngressLabels
} from "./proxySnippets.js";

type Actor = { type: "user" | "service_account"; id: string };
type LookupAddress = { address: string };
type AddressLookup = (hostname: string) => Promise<LookupAddress[]>;

const lookupAddresses: AddressLookup = async (hostname) => {
  if (isIP(hostname)) return [{ address: hostname }];
  return dns.lookup(hostname, { all: true });
};

function iso(value: Date | string) {
  return new Date(value).toISOString();
}

function mapGateway(row: any): IngressGateway {
  return {
    id: row.id,
    hostId: row.host_id,
    name: row.name,
    provider: "traefik_v3",
    managementMode: row.management_mode,
    status: row.status,
    composeStackId: row.compose_stack_id ?? null,
    config: row.config ?? {},
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

function mapRoute(row: any): IngressRoute {
  const evidence = row.validation_evidence ?? {};
  return {
    id: row.id,
    gatewayId: row.gateway_id,
    hostId: row.host_id,
    stackId: row.stack_id,
    serviceName: row.service_name,
    domain: row.domain,
    path: row.path,
    targetPort: Number(row.target_port),
    tlsEnabled: row.tls_enabled,
    certificateResolver: row.certificate_resolver ?? null,
    healthProbeUrl: row.health_probe_url ?? null,
    managedLabelKeys: row.managed_label_keys ?? [],
    status: row.status,
    validationEvidence: {
      checkedAt: evidence.checkedAt ?? iso(row.updated_at),
      blockers: Array.isArray(evidence.blockers) ? evidence.blockers : [],
      warnings: Array.isArray(evidence.warnings) ? evidence.warnings : [],
      checks: evidence.checks && typeof evidence.checks === "object" ? evidence.checks : {}
    },
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

function publishedPorts(value: unknown, result = new Set<number>()): Set<number> {
  if (Array.isArray(value)) {
    for (const item of value) publishedPorts(item, result);
    return result;
  }
  if (!value || typeof value !== "object") return result;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (["PublicPort", "HostPort", "published", "PublishedPort"].includes(key)) {
      const port = Number(item);
      if (Number.isInteger(port) && port > 0 && port <= 65535) result.add(port);
    }
    publishedPorts(item, result);
  }
  return result;
}

export function findPublishedPortConflicts(snapshots: unknown[], requestedPorts: number[]) {
  const used = new Set<number>();
  for (const snapshot of snapshots) publishedPorts(snapshot, used);
  return requestedPorts.filter((port) => used.has(port));
}

export function existingTraefikUsesNetwork(
  snapshots: Array<{ name?: string; data: unknown }>,
  networkName: string
) {
  return snapshots.some((snapshot) => {
    const data = snapshot.data && typeof snapshot.data === "object" ? snapshot.data as Record<string, any> : {};
    const identity = [snapshot.name, data.Name, data.Names, data.Image, data.Config?.Image]
      .filter((value): value is string => typeof value === "string")
      .join(" ")
      .toLowerCase();
    const networks = data.NetworkSettings?.Networks ?? data.Networks ?? {};
    return identity.includes("traefik") && networks && typeof networks === "object" && networkName in networks;
  });
}

const dockerApiFilter = `events {}
http {
  server {
    listen 2375;
    server_tokens off;
    location ~ ^/(?:v[0-9.]+/)?(?:_ping|version|info|events|containers/json|containers/[^/]+/json|networks|networks/[^/]+)$ {
      limit_except GET HEAD { deny all; }
      proxy_http_version 1.1;
      proxy_set_header Connection "";
      proxy_buffering off;
      proxy_read_timeout 3600s;
      proxy_pass http://docker_socket_proxy:2375;
    }
    location / { return 403; }
  }
}`;

export function buildManagedTraefikCompose(input: {
  networkName: string;
  httpPort: number;
  httpsPort: number;
  acmeEmail: string;
}) {
  return stringifyYaml({
    services: {
      docker_socket_proxy: {
        image: "ghcr.io/tecnativa/docker-socket-proxy:v0.5.0",
        restart: "unless-stopped",
        read_only: true,
        security_opt: ["no-new-privileges:true"],
        environment: {
          CONTAINERS: 1,
          NETWORKS: 1,
          EVENTS: 1,
          PING: 1,
          VERSION: 1,
          INFO: 1,
          POST: 0
        },
        volumes: ["/var/run/docker.sock:/var/run/docker.sock:ro"],
        networks: ["docker_api_backend"]
      },
      docker_api_filter: {
        image: "nginx:1.29-alpine",
        restart: "unless-stopped",
        read_only: true,
        security_opt: ["no-new-privileges:true"],
        depends_on: ["docker_socket_proxy"],
        configs: [{ source: "docker_api_filter", target: "/etc/nginx/nginx.conf", mode: 292 }],
        tmpfs: ["/var/cache/nginx", "/var/run"],
        networks: ["docker_api_backend", "docker_api_frontend"]
      },
      traefik: {
        image: "traefik:v3.7",
        restart: "unless-stopped",
        read_only: true,
        security_opt: ["no-new-privileges:true"],
        depends_on: ["docker_api_filter"],
        command: [
          "--providers.docker=true",
          "--providers.docker.endpoint=http://docker_api_filter:2375",
          "--providers.docker.exposedbydefault=false",
          `--providers.docker.network=${input.networkName}`,
          "--entrypoints.web.address=:80",
          "--entrypoints.websecure.address=:443",
          "--certificatesresolvers.letsencrypt.acme.httpchallenge=true",
          "--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web",
          `--certificatesresolvers.letsencrypt.acme.email=${input.acmeEmail}`,
          "--certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json",
          "--api.dashboard=false",
          "--accesslog=true"
        ],
        ports: [`${input.httpPort}:80`, `${input.httpsPort}:443`],
        volumes: ["letsencrypt:/letsencrypt"],
        networks: ["docker_api_frontend", "ingress"]
      }
    },
    configs: { docker_api_filter: { content: dockerApiFilter } },
    volumes: { letsencrypt: {} },
    networks: {
      docker_api_backend: { internal: true },
      docker_api_frontend: { internal: true },
      ingress: { name: input.networkName }
    }
  }, { lineWidth: 0 });
}

function routerLabels(input: {
  routeId: string;
  domain: string;
  path: string;
  targetPort: number;
  networkName: string;
  tlsEnabled: boolean;
  certificateResolver: string | null;
}) {
  const key = `cb-${input.routeId.replace(/-/g, "").slice(0, 12)}`;
  const rule = input.path === "/"
    ? `Host(\`${input.domain}\`)`
    : `Host(\`${input.domain}\`) && PathPrefix(\`${input.path}\`)`;
  const labels: Record<string, string> = {
    "traefik.enable": "true",
    "traefik.docker.network": input.networkName,
    [`traefik.http.routers.${key}.rule`]: rule,
    [`traefik.http.routers.${key}.entrypoints`]: input.tlsEnabled ? "websecure" : "web",
    [`traefik.http.routers.${key}.service`]: key,
    [`traefik.http.services.${key}.loadbalancer.server.port`]: String(input.targetPort)
  };
  if (input.tlsEnabled) {
    labels[`traefik.http.routers.${key}.tls`] = "true";
    labels[`traefik.http.routers.${key}.tls.certresolver`] = input.certificateResolver ?? "letsencrypt";
  }
  return labels;
}

export async function validateIngressDns(
  domain: string,
  hostName: string,
  lookup: AddressLookup = lookupAddresses
) {
  const warnings: string[] = [];
  let domainAddresses: string[] = [];
  let hostAddresses: string[] = [];
  try {
    domainAddresses = (await lookup(domain)).map((row) => row.address);
  } catch {
    warnings.push(`DNS for ${domain} does not resolve yet.`);
  }
  try {
    hostAddresses = (await lookup(hostName)).map((row) => row.address);
  } catch {
    warnings.push(`The selected host address ${hostName} could not be resolved for a DNS comparison.`);
  }
  if (domainAddresses.length > 0 && hostAddresses.length > 0 && !domainAddresses.some((address) => hostAddresses.includes(address))) {
    warnings.push(`DNS for ${domain} does not currently point to the selected Docker host.`);
  }
  return { warnings, domainAddresses, hostAddresses };
}

export async function listIngressGateways(principal: AuthPrincipal) {
  const scope = hostScopeSql(principal, "hosts", 1);
  const result = await query<any>(
    `SELECT gateways.*
     FROM ingress_gateways AS gateways
     JOIN docker_hosts AS hosts ON hosts.id = gateways.host_id
     WHERE hosts.deleted_at IS NULL AND ${scope.sql}
     ORDER BY gateways.name, gateways.id`,
    scope.params
  );
  return result.rows.map(mapGateway);
}

export async function listIngressRoutes(principal: AuthPrincipal) {
  const scope = hostScopeSql(principal, "hosts", 1);
  const result = await query<any>(
    `SELECT routes.*
     FROM ingress_routes AS routes
     JOIN docker_hosts AS hosts ON hosts.id = routes.host_id
     WHERE hosts.deleted_at IS NULL AND ${scope.sql}
     ORDER BY routes.domain, routes.path, routes.id`,
    scope.params
  );
  return result.rows.map(mapRoute);
}

export async function createIngressGateway(
  input: unknown,
  actor: Actor,
  idempotencyKey: string | null = null,
  onCreated?: (client: PoolClient, gateway: IngressGateway) => Promise<void>
) {
  const parsed = ingressGatewayCreateSchema.parse(input);
  if (parsed.managementMode === "managed") {
    const snapshots = await query<{ data: unknown }>(
      "SELECT data FROM resource_snapshots WHERE host_id = $1 AND kind = 'container'",
      [parsed.hostId]
    );
    const conflicts = findPublishedPortConflicts(snapshots.rows.map((row) => row.data), [parsed.httpPort, parsed.httpsPort]);
    if (conflicts.length > 0) {
      throw Object.assign(new Error(`Managed Traefik cannot start because host port${conflicts.length > 1 ? "s" : ""} ${conflicts.join(", ")} ${conflicts.length > 1 ? "are" : "is"} already published.`), { statusCode: 409 });
    }
  }
  const result = await withTransaction(async (client) => {
    const host = (await client.query<any>("SELECT id FROM docker_hosts WHERE id = $1 AND deleted_at IS NULL FOR SHARE", [parsed.hostId])).rows[0];
    if (!host) throw Object.assign(new Error("Docker host not found."), { statusCode: 404 });
    const gatewayId = uuid();
    let composeStackId: string | null = null;
    let job: Awaited<ReturnType<typeof enqueueJobInTransaction>> | null = null;
    if (parsed.managementMode === "managed") {
      composeStackId = uuid();
      const composeYaml = buildManagedTraefikCompose({
        networkName: parsed.networkName,
        httpPort: parsed.httpPort,
        httpsPort: parsed.httpsPort,
        acmeEmail: parsed.acmeEmail!
      });
      await client.query(
        `INSERT INTO compose_stacks (id, host_id, name, project_name, compose_yaml, env)
         VALUES ($1, $2, $3, 'composebastion-ingress', $4, '')`,
        [composeStackId, parsed.hostId, "ComposeBastion managed Traefik", composeYaml]
      );
      await recordStackVersionInTransaction(client, {
        stackId: composeStackId,
        composeYaml,
        env: "",
        source: "ingress",
        createdBy: actor.type === "user" ? actor.id : null,
        note: "Managed Traefik gateway created"
      });
    }
    const inserted = await client.query<any>(
      `INSERT INTO ingress_gateways
       (id, host_id, name, management_mode, status, compose_stack_id, config, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        gatewayId,
        parsed.hostId,
        parsed.name,
        parsed.managementMode,
        parsed.managementMode === "managed" ? "pending" : "ready",
        composeStackId,
        {
          networkName: parsed.networkName,
          httpPort: parsed.httpPort,
          httpsPort: parsed.httpsPort,
          acmeEmail: parsed.acmeEmail ?? null,
          certificateResolver: "letsencrypt",
          challenge: "http-01",
          dockerApiAccess: parsed.managementMode === "managed" ? "exact-path-filtered-socket-proxy" : "operator-managed"
        },
        actor.type === "user" ? actor.id : null
      ]
    );
    if (composeStackId) {
      job = await enqueueJobInTransaction(client, {
        type: "compose.deploy",
        hostId: parsed.hostId,
        payload: { stackId: composeStackId, pullBeforeDeploy: true }
      }, actor.type === "user" ? actor.id : null, idempotencyKey ? `ingress.gateway:${actor.type}:${actor.id}:${idempotencyKey}` : null);
    }
    const gateway = mapGateway(inserted.rows[0]);
    await emitProductEvent({
      eventType: "ingress.gateway.created",
      severity: "info",
      aggregateType: "ingress_gateway",
      aggregateId: gateway.id,
      hostId: gateway.hostId,
      actorType: actor.type,
      actorId: actor.id,
      payload: { managementMode: gateway.managementMode, deploymentJobId: job?.id ?? null }
    }, client);
    await onCreated?.(client, gateway);
    return { gateway, job };
  }).catch((error) => {
    if ((error as { code?: string }).code === "23505") {
      throw Object.assign(new Error(parsed.managementMode === "managed"
        ? "This host already has a managed ComposeBastion ingress stack or a gateway with that name."
        : "This host already has a gateway with that name."), { statusCode: 409 });
    }
    throw error;
  });
  if (result.job) await notifyJobQueued(result.job.id);
  return result;
}

export async function createIngressRoute(
  input: unknown,
  actor: Actor,
  idempotencyKey: string | null = null,
  onCreated?: (client: PoolClient, route: IngressRoute) => Promise<void>
) {
  const parsed = ingressRouteCreateSchema.parse(input);
  const context = await query<any>(
    `SELECT gateways.*, hosts.hostname
     FROM ingress_gateways AS gateways
     JOIN docker_hosts AS hosts ON hosts.id = gateways.host_id
     WHERE gateways.id = $1 AND hosts.deleted_at IS NULL`,
    [parsed.gatewayId]
  );
  const gatewayContext = context.rows[0];
  if (!gatewayContext) throw Object.assign(new Error("Ingress gateway not found."), { statusCode: 404 });
  const dnsEvidence = await validateIngressDns(parsed.domain, gatewayContext.hostname);
  const routeId = uuid();
  const result = await withTransaction(async (client) => {
    const gateway = (await client.query<any>("SELECT * FROM ingress_gateways WHERE id = $1 FOR UPDATE", [parsed.gatewayId])).rows[0];
    if (!gateway || gateway.status === "disabled") throw Object.assign(new Error("Ingress gateway is unavailable."), { statusCode: 409 });
    const stack = await lockComposeStackForMutation<any>(client, parsed.stackId);
    if (!stack) throw Object.assign(new Error("Compose stack not found."), { statusCode: 404 });
    if (stack.host_id !== gateway.host_id) throw Object.assign(new Error("The gateway and stack must be on the same Docker host."), { statusCode: 409 });
    const networkName = String(gateway.config?.networkName ?? "composebastion-ingress");
    if (gateway.management_mode === "existing") {
      const inventory = await client.query<{ name: string; data: unknown }>(
        "SELECT name, data FROM resource_snapshots WHERE host_id = $1 AND kind = 'container'",
        [gateway.host_id]
      );
      if (!existingTraefikUsesNetwork(inventory.rows, networkName)) {
        throw Object.assign(new Error(`No Traefik container connected to Docker network '${networkName}' is visible in the latest host inventory. Sync the host or connect the gateway before creating routes.`), { statusCode: 409 });
      }
    }
    const availablePorts = declaredServicePorts(stack.compose_yaml, parsed.serviceName);
    if (!availablePorts.includes(parsed.targetPort)) {
      throw Object.assign(new Error(`Service '${parsed.serviceName}' does not declare target port ${parsed.targetPort}. Add it under expose or ports before creating the route.`), { statusCode: 409 });
    }
    const duplicate = await client.query(
      "SELECT id FROM ingress_routes WHERE gateway_id = $1 AND domain = $2 AND path = $3 AND status <> 'disabled'",
      [parsed.gatewayId, parsed.domain, parsed.path]
    );
    if (duplicate.rows[0]) throw Object.assign(new Error("That domain and path already has an active route on this gateway."), { statusCode: 409 });
    const labels = routerLabels({
      routeId,
      domain: parsed.domain,
      path: parsed.path,
      targetPort: parsed.targetPort,
      networkName,
      tlsEnabled: parsed.tlsEnabled,
      certificateResolver: parsed.certificateResolver
    });
    const applied = applyManagedIngressLabels({
      composeYaml: stack.compose_yaml,
      serviceName: parsed.serviceName,
      labels,
      networkName
    });
    const healthProbeUrl = `${parsed.tlsEnabled ? "https" : "http"}://${parsed.domain}${parsed.path}`;
    const evidence: IngressValidationEvidence = {
      checkedAt: new Date().toISOString(),
      blockers: [],
      warnings: dnsEvidence.warnings,
      checks: {
        sameHost: true,
        serviceExists: true,
        targetPortDeclared: true,
        sharedNetworkAttached: true,
        routeUnique: true,
        labelsOwned: true,
        domainAddresses: dnsEvidence.domainAddresses,
        hostAddresses: dnsEvidence.hostAddresses
      }
    };
    await client.query("UPDATE compose_stacks SET compose_yaml = $2, updated_at = now() WHERE id = $1", [stack.id, applied.composeYaml]);
    await recordStackVersionInTransaction(client, {
      stackId: stack.id,
      composeYaml: applied.composeYaml,
      env: stack.env ?? "",
      source: "ingress",
      createdBy: actor.type === "user" ? actor.id : null,
      note: `Added managed route ${parsed.domain}${parsed.path}`
    });
    const inserted = await client.query<any>(
      `INSERT INTO ingress_routes
       (id, gateway_id, host_id, stack_id, service_name, domain, path, target_port,
        tls_enabled, certificate_resolver, health_probe_url, managed_label_keys,
        status, validation_evidence, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [
        routeId,
        gateway.id,
        gateway.host_id,
        stack.id,
        parsed.serviceName,
        parsed.domain,
        parsed.path,
        parsed.targetPort,
        parsed.tlsEnabled,
        parsed.certificateResolver,
        healthProbeUrl,
        applied.managedLabelKeys,
        evidence.warnings.length > 0 ? "warning" : "pending",
        evidence,
        actor.type === "user" ? actor.id : null
      ]
    );
    const job = await enqueueJobInTransaction(client, {
      type: "compose.deploy",
      hostId: stack.host_id,
      payload: { stackId: stack.id, pullBeforeDeploy: false }
    }, actor.type === "user" ? actor.id : null, idempotencyKey ? `ingress.route.create:${actor.type}:${actor.id}:${idempotencyKey}` : null);
    const route = mapRoute(inserted.rows[0]);
    await emitProductEvent({
      eventType: "ingress.route.created",
      severity: evidence.warnings.length > 0 ? "warning" : "info",
      aggregateType: "ingress_route",
      aggregateId: route.id,
      hostId: route.hostId,
      actorType: actor.type,
      actorId: actor.id,
      payload: { stackId: route.stackId, domain: route.domain, path: route.path, deploymentJobId: job.id, warnings: evidence.warnings }
    }, client);
    await onCreated?.(client, route);
    return { route, job };
  }).catch((error) => {
    if ((error as { code?: string }).code === "23505") {
      throw Object.assign(new Error("That domain and path already has a route on this gateway."), { statusCode: 409 });
    }
    throw error;
  });
  await notifyJobQueued(result.job.id);
  return result;
}

export async function disableIngressRoute(
  routeId: string,
  actor: Actor,
  idempotencyKey: string | null = null,
  onDisabled?: (client: PoolClient, route: IngressRoute) => Promise<void>
) {
  const result = await withTransaction(async (client) => {
    const routeRow = (await client.query<any>("SELECT * FROM ingress_routes WHERE id = $1 FOR UPDATE", [routeId])).rows[0];
    if (!routeRow) return null;
    if (routeRow.status === "disabled") return { route: mapRoute(routeRow), job: null };
    const stack = await lockComposeStackForMutation<any>(client, routeRow.stack_id);
    if (!stack) throw Object.assign(new Error("Compose stack not found."), { statusCode: 404 });
    const composeYaml = removeManagedIngressLabels({
      composeYaml: stack.compose_yaml,
      serviceName: routeRow.service_name,
      managedLabelKeys: routeRow.managed_label_keys ?? []
    });
    await client.query("UPDATE compose_stacks SET compose_yaml = $2, updated_at = now() WHERE id = $1", [stack.id, composeYaml]);
    await recordStackVersionInTransaction(client, {
      stackId: stack.id,
      composeYaml,
      env: stack.env ?? "",
      source: "ingress",
      createdBy: actor.type === "user" ? actor.id : null,
      note: `Disabled managed route ${routeRow.domain}${routeRow.path}`
    });
    const disabled = await client.query<any>("UPDATE ingress_routes SET status = 'disabled', updated_at = now() WHERE id = $1 RETURNING *", [routeId]);
    const job = await enqueueJobInTransaction(client, {
      type: "compose.deploy",
      hostId: stack.host_id,
      payload: { stackId: stack.id, pullBeforeDeploy: false }
    }, actor.type === "user" ? actor.id : null, idempotencyKey ? `ingress.route.disable:${actor.type}:${actor.id}:${idempotencyKey}` : null);
    const route = mapRoute(disabled.rows[0]);
    await emitProductEvent({
      eventType: "ingress.route.disabled",
      severity: "info",
      aggregateType: "ingress_route",
      aggregateId: route.id,
      hostId: route.hostId,
      actorType: actor.type,
      actorId: actor.id,
      payload: { deploymentJobId: job.id }
    }, client);
    await onDisabled?.(client, route);
    return { route, job };
  });
  if (result?.job) await notifyJobQueued(result.job.id);
  return result;
}

export async function activeIngressHealthProbe(stackId: string) {
  const result = await query<{ health_probe_url: string }>(
    `SELECT health_probe_url
     FROM ingress_routes
     WHERE stack_id = $1
       AND status IN ('pending', 'active', 'warning')
       AND health_probe_url IS NOT NULL
     ORDER BY tls_enabled DESC, created_at
     LIMIT 1`,
    [stackId]
  );
  return result.rows[0]?.health_probe_url ?? null;
}

export async function reconcileIngressDeployment(stackId: string, succeeded: boolean, error?: string | null) {
  await withTransaction(async (client) => {
    const gateway = await client.query<any>(
      `UPDATE ingress_gateways
       SET status = $2, updated_at = now(),
           config = CASE WHEN $3::text IS NULL THEN config - 'lastError' ELSE config || jsonb_build_object('lastError', $3::text) END
       WHERE compose_stack_id = $1 AND status <> 'disabled'
       RETURNING *`,
      [stackId, succeeded ? "ready" : "failed", error ?? null]
    );
    const routes = await client.query<any>(
      `UPDATE ingress_routes
       SET status = CASE
         WHEN $2::boolean THEN CASE WHEN jsonb_array_length(COALESCE(validation_evidence->'warnings', '[]'::jsonb)) > 0 THEN 'warning' ELSE 'active' END
         ELSE 'failed'
       END,
       updated_at = now(),
       validation_evidence = CASE WHEN $3::text IS NULL THEN validation_evidence - 'deploymentError' ELSE validation_evidence || jsonb_build_object('deploymentError', $3::text) END
       WHERE stack_id = $1 AND status <> 'disabled'
       RETURNING *`,
      [stackId, succeeded, error ?? null]
    );
    for (const row of [...gateway.rows, ...routes.rows]) {
      const isGateway = "management_mode" in row;
      await emitProductEvent({
        eventType: succeeded ? `ingress.${isGateway ? "gateway" : "route"}.ready` : `ingress.${isGateway ? "gateway" : "route"}.failed`,
        severity: succeeded ? "info" : "critical",
        aggregateType: isGateway ? "ingress_gateway" : "ingress_route",
        aggregateId: row.id,
        hostId: row.host_id,
        actorType: "system",
        payload: error ? { error } : {}
      }, client);
    }
  });
}
