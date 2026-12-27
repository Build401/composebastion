import { useSearchParams } from "react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Globe2, Plus, RefreshCw, ShieldOff } from "lucide-react";
import type { ComposeStack, DockerHost, IngressGateway, IngressRoute } from "@composebastion/shared";
import { api, deleteJson, postJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { useConfirm } from "../ConfirmProvider.js";
import { useToast } from "../ToastProvider.js";
import { ButtonRow, DataTable, EmptyState, Panel, StatusPill } from "../ui/primitives.js";

type GatewayResult = { gateway: IngressGateway; job: { id: string } | null };
type RouteResult = { route: IngressRoute; job: { id: string } };

export function IngressPanel({
  hosts,
  stacks,
  canOperate
}: {
  hosts: DockerHost[];
  stacks: ComposeStack[];
  canOperate: boolean;
}) {
  const action = useAsyncAction();
  const { confirm } = useConfirm();
  const { pushToast } = useToast();
  const appliedHost = useRef<string | null>(null);
  const appliedStack = useRef<string | null>(null);
  const [params] = useSearchParams();
  const routeHostId = params.get("host");
  const routeStackId = params.get("stack");
  const [gateways, setGateways] = useState<IngressGateway[]>([]);
  const [routes, setRoutes] = useState<IngressRoute[]>([]);
  const [gatewayForm, setGatewayForm] = useState({
    hostId: hosts[0]?.id ?? "",
    name: "Primary Traefik",
    managementMode: "managed" as "managed" | "existing",
    networkName: "composebastion-ingress",
    acmeEmail: "",
    httpPort: 80,
    httpsPort: 443
  });
  const [routeForm, setRouteForm] = useState({
    gatewayId: "",
    stackId: stacks[0]?.id ?? "",
    serviceName: "",
    domain: "",
    path: "/",
    targetPort: 80,
    tlsEnabled: true
  });

  const load = useCallback(async () => {
    const [gatewayResult, routeResult] = await Promise.all([
      api<{ gateways: IngressGateway[] }>("/api/ingress/gateways"),
      api<{ routes: IngressRoute[] }>("/api/ingress/routes")
    ]);
    setGateways(gatewayResult.gateways);
    setRoutes(routeResult.routes);
  }, []);

  useEffect(() => { void action.run(load).catch(() => undefined); }, [action.run, load]);
  useEffect(() => {
    if (!routeHostId) appliedHost.current = null;
    if (routeHostId && appliedHost.current !== routeHostId && hosts.some((host) => host.id === routeHostId)) { appliedHost.current = routeHostId; setGatewayForm((current) => ({ ...current, hostId: routeHostId })); }
    else if (!gatewayForm.hostId && hosts[0]) setGatewayForm((current) => ({ ...current, hostId: hosts[0]!.id }));
  }, [gatewayForm.hostId, hosts, routeHostId]);
  useEffect(() => {
    if (!routeStackId) appliedStack.current = null;
    if (routeStackId && appliedStack.current !== routeStackId && stacks.some((stack) => stack.id === routeStackId)) { appliedStack.current = routeStackId; setRouteForm((current) => ({ ...current, stackId: routeStackId, gatewayId: "" })); }
    else if (!routeForm.stackId && stacks[0]) setRouteForm((current) => ({ ...current, stackId: stacks[0]!.id }));
  }, [routeForm.stackId, stacks, routeStackId]);

  const routeGateways = useMemo(() => {
    const stack = stacks.find((candidate) => candidate.id === routeForm.stackId);
    return gateways.filter((gateway) => gateway.status !== "disabled" && (!stack || gateway.hostId === stack.hostId));
  }, [gateways, routeForm.stackId, stacks]);

  async function createGateway() {
    const result = await action.run(() => postJson<GatewayResult>("/api/ingress/gateways", {
      ...gatewayForm,
      acmeEmail: gatewayForm.managementMode === "managed" ? gatewayForm.acmeEmail : undefined
    }));
    pushToast(result.job ? "Managed Traefik deployment queued." : "Existing Traefik gateway registered.", "success");
    setRouteForm((current) => ({ ...current, gatewayId: result.gateway.id }));
    await load();
  }

  async function createRoute() {
    const result = await action.run(() => postJson<RouteResult>("/api/ingress/routes", routeForm));
    pushToast(`Route deployment queued${result.route.validationEvidence.warnings.length ? " with DNS warnings" : ""}.`, result.route.validationEvidence.warnings.length ? "info" : "success");
    setRouteForm((current) => ({ ...current, domain: "", path: "/" }));
    await load();
  }

  async function disableRoute(route: IngressRoute) {
    if (!await confirm({
      title: "Disable ingress route",
      tone: "danger",
      confirmLabel: "Disable route",
      message: `Remove only the ComposeBastion-owned labels for ${route.domain}${route.path} and redeploy the stack?`
    })) return;
    await action.run(() => deleteJson(`/api/ingress/routes/${route.id}`));
    pushToast("Route disable deployment queued.", "success");
    await load();
  }

  return (
    <div className="accessWorkspace">
      <Panel title="Traefik gateways" count={gateways.length}>
        <p className="muted">Register an existing Traefik v3 gateway or let ComposeBastion deploy one with HTTP-01 certificates and filtered, read-only Docker discovery.</p>
        <ButtonRow><button onClick={() => void action.run(load).catch(() => undefined)} disabled={action.busy}><RefreshCw size={16} />Refresh</button></ButtonRow>
        {action.error && <div className="notice error" role="alert">{action.error}</div>}
        {gateways.length === 0 ? <EmptyState headline="No ingress gateways" hint="Operators can register or install Traefik below." /> : (
          <DataTable rows={gateways} columns={["Gateway", "Host", "Mode", "Network", "State"]} render={(gateway) => [
            <div key="gateway"><strong>{gateway.name}</strong><small>Traefik v3</small></div>,
            hosts.find((host) => host.id === gateway.hostId)?.name ?? gateway.hostId,
            gateway.managementMode,
            String(gateway.config.networkName ?? "composebastion-ingress"),
            <StatusPill key="status" status={gateway.status} />
          ]} />
        )}
      </Panel>

      {canOperate && (
        <Panel title="Add a gateway">
          <form className="inlineForm" onSubmit={(event) => { event.preventDefault(); void createGateway().catch(() => undefined); }}>
            <select aria-label="Ingress gateway host" value={gatewayForm.hostId} onChange={(event) => setGatewayForm({ ...gatewayForm, hostId: event.target.value })} required>
              <option value="">Select host</option>{hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}
            </select>
            <input aria-label="Ingress gateway name" value={gatewayForm.name} onChange={(event) => setGatewayForm({ ...gatewayForm, name: event.target.value })} required />
            <select aria-label="Ingress gateway management mode" value={gatewayForm.managementMode} onChange={(event) => setGatewayForm({ ...gatewayForm, managementMode: event.target.value as typeof gatewayForm.managementMode })}>
              <option value="managed">Install managed Traefik</option><option value="existing">Register existing Traefik</option>
            </select>
            <input aria-label="Ingress Docker network" value={gatewayForm.networkName} onChange={(event) => setGatewayForm({ ...gatewayForm, networkName: event.target.value })} required />
            {gatewayForm.managementMode === "managed" && <>
              <input type="email" aria-label="Let's Encrypt email" placeholder="ops@example.com" value={gatewayForm.acmeEmail} onChange={(event) => setGatewayForm({ ...gatewayForm, acmeEmail: event.target.value })} required />
              <input type="number" min={1} max={65535} aria-label="Ingress HTTP host port" value={gatewayForm.httpPort} onChange={(event) => setGatewayForm({ ...gatewayForm, httpPort: Number(event.target.value) })} required />
              <input type="number" min={1} max={65535} aria-label="Ingress HTTPS host port" value={gatewayForm.httpsPort} onChange={(event) => setGatewayForm({ ...gatewayForm, httpsPort: Number(event.target.value) })} required />
            </>}
            <button className="primary" disabled={action.busy || hosts.length === 0}><Plus size={17} />Add gateway</button>
          </form>
        </Panel>
      )}

      <Panel title="Managed routes" count={routes.length}>
        <p className="muted">Routes attach the target service to the gateway network and preserve every label not owned by ComposeBastion. DNS mismatches warn; label, service, port, host, and route collisions block deployment.</p>
        {routes.length === 0 ? <EmptyState headline="No managed routes" hint="Create a route after a gateway is ready or pending." /> : (
          <DataTable rows={routes} columns={["Route", "Target", "TLS", "Validation", "State", "Actions"]} render={(route) => [
            <div key="route"><strong>{route.domain}{route.path}</strong><small>{route.healthProbeUrl}</small></div>,
            `${stacks.find((stack) => stack.id === route.stackId)?.name ?? route.stackId} · ${route.serviceName}:${route.targetPort}`,
            route.tlsEnabled ? route.certificateResolver ?? "enabled" : "off",
            route.validationEvidence.warnings.length > 0 ? <span key="warnings" className="inlineStatus warning">{route.validationEvidence.warnings[0]}</span> : "passed",
            <StatusPill key="status" status={route.status} />,
            canOperate ? <button key="disable" className="danger" disabled={action.busy || route.status === "disabled"} onClick={() => void disableRoute(route).catch(() => undefined)}><ShieldOff size={16} />Disable</button> : "—"
          ]} />
        )}
      </Panel>

      {canOperate && (
        <Panel title="Create a managed route">
          <div className="notice"><Globe2 size={16} />The stack picker follows the currently selected Docker host. The selected service must declare its target port under <code>expose</code> or <code>ports</code>.</div>
          <form className="inlineForm" onSubmit={(event) => { event.preventDefault(); void createRoute().catch(() => undefined); }}>
            <select aria-label="Ingress route stack" value={routeForm.stackId} onChange={(event) => setRouteForm({ ...routeForm, stackId: event.target.value, gatewayId: "" })} required>
              <option value="">Select stack</option>{stacks.map((stack) => <option key={stack.id} value={stack.id}>{stack.name}</option>)}
            </select>
            <select aria-label="Ingress route gateway" value={routeForm.gatewayId} onChange={(event) => setRouteForm({ ...routeForm, gatewayId: event.target.value })} required>
              <option value="">Select gateway</option>{routeGateways.map((gateway) => <option key={gateway.id} value={gateway.id}>{gateway.name}</option>)}
            </select>
            <input aria-label="Ingress service name" placeholder="web" value={routeForm.serviceName} onChange={(event) => setRouteForm({ ...routeForm, serviceName: event.target.value })} required />
            <input aria-label="Ingress domain" placeholder="app.example.com" value={routeForm.domain} onChange={(event) => setRouteForm({ ...routeForm, domain: event.target.value.toLowerCase() })} required />
            <input aria-label="Ingress path" value={routeForm.path} onChange={(event) => setRouteForm({ ...routeForm, path: event.target.value })} required />
            <input type="number" min={1} max={65535} aria-label="Ingress target port" value={routeForm.targetPort} onChange={(event) => setRouteForm({ ...routeForm, targetPort: Number(event.target.value) })} required />
            <label className="checkLabel"><input type="checkbox" checked={routeForm.tlsEnabled} onChange={(event) => setRouteForm({ ...routeForm, tlsEnabled: event.target.checked })} />Let's Encrypt TLS</label>
            <button className="primary" disabled={action.busy || stacks.length === 0 || routeGateways.length === 0}><Plus size={17} />Create route</button>
          </form>
        </Panel>
      )}
    </div>
  );
}
