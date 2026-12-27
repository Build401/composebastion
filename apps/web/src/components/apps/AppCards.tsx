import { Copy, ExternalLink, Star } from "lucide-react";
import type { AppPreference, DockerApp } from "@composebastion/shared";
import { preferenceFor } from "../../lib/appExperience.js";
import { useToast } from "../ToastProvider.js";

export function AppCards({ apps, preferences, layout, onConnect, onOpenDetails, onPreference }: {
  apps: DockerApp[]; preferences: AppPreference[]; layout: "cards" | "list";
  onConnect: (app: DockerApp, trigger?: HTMLElement) => void; onOpenDetails: (app: DockerApp, trigger?: HTMLElement) => void;
  onPreference: (app: DockerApp, patch: { pinned?: boolean; opened?: true }) => Promise<void>;
}) {
  const { pushToast } = useToast();
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); pushToast("URL copied", "success"); }
    catch { pushToast("Clipboard unavailable. Open Connect and select the address to copy it.", "error"); }
  }
  return <div className={`appCatalog appCatalog-${layout}`}>{apps.map((app) => {
    const primary = app.connection?.primary;
    const multiple = (app.connection?.endpoints.filter((endpoint) =>
      endpoint.url && endpoint.category !== "loopback" && endpoint.category !== "internal").length ?? 0) > 1;
    const pinned = preferenceFor(app, preferences)?.pinned ?? false;
    return <article className="appCatalogItem" key={`${app.hostId}|${app.accessKey ?? app.id}`}>
      <div className="appCatalogIdentity"><button className="linkButton appNameButton" data-app-key={app.accessKey ?? app.id} data-app-action="details" onClick={(event) => onOpenDetails(app, event.currentTarget)}>{app.name}</button><span className={`appRuntimeStatus ${app.status}`}>{app.status}</span>
        <button className="appPin" title={`${pinned ? "Unpin" : "Pin"} ${app.name}`} aria-label={`${pinned ? "Unpin" : "Pin"} ${app.name}`} aria-pressed={pinned} onClick={() => void onPreference(app, { pinned: !pinned })}><Star size={16} fill={pinned ? "currentColor" : "none"} /></button>
      </div>
      <small>{app.hostName}{app.containerCount !== undefined ? ` · ${app.containerCount} container${app.containerCount === 1 ? "" : "s"}` : ""}</small>
      <div className="appCatalogAddress">{primary ? <><code>{primary.url}</code><small>{multiple && `${primary.serviceName} · `}{primary.source === "saved" ? "Saved URL" : primary.source === "managed" ? "Managed route" : "Suggested address"} · Unverified{multiple && " · Choose an address in Connect"}</small></> : <span>{app.connection?.endpoints.some((endpoint) => endpoint.category === "loopback") ? "Host-local access only" : app.connection?.endpoints.some((endpoint) => endpoint.hostPort) ? "Choose a web protocol in Connect" : "No browser endpoint configured"}</span>}</div>
      <div className="appCatalogActions">{primary?.url && <><a className="buttonLink primary" href={primary.url} target="_blank" rel="noreferrer" onClick={() => void onPreference(app, { opened: true })}><ExternalLink size={15} />Open</a><button aria-label={`Copy URL for ${app.name}`} onClick={() => { void onPreference(app, { opened: true }); void copy(primary.url!); }}><Copy size={15} />Copy</button></>}
        <button data-app-key={app.accessKey ?? app.id} data-app-action="connect" onClick={(event) => onConnect(app, event.currentTarget)}>Connect</button>
      </div>
    </article>;
  })}</div>;
}
