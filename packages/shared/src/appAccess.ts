import { z } from "zod";

export const browserAddressSchema = z.string().trim().min(1).max(255).refine((value) => {
  try {
    const url = new URL(`http://${value.includes(":") && !value.startsWith("[") ? `[${value}]` : value}`);
    return !url.username && !url.password && !url.port && url.pathname === "/" && !url.search && !url.hash && !/[\s/\\?#@]/.test(value);
  } catch { return false; }
}, "Use an IP address or hostname without a scheme, port, or path");

export const appUrlSchema = z.string().trim().min(1).max(2048).refine((value) => {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && ["http:", "https:"].includes(url.protocol) && !!url.hostname && !url.username && !url.password && !/[\x00-\x20\x7f]/.test(value);
  } catch { return false; }
}, "Use an absolute HTTP or HTTPS URL without embedded credentials");

export const appAccessInputSchema = z.object({
  preferredUrl: appUrlSchema.refine((value) => {
    try { return !loopback(new URL(value).hostname); } catch { return false; }
  }, "Use an address reachable from your browser, outside the Docker host loopback interface").nullable().default(null),
  endpointId: z.string().min(1).max(1024).nullable().default(null),
  protocol: z.enum(["http", "https"]).nullable().default(null)
}).refine((value) => !value.protocol || !!value.endpointId, "Select an endpoint before choosing its protocol");
export type AppAccessInput = z.infer<typeof appAccessInputSchema>;

export const appEndpointSchema = z.object({
  id: z.string(), address: z.string(), url: z.string().nullable(),
  protocol: z.enum(["http", "https"]).nullable(), transport: z.enum(["tcp", "udp"]),
  category: z.enum(["lan", "managed_domain", "loopback", "internal", "unknown"]),
  source: z.enum(["published", "managed", "saved", "internal"]),
  serviceName: z.string(), containerId: z.string().nullable(),
  containerPort: z.number().nullable(), hostPort: z.number().nullable(),
  verified: z.literal(false).default(false)
});
export type AppEndpoint = z.infer<typeof appEndpointSchema>;
export const appConnectionSchema = z.object({
  endpoints: z.array(appEndpointSchema).default([]), primary: appEndpointSchema.nullable().default(null),
  settings: appAccessInputSchema.default({ preferredUrl: null, endpointId: null, protocol: null })
});
export type AppConnection = z.infer<typeof appConnectionSchema>;

export const appPreferenceInputSchema = z.object({ pinned: z.boolean().optional(), opened: z.literal(true).optional() }).strict();
export const appPreferenceSchema = z.object({ hostId: z.string(), accessKey: z.string(), pinned: z.boolean(), lastOpenedAt: z.string().nullable() });
export type AppPreference = z.infer<typeof appPreferenceSchema>;
export const uiPreferencesSchema = z.object({
  layout: z.enum(["cards", "list"]).default("cards"),
  hostScope: z.enum(["all", "selected", "custom"]).default("all"),
  selectedHostId: z.string().uuid().transform((id) => id.toLowerCase()).nullable().default(null),
  customHostIds: z.array(z.string().uuid().transform((id) => id.toLowerCase())).max(500).default([])
});
export type UiPreferences = z.infer<typeof uiPreferencesSchema>;

export type PortBinding = { bindAddress: string | null; hostPort: number | null; containerPort: number; transport: "tcp" | "udp" };
export function parsePortBindings(ports: string): PortBinding[] {
  const result: PortBinding[] = [];
  for (const raw of ports.split(/,\s*/)) {
    const match = /^(?:(\[[^\]]+\]|[^\s]+):)?(?:(\d+)->)?(\d+)\/(tcp|udp)$/.exec(raw.trim());
    if (!match) continue;
    const hostPort = match[2] ? Number(match[2]) : null;
    const containerPort = Number(match[3]);
    if (containerPort < 1 || containerPort > 65535 || (hostPort !== null && (hostPort < 1 || hostPort > 65535))) continue;
    result.push({ bindAddress: match[1]?.replace(/^\[|\]$/g, "") ?? null, hostPort, containerPort, transport: match[4] as "tcp" | "udp" });
  }
  return result;
}

