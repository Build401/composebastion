import type { ProxySnippet } from "@composebastion/shared";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

type ProxyInput = {
  domains: string[];
  exposedService: string | null;
  exposedPort: number | null;
  tlsDesired: boolean;
  projectName: string;
};

type ComposeService = {
  labels?: Record<string, unknown> | string[];
  networks?: Record<string, unknown> | string[];
  expose?: Array<string | number>;
  ports?: Array<string | number | Record<string, unknown>>;
  [key: string]: unknown;
};

type ComposeDocument = {
  services?: Record<string, ComposeService | null>;
  networks?: Record<string, unknown>;
  [key: string]: unknown;
};

function composeDocument(composeYaml: string) {
  const parsed = parseYaml(composeYaml, { merge: true }) as ComposeDocument | null;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Compose YAML must contain an object");
  if (!parsed.services || typeof parsed.services !== "object") throw new Error("Compose YAML must define services");
  return parsed;
}

function declaredService(document: ComposeDocument, name: string) {
  if (!document.services || !Object.hasOwn(document.services, name)) return null;
  const service = document.services[name];
  return service && typeof service === "object" && !Array.isArray(service) ? service : null;
}

function labelsAsMap(labels: ComposeService["labels"]) {
  const result = new Map<string, string>();
  if (Array.isArray(labels)) {
    for (const entry of labels) {
      if (typeof entry !== "string") continue;
      const separator = entry.indexOf("=");
      result.set(separator < 0 ? entry : entry.slice(0, separator), separator < 0 ? "" : entry.slice(separator + 1));
    }
  } else if (labels && typeof labels === "object") {
    for (const [key, value] of Object.entries(labels)) result.set(key, value === null || value === undefined ? "" : String(value));
  }
  return result;
}

function networksAsMap(networks: ComposeService["networks"]) {
  if (Array.isArray(networks)) return Object.fromEntries(networks.filter((entry): entry is string => typeof entry === "string").map((entry) => [entry, null]));
  return networks && typeof networks === "object" ? { ...networks } : {};
}

export function buildProxySnippets(input: ProxyInput): ProxySnippet {
  const warnings: string[] = [];
  const service = input.exposedService ?? "app";
  const port = input.exposedPort ?? 80;
  const host = input.domains[0] ?? `stack-${input.projectName}.example.com`;
  if (input.domains.length === 0) warnings.push("Add at least one domain before applying reverse-proxy labels.");
  if (!input.exposedService) warnings.push("Exposed service is not set; defaulting to 'app'.");
  if (!input.exposedPort) warnings.push("Exposed port is not set; defaulting to 80.");
  if (input.tlsDesired && input.domains.length === 0) warnings.push("TLS is enabled but no domain is configured.");
  const router = `${input.projectName}-${service}`;
  const traefikLabels = [
    "traefik.enable=true",
    `traefik.http.routers.${router}.rule=Host(\`${host}\`)`,
    `traefik.http.routers.${router}.entrypoints=web`,
    `traefik.http.services.${router}.loadbalancer.server.port=${port}`
  ];
  if (input.tlsDesired) {
    traefikLabels.push(`traefik.http.routers.${router}.entrypoints=websecure`);
    traefikLabels.push(`traefik.http.routers.${router}.tls=true`);
    traefikLabels.push(`traefik.http.routers.${router}.tls.certresolver=letsencrypt`);
  }
  return { traefikLabels, caddySnippet: `${host} {\n  reverse_proxy ${service}:${port}\n}`, warnings };
}

export type ManagedIngressLabels = Record<string, string>;

export function applyManagedIngressLabels(input: {
  composeYaml: string;
  serviceName: string;
  labels: ManagedIngressLabels;
  networkName: string;
  previouslyManagedKeys?: string[];
}) {
  const document = composeDocument(input.composeYaml);
  const service = declaredService(document, input.serviceName);
  if (!service) throw new Error(`Service '${input.serviceName}' was not found in compose YAML`);
  const existing = labelsAsMap(service.labels);
  const owned = new Set(input.previouslyManagedKeys ?? []);
  const collisions = Object.entries(input.labels)
    .filter(([key, value]) => existing.has(key) && existing.get(key) !== value && !owned.has(key))
    .map(([key]) => key);
  if (collisions.length > 0) {
    throw Object.assign(new Error(`ComposeBastion will not overwrite user-owned Traefik labels: ${collisions.join(", ")}`), {
      code: "INGRESS_LABEL_COLLISION",
      statusCode: 409,
      collisions
    });
  }
  for (const [key, value] of Object.entries(input.labels)) existing.set(key, value);
  service.labels = Object.fromEntries(existing);
  service.networks = { ...networksAsMap(service.networks), [input.networkName]: null };
  document.networks = { ...(document.networks ?? {}), [input.networkName]: { external: true, name: input.networkName } };
  return { composeYaml: stringifyYaml(document, { lineWidth: 0 }), managedLabelKeys: Object.keys(input.labels).sort() };
}

export function removeManagedIngressLabels(input: {
  composeYaml: string;
  serviceName: string;
  managedLabelKeys: string[];
}) {
  const document = composeDocument(input.composeYaml);
  const service = declaredService(document, input.serviceName);
  if (!service) throw new Error(`Service '${input.serviceName}' was not found in compose YAML`);
  const labels = labelsAsMap(service.labels);
  for (const key of input.managedLabelKeys) labels.delete(key);
  if (labels.size > 0) service.labels = Object.fromEntries(labels);
  else delete service.labels;
  return stringifyYaml(document, { lineWidth: 0 });
}

export function declaredServicePorts(composeYaml: string, serviceName: string) {
  const document = composeDocument(composeYaml);
  const service = declaredService(document, serviceName);
  if (!service) throw new Error(`Service '${serviceName}' was not found in compose YAML`);
  const ports = new Set<number>();
  for (const exposed of service.expose ?? []) {
    const value = Number(String(exposed).split("/")[0]);
    if (Number.isInteger(value)) ports.add(value);
  }
  for (const published of service.ports ?? []) {
    if (typeof published === "object" && published) {
      const target = Number(published.target);
      if (Number.isInteger(target)) ports.add(target);
      continue;
    }
    const withoutProtocol = String(published).split("/")[0] ?? "";
    const segments = withoutProtocol.split(":");
    const target = Number(segments.at(-1));
    if (Number.isInteger(target)) ports.add(target);
  }
  return [...ports].sort((a, b) => a - b);
}

export function mergeTraefikLabelsIntoCompose(composeYaml: string, serviceName: string, traefikLabels: string[]) {
  const labels = Object.fromEntries(traefikLabels.map((entry) => {
    const separator = entry.indexOf("=");
    return [separator < 0 ? entry : entry.slice(0, separator), separator < 0 ? "" : entry.slice(separator + 1)];
  }));
  return applyManagedIngressLabels({ composeYaml, serviceName, labels, networkName: "composebastion-ingress" }).composeYaml;
}
