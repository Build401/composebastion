import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { AppPreference, DockerApp, DockerHost, FleetSummary, OperationJob } from "@composebastion/shared";
import { api } from "../../api.js";
import { homeApps, unresolvedJobs } from "../../lib/appExperience.js";
import { AppCards } from "../apps/AppCards.js";
import { ButtonRow, EmptyState, Panel } from "../ui/primitives.js";

export function HomePanel({ apps, hosts, jobs, revision = 0, onShowAll, preferences, layout, onLayout, onConnect, onOpenDetails, onPreference }: {
  revision?: number; onShowAll?: () => void;
  apps: DockerApp[]; hosts: DockerHost[]; jobs: OperationJob[]; preferences: AppPreference[]; layout: "cards" | "list";
  onLayout: (layout: "cards" | "list") => void; onConnect: (app: DockerApp, trigger?: HTMLElement) => void; onOpenDetails: (app: DockerApp, trigger?: HTMLElement) => void;
  onPreference: (app: DockerApp, patch: { pinned?: boolean; opened?: true }) => Promise<void>;
}) {
  const [fleet, setFleet] = useState<FleetSummary | null>(null);
  const [operationProblems, setOperationProblems] = useState<Array<Pick<OperationJob, "id" | "hostId" | "type" | "createdAt" | "error">> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const hostKey = hosts.map((host) => host.id).join(",");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all([
      api<FleetSummary>("/api/fleet/summary", { signal }),
      api<{ operations: NonNullable<typeof operationProblems> }>(`/api/fleet/problems?hostIds=${encodeURIComponent(hostKey)}`, { signal })
    ]).then(([value, problems]) => {
      if (signal.aborted) return;
      setFleet(value);
      setOperationProblems(problems.operations);
      setError(null);
    }).catch((error) => { if (!signal.aborted) setError(String(error)); });
    return () => controller.abort();
  }, [hostKey, revision, retry]);
  const sections = homeApps(apps, preferences);
  const offline = hosts.filter((host) => host.lastStatus === "offline" || fleet?.hosts.some((row) => row.hostId === host.id && (["offline", "stale"].includes(row.connectivity) || row.stale)));
  const unhealthy = apps.filter((app) => ["restarting", "unhealthy"].includes(app.status) || !!app.healthIssue);
  const failures = operationProblems?.filter((job) => !job.hostId || hosts.some((host) => host.id === job.hostId)) ?? unresolvedJobs(jobs);
  const firing = fleet?.hosts.filter((row) => hosts.some((host) => host.id === row.hostId) && row.activeAlerts > 0) ?? [];
  const cards = { preferences, layout, onConnect, onOpenDetails, onPreference };
  return <Panel title="Your apps">
    <div className="appsToolbar"><p>Open an app. Connect to a host. See what needs attention.</p><ButtonRow><button aria-pressed={layout === "cards"} onClick={() => onLayout("cards")}>Cards</button><button aria-pressed={layout === "list"} onClick={() => onLayout("list")}>List</button><Link className="buttonLink" to="/apps">All apps</Link></ButtonRow></div>
    {sections.pinned.length > 0 && <><h4>Pinned</h4><AppCards apps={sections.pinned} {...cards} /></>}
    {sections.recent.length > 0 && <><h4>Recently used</h4><AppCards apps={sections.recent} {...cards} /></>}
    {sections.fallback.length > 0 && <AppCards apps={sections.fallback} {...cards} />}
    {onShowAll ? <EmptyState headline="No hosts in this scope" hint="Adjust the host selection to see your apps." actionLabel="Show all hosts" onAction={onShowAll} />
      : apps.length === 0 && <EmptyState headline="Your apps will appear here" hint="Add a host to discover existing containers, or deploy your first app." />}
    {error && <div className="notice error" role="alert">Some problem information is unavailable. {error} <button type="button" onClick={() => setRetry((value) => value + 1)}>Retry problems</button></div>}
    {(offline.length + unhealthy.length + failures.length + firing.length > 0) && <section className="homeProblems" aria-label="Needs attention"><h4>Needs attention</h4>
      {offline.map((host) => <div key={host.id}><strong>{host.name}</strong><span>Host offline or inventory stale</span><Link to={`/hosts?host=${host.id}`}>View host</Link></div>)}
      {unhealthy.map((app) => <div key={app.id}><strong>{app.name}</strong><span>{app.healthIssue ?? app.status}</span><button className="linkButton" onClick={() => onOpenDetails(app)}>View app</button></div>)}
      {firing.map((row) => <div key={`alerts:${row.hostId}`}><strong>{row.name}</strong><span>{row.activeAlerts} active alert{row.activeAlerts === 1 ? "" : "s"}</span><Link to={`/alerts?host=${row.hostId}`}>View alerts</Link></div>)}
      {failures.map((job) => <div key={job.id}><strong>{hosts.find((host) => host.id === job.hostId)?.name ?? "Workspace"} · {job.type.replaceAll(".", " ")}</strong><span>{job.error ?? "Operation failed"}</span><Link to={`/jobs?job=${job.id}`}>View operation</Link></div>)}
    </section>}
    {apps.some((app) => app.update.status === "update_available") && <details className="homeMaintenance"><summary>Maintenance · {apps.filter((app) => app.update.status === "update_available").length} app updates available</summary>{apps.filter((app) => app.update.status === "update_available").map((app) => <div key={app.id}><span>{app.name}</span><button className="linkButton" onClick={() => onOpenDetails(app)}>View update</button></div>)}</details>}
  </Panel>;
}