function addressHost(host: string) { return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host; }
function loopback(host: string) {
  const value = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (value === "localhost" || /^127\./.test(value)) return true;
  try {
    const normalized = new URL(`http://${addressHost(value)}`).hostname.replace(/^\[|\]$/g, "");
    return normalized === "::1" || /^::ffff:7f[0-9a-f]{2}:/.test(normalized);
  } catch { return false; }
}
const webPorts = new Set([80, 81, 3000, 5000, 8000, 8080, 8081, 8096, 2283]);
const tlsPorts = new Set([443, 8443, 9443]);
export function containerEndpoints(
  host: { hostname: string; browserAddress?: string | null },
  container: { externalId: string; name: string; data: Record<string, unknown> },
  serviceName = container.name.replace(/^\//, "")
): AppEndpoint[] {
  const seen = new Set<string>();
  const bindings = parsePortBindings(String(container.data.Ports ?? ""));
  const ports = [...bindings, ...bindings.filter((port) => port.hostPort !== null).map((port) => ({ ...port, bindAddress: null, hostPort: null }))];
  return ports.flatMap((port) => {
    const wildcard = !port.bindAddress || port.bindAddress === "0.0.0.0" || port.bindAddress === "::";
    const targetHost = wildcard ? host.browserAddress || host.hostname : port.bindAddress!;
    const internal = port.hostPort === null;
    const category = internal ? "internal" : loopback(targetHost) ? "loopback" : "lan";
    const id = `${serviceName}:${port.containerPort}/${port.transport}:${internal ? "internal" : wildcard ? "*" : port.bindAddress}:${port.hostPort ?? ""}`;
    if (seen.has(id)) return [];
    seen.add(id);
    const protocol = port.transport !== "tcp" || internal ? null : tlsPorts.has(port.containerPort) ? "https" : webPorts.has(port.containerPort) ? "http" : null;
    const address = internal ? `${serviceName}:${port.containerPort}` : `${addressHost(targetHost)}:${port.hostPort}`;
    return [{ id, address, url: protocol && appUrlSchema.safeParse(`${protocol}://${address}`).success ? `${protocol}://${address}` : null, protocol, transport: port.transport, category,
      source: internal ? "internal" : "published", serviceName, containerId: container.externalId,
      containerPort: port.containerPort, hostPort: port.hostPort, verified: false } satisfies AppEndpoint];
  });
}

export function resolveAppConnection(endpoints: AppEndpoint[], settings: AppAccessInput = { preferredUrl: null, endpointId: null, protocol: null }): AppConnection {
  const resolved = endpoints.map((endpoint) => {
    if (endpoint.id !== settings.endpointId || !settings.protocol || endpoint.transport !== "tcp" || endpoint.category === "internal") return endpoint;
    let url = `${settings.protocol}://${endpoint.address}`;
    if (endpoint.source === "managed" && endpoint.url) {
      const managed = new URL(endpoint.url);
      managed.protocol = `${settings.protocol}:`;
      url = managed.href;
    }
    return { ...endpoint, protocol: settings.protocol, url: appUrlSchema.safeParse(url).success ? url : null };
  });
  if (settings.preferredUrl && !loopback(new URL(settings.preferredUrl).hostname)) {
    const url = new URL(settings.preferredUrl);
    const saved: AppEndpoint = { id: "saved", address: settings.preferredUrl, url: settings.preferredUrl, protocol: url.protocol === "https:" ? "https" : "http",
      transport: "tcp", category: "unknown", source: "saved", serviceName: "Preferred URL", containerId: null, containerPort: null, hostPort: null, verified: false };
    return { endpoints: [saved, ...resolved], primary: saved, settings };
  }
  const eligible = (e: AppEndpoint) => !!e.url && e.category !== "loopback" && e.category !== "internal";
  const primary = resolved.find((e) => e.id === settings.endpointId && eligible(e))
    ?? resolved.find((e) => e.category === "lan" && eligible(e))
    ?? resolved.find((e) => e.category === "managed_domain" && eligible(e)) ?? null;
  return { endpoints: resolved, primary, settings };
}

export function logicalAppKey(projectName: string | null, containerName: string, hostId?: string) {
  const host = hostId ? `${hostId}:` : "";
  return projectName ? `compose:${host}${projectName}` : `container:${host}${containerName.replace(/^\//, "")}`;
}

/** Keep a container row's addresses tied to that container, even inside a multi-service app. */
export function containerConnection(host: { hostname: string; browserAddress?: string | null }, container: { externalId: string; name: string; data: Record<string, unknown> }, app?: { containerIds: string[]; connection?: AppConnection }) {
  if (!app?.connection) return resolveAppConnection(containerEndpoints(host, container));
  const members = app.connection.endpoints.filter((endpoint) => endpoint.containerId === container.externalId);
  const raw = container.data.Labels;
  const service = typeof raw === "string" ? raw.split(",").find((label) => label.trim().startsWith("com.docker.compose.service="))?.split("=").slice(1).join("=")
    : raw && typeof raw === "object" ? (raw as Record<string, unknown>)["com.docker.compose.service"] : undefined;
  const names = new Set([...members.map((endpoint) => endpoint.serviceName), String(service ?? container.name).replace(/^\//, "")]);
  const routes = app.connection.endpoints.filter((endpoint) => endpoint.source === "managed" && names.has(endpoint.serviceName));
  return resolveAppConnection([...members, ...routes], { ...app.connection.settings, preferredUrl: app.containerIds.length === 1 ? app.connection.settings.preferredUrl : null });
}
