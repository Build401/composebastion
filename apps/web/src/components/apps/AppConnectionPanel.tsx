import { Link } from "react-router";
import { useEffect, useState } from "react";
import { appAccessInputSchema, containerEndpoints, resolveAppConnection, type AppConnection, type AppEndpoint, type DockerApp, type DockerHost } from "@composebastion/shared";
import { Copy, ExternalLink, Save, Terminal } from "lucide-react";
import { putJson } from "../../api.js";
import { useAuthorization } from "../AuthorizationContext.js";
import { ButtonRow } from "../ui/primitives.js";

export function AppConnectionPanel({ app, host, onChanged, onContainer, onTerminal, onOpened }: {
  app: DockerApp; host?: DockerHost; onChanged: () => Promise<void>;
  onContainer?: (id: string, section: "logs" | "exec") => void;
  onTerminal?: (host: DockerHost, returnFocus: HTMLElement) => void;
  onOpened?: () => void;
}) {
  const { canOperate, canUseTerminal } = useAuthorization();
  const connection = app.connection ?? resolveAppConnection(containerEndpoints({ hostname: app.hostHostname }, { externalId: app.primaryContainerId ?? "", name: app.name, data: { Ports: app.ports } }));
  const primary = connection.primary?.source === "saved" ? resolveAppConnection(connection.endpoints.filter((endpoint) => endpoint.source !== "saved"), { ...connection.settings, preferredUrl: null }).primary : connection.primary;
  const defaultCommandId = primary?.containerId ?? connection.endpoints.find((endpoint) => endpoint.serviceName === primary?.serviceName && endpoint.containerId)?.containerId ?? app.primaryContainerId;
  const [commandId, setCommandId] = useState(defaultCommandId);
  useEffect(() => { setCommandId(defaultCommandId); }, [app.id, defaultCommandId]);
  const commandTarget = commandId && app.containerIds.includes(commandId) ? commandId : defaultCommandId;
  const server = {
    url: connection.settings.preferredUrl ?? "",
    endpointId: connection.settings.endpointId ?? "",
    protocol: connection.settings.protocol ?? connection.endpoints.find((endpoint) => endpoint.id === connection.settings.endpointId)?.protocol ?? "http"
  };
  type Fields = typeof server;
  const signature = JSON.stringify(server);
  const [draft, setDraft] = useState<{ appId: string; base: string; fields: Fields } | null>(null);
  const edit = draft?.appId === app.id ? draft : null;
  const conflict = edit && edit.base !== signature;
  const { url, endpointId, protocol } = edit?.fields ?? server;
  function change(patch: Partial<Fields>) {
    const fields = { ...(edit?.fields ?? server), ...patch };
    setDraft(JSON.stringify(fields) === signature ? null : { appId: app.id, base: edit?.base ?? signature, fields });
    setStatus("");
  }
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function copy(value: string) {
    onOpened?.();
    try { await navigator.clipboard.writeText(value); setStatus("Address copied."); setError(""); }
    catch { setError("Clipboard access is unavailable. Select the address below to copy it."); }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (conflict || busy) return; setBusy(true); setError("");
    try { const input = appAccessInputSchema.safeParse({ preferredUrl: url.trim() || null, endpointId: endpointId || null, protocol: endpointId ? protocol : null }); if (!input.success) throw new Error(input.error.issues[0]?.message ?? "Check the connection settings"); await putJson<{ connection: AppConnection }>(`/api/apps/${encodeURIComponent(app.id)}/access`, input.data); setDraft(null); await onChanged(); setStatus("Connection settings saved."); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  const categoryLabel: Record<AppEndpoint["category"], string> = { lan: "LAN / VPN", managed_domain: "Managed domain", loopback: "Host-local only", internal: "Docker network only", unknown: "Saved URL" };
  return <section className="appConnections" aria-label={`Connections for ${app.name}`}>
    <p className="formHint">Addresses are discovered or configured. Browser reachability is unverified.</p>
    {error && <div className="notice error" role="alert">{error}</div>}
    {status && <div className="notice success" role="status">{status}</div>}
    {connection.endpoints.length === 0 && <p>No published or configured endpoint. Add a preferred URL if this app uses an external proxy.</p>}
    {connection.endpoints.map((endpoint) => <div className="appEndpoint" key={endpoint.id}>
      <div><strong>{endpoint.serviceName || app.name}{endpoint.id === connection.primary?.id ? " · Preferred" : ""}</strong><small>{categoryLabel[endpoint.category]} · {endpoint.source === "published" && endpoint.protocol ? `Suggested ${endpoint.protocol.toUpperCase()}` : endpoint.protocol?.toUpperCase() ?? endpoint.transport.toUpperCase()}</small></div>
      <input className="endpointAddress" aria-label={`${endpoint.category === "internal" ? "Internal address" : "Address"} for ${endpoint.serviceName || app.name}`} value={endpoint.url ?? endpoint.address} readOnly onFocus={(event) => event.target.select()} />
      <ButtonRow><button onClick={() => void copy(endpoint.url ?? endpoint.address)} aria-label={`Copy ${endpoint.url ?? endpoint.address}`}><Copy size={15} />Copy</button>
        {endpoint.url && endpoint.category !== "internal" && endpoint.category !== "loopback" && <a className="buttonLink" href={endpoint.url} target="_blank" rel="noreferrer" onClick={onOpened}><ExternalLink size={15} />Open</a>}
      </ButtonRow>
    </div>)}
    {app.containerIds.length > 1 && onContainer && <label className="connectionCommandTarget">Command container<select aria-label="Command container" value={commandTarget ?? ""} onChange={(event) => setCommandId(event.target.value)}>{app.containerIds.map((id) => <option key={id} value={id}>{connection.endpoints.find((endpoint) => endpoint.containerId === id)?.serviceName ?? id.slice(0, 12)}</option>)}</select></label>}
    <ButtonRow>
      {canOperate && app.stackId && <Link className="buttonLink" to={`/ingress?host=${app.hostId}&stack=${app.stackId}`}>Manage domains</Link>}
      {commandTarget && onContainer && <button onClick={() => { onContainer(commandTarget!, "logs"); onOpened?.(); }}>Logs</button>}
      {canOperate && commandTarget && onContainer && <button onClick={() => { onContainer(commandTarget!, "exec"); onOpened?.(); }}><Terminal size={15} />Run command</button>}
      {canUseTerminal && host?.connectionMode === "ssh" && !host.tags.includes("demo") && onTerminal && <button onClick={(event) => { onTerminal(host, event.currentTarget); onOpened?.(); }}><Terminal size={15} />Host terminal</button>}
    </ButtonRow>
    {host?.connectionMode === "ssh" && <div className="appEndpoint"><strong>Host SSH</strong><code>ssh -p {host.port} {host.username}@{host.hostname.includes(":") ? `[${host.hostname}]` : host.hostname}</code></div>}
    {canOperate && <details className="appAccessEditor"><summary>Edit connection settings</summary><form onSubmit={(event) => void save(event)}>
      {conflict && <div role="alert" className="notice warning">
        Connection settings changed while you were editing.
        <ButtonRow>
          <button type="button" onClick={() => setDraft(null)}>Load server settings</button>
          <button type="button" onClick={() => setDraft({ ...edit, base: signature })}>Keep my edits</button>
        </ButtonRow>
      </div>}
      <label>Preferred URL<input type="url" aria-label="Preferred app URL" placeholder="http://192.0.2.20:8080" value={url} disabled={busy} onChange={(event) => change({ url: event.target.value })} /></label>
      <label>Preferred endpoint<select aria-label="Preferred endpoint" value={endpointId} disabled={busy} onChange={(event) => { const selected = connection.endpoints.find((endpoint) => endpoint.id === event.target.value); change({ endpointId: event.target.value, protocol: selected?.protocol ?? "http" }); }}><option value="">Automatic · LAN first</option>{connection.endpoints.filter((endpoint) => endpoint.source !== "saved" && endpoint.transport === "tcp" && endpoint.category !== "internal" && endpoint.category !== "loopback").map((endpoint) => <option value={endpoint.id} key={endpoint.id}>{endpoint.serviceName}: {endpoint.address}</option>)}</select></label>
      {endpointId && <label>Web protocol<select aria-label="Web protocol" value={protocol} disabled={busy} onChange={(event) => change({ protocol: event.target.value as "http" | "https" })}><option value="http">HTTP</option><option value="https">HTTPS</option></select></label>}
      <small>A preferred URL overrides endpoint selection. Clear both to restore automatic selection.</small>
      <button className="primary" disabled={busy || Boolean(conflict)}><Save size={15} />{busy ? "Saving…" : "Save connection"}</button>
    </form></details>}
  </section>;
}
