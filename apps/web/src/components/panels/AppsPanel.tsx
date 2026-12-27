import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import type { AppPreference, DockerApp } from "@composebastion/shared";
import { handleTabKeys } from "../../lib/tabKeyboard.js";
import { AppCards } from "../apps/AppCards.js";
import { ButtonRow, EmptyState, Panel } from "../ui/primitives.js";
import { useAuthorization } from "../AuthorizationContext.js";

export type AppDetailSection = "overview" | "connections" | "containers" | "deployment" | "recovery" | "advanced";
const sections: AppDetailSection[] = ["overview", "connections", "containers", "deployment", "recovery", "advanced"];
export function AppsPanel({ apps, scopeHostIds, preferences, layout, onLayout, onConnect, onOpenDetails, onPreference, renderSection, onBack }: {
  apps: DockerApp[]; scopeHostIds: string[]; preferences: AppPreference[]; layout: "cards" | "list";
  onLayout: (layout: "cards" | "list") => void; onConnect: (app: DockerApp, trigger?: HTMLElement) => void; onOpenDetails: (app: DockerApp, trigger?: HTMLElement) => void;
  onPreference: (app: DockerApp, patch: { pinned?: boolean; opened?: true }) => Promise<void>;
  onBack?: () => void;
  renderSection: (app: DockerApp, section: AppDetailSection) => ReactNode;
}) {
  const { canOperate, allowedTabs } = useAuthorization();
  const deployPath = scopeHostIds.length === 1 ? `/deploy?host=${encodeURIComponent(scopeHostIds[0]!)}` : "/deploy";
  const [query, setQuery] = useState("");
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("app");
  const selected = apps.find((app) => selectedId ? app.id === selectedId : app.stackId === params.get("stack"));
  const requested = params.get("section") as AppDetailSection;
  const section = sections.includes(requested) ? requested : params.get("view") === "advanced" ? "advanced" : "overview";
  useEffect(() => { if (selectedId) document.querySelector<HTMLButtonElement>('.appDetailTabs [aria-selected="true"]')?.focus(); }, [selectedId]);
  if (selectedId || params.has("stack")) return <Panel title={selected?.name ?? "App details"}>
    <ButtonRow><button onClick={() => { if (onBack) { onBack(); return; } const next = new URLSearchParams(params); next.delete("app"); next.delete("stack"); next.delete("section"); setParams(next); }}>Back to apps</button>{selected && <small>{selected.hostName} · {selected.status}</small>}</ButtonRow>
    {selected ? <><div className="drawerTabs appDetailTabs" role="tablist" aria-label="App detail sections" onKeyDown={handleTabKeys}>{sections.map((item) => <button key={item} id={`app-tab-${item}`} role="tab" aria-selected={item === section} aria-controls="app-detail-content" className={item === section ? "active" : ""} onClick={() => { const next = new URLSearchParams(params); next.set("section", item); setParams(next); }}>{item[0]!.toUpperCase() + item.slice(1)}</button>)}</div><div id="app-detail-content" role="tabpanel" aria-labelledby={`app-tab-${section}`}>{renderSection(selected, section)}</div></> : <EmptyState headline="App unavailable" hint="The app may have been removed or your host access may have changed." />}
  </Panel>;
  const normalized = query.trim().toLowerCase();
  const visible = apps.filter((app) => scopeHostIds.includes(app.hostId) && [app.name, app.hostName, ...app.imageReferences, ...(app.connection?.endpoints.map((endpoint) => endpoint.url ?? endpoint.address) ?? [])].join(" ").toLowerCase().includes(normalized));
  return <Panel title="Apps" count={visible.length}>
    <div className="appsToolbar"><input type="search" aria-label="Find apps" placeholder="Find an app, host, image, or address" value={query} onChange={(event) => setQuery(event.target.value)} /><ButtonRow><button aria-pressed={layout === "cards"} onClick={() => onLayout("cards")}>Cards</button><button aria-pressed={layout === "list"} onClick={() => onLayout("list")}>List</button>{canOperate && <><Link className="buttonLink primary" to={deployPath}>Deploy an app</Link></>}</ButtonRow></div>
    <details className="appCatalogTools"><summary>Deployment and advanced tools</summary><div className="workspaceSubnav">{canOperate && <Link to={deployPath}>New deployment</Link>}{allowedTabs.has("catalog") && <Link to="/catalog">Templates</Link>}{allowedTabs.has("deploy") && <Link to={deployPath + (deployPath.includes("?") ? "&" : "?") + "view=library"}>Library</Link>}<Link to="/deployments">History</Link>{canOperate && <><Link to="/deployments?view=automation">Automation</Link><Link to="/apps?view=advanced">Advanced tools</Link></>}</div></details>
    {visible.length ? <AppCards apps={visible} preferences={preferences} layout={layout} onConnect={onConnect} onOpenDetails={onOpenDetails} onPreference={onPreference} /> : <EmptyState headline="No matching apps" hint="Choose another host scope, adjust the search, or add a host." />}
  </Panel>;
}
