import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useAppExperience } from "../hooks/useAppExperience.js";
import { AppConnectionPanel } from "./apps/AppConnectionPanel.js";
import { HomePanel } from "./panels/HomePanel.js";
import { AppsPanel, type AppDetailSection } from "./panels/AppsPanel.js";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Upload, X } from "lucide-react";
import { BrandMark } from "./ui/BrandMark.js";
import type {
  AdminUser,
  Backup,
  ComposeStack,
  DockerApp,
  DockerHost,
  FavoriteImage,
  OperationJob,
  RecoveryReadiness,
  ResourceSnapshot
} from "@composebastion/shared";
import { api, postJson } from "../api.js";
import { useAsyncAction } from "../hooks/useAsyncAction.js";
import { useDashboardTab } from "../hooks/useDashboardTab.js";
import { useHostPreference } from "../hooks/useHostPreference.js";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts.js";
import { useContainerUsage } from "../hooks/useContainerUsage.js";
import { containerStateLabel } from "../lib/dockerMetrics.js";
import type { Jobish, JobResult } from "../lib/dashboardTypes.js";
import { getScopedHostIds, jobLabel, roleLabel, sleep } from "../lib/hostScope.js";
import { hostlessTabs, type HostScope } from "../lib/navigation.js";
import type { Theme } from "../lib/theme.js";
import { tabPath } from "../lib/tabRoute.js";
import { Link } from "react-router";
import { useToast } from "./ToastProvider.js";
import { ErrorBoundary } from "./ErrorBoundary.js";
import { HostForm } from "./dashboard/HostForm.js";
import { GlobalSearch } from "./dashboard/GlobalSearch.js";
import { HostSelect } from "./dashboard/HostSelect.js";
import { HostScopeControl } from "./dashboard/HostScopeControl.js";
import { SideNavigation } from "./dashboard/SideNavigation.js";
import type { SearchResult } from "../lib/globalSearch.js";
import type { RecoverySection } from "./panels/RecoveryCenterPanel.js";
import { ButtonRow, SkeletonPanel } from "./ui/primitives.js";
import { captureFocusReturn, restoreAccessibleFocus } from "../lib/focusRestoration.js";
import { authorizationForRole, type AdminSection } from "../lib/authorization.js";
import { AuthorizationProvider } from "./AuthorizationContext.js";

const APP_VERSION = import.meta.env.VITE_APP_VERSION ?? "dev";
const adminTabDefaults = {
  settings: "settings",
  alerts: "alerts",
  registries: "registries",
  users: "users",
  jobs: "jobs",
  audit: "audit"
} as const;

const recoveryTabDefaults = {
  backups: "volume-backups",
  recovery: "points",
  "recovery-move": "move",
  "recovery-schedules": "schedules",
  "recovery-targets": "targets",
  "recovery-runs": "runs",
  "recovery-backups": "volume-backups"
} as const satisfies Record<string, RecoverySection>;

const recoverySectionTabs: Record<RecoverySection, keyof typeof recoveryTabDefaults> = {
  points: "recovery",
  move: "recovery-move",
  schedules: "recovery-schedules",
  targets: "recovery-targets",
  runs: "recovery-runs",
  "volume-backups": "recovery-backups"
};

const AdminPanel = lazy(async () => ({ default: (await import("./panels/AdminPanel.js")).AdminPanel }));
const AccessPanel = lazy(async () => ({ default: (await import("./panels/AccessPanel.js")).AccessPanel }));
const AgentsPanel = lazy(async () => ({ default: (await import("./panels/AgentsPanel.js")).AgentsPanel }));
const CatalogPanel = lazy(async () => ({ default: (await import("./panels/CatalogPanel.js")).CatalogPanel }));
const ContainersPanel = lazy(async () => ({ default: (await import("./panels/ContainersPanel.js")).ContainersPanel }));
const GithubDeployPanel = lazy(async () => ({ default: (await import("./panels/GithubDeployPanel.js")).GithubDeployPanel }));
const DeploymentsPanel = lazy(async () => ({ default: (await import("./panels/DeploymentsPanel.js")).DeploymentsPanel }));
const HostFilesPanel = lazy(async () => ({ default: (await import("./panels/HostFilesPanel.js")).HostFilesPanel }));
const FleetMetricsPanel = lazy(async () => ({ default: (await import("./panels/HostMetricsPanel.js")).FleetMetricsPanel }));
const HostMetricsPanel = lazy(async () => ({ default: (await import("./panels/HostMetricsPanel.js")).HostMetricsPanel }));
const HostsPanel = lazy(async () => ({ default: (await import("./panels/HostsPanel.js")).HostsPanel }));
const HostTerminalDrawer = lazy(async () => ({ default: (await import("./hosts/HostTerminalDrawer.js")).HostTerminalDrawer }));
const ImagesPanel = lazy(async () => ({ default: (await import("./panels/ImagesPanel.js")).ImagesPanel }));
const IngressPanel = lazy(async () => ({ default: (await import("./panels/IngressPanel.js")).IngressPanel }));
const LearnPanel = lazy(async () => ({ default: (await import("./panels/LearnPanel.js")).LearnPanel }));
const NetworksPanel = lazy(async () => ({ default: (await import("./panels/NetworksPanel.js")).NetworksPanel }));
const OverviewPanel = lazy(async () => ({ default: (await import("./panels/OverviewPanel.js")).OverviewPanel }));
const RecoveryCenterPanel = lazy(async () => ({ default: (await import("./panels/RecoveryCenterPanel.js")).RecoveryCenterPanel }));
const ServicesPanel = lazy(async () => ({ default: (await import("./panels/ServicesPanel.js")).ServicesPanel }));
const SshAccessPanel = lazy(async () => ({ default: (await import("./panels/SshAccessPanel.js")).SshAccessPanel }));
const UpdatesPanel = lazy(async () => ({ default: (await import("./panels/UpdatesPanel.js")).UpdatesPanel }));
const VolumesPanel = lazy(async () => ({ default: (await import("./panels/VolumesPanel.js")).VolumesPanel }));

function arrayOrEmpty<T>(value: T[] | undefined | null) {
  return Array.isArray(value) ? value : [];
}

export function Dashboard({ user, theme, onToggleTheme, onLogout }: { user: AdminUser; theme: Theme; onToggleTheme: () => void; onLogout: () => void }) {
  const authorization = authorizationForRole(user.role);
  const navigate = useNavigate();
  const location = useLocation();
  const appReturnRef = useRef<{ path: string; key: string; action: string } | null>(null);
  const restoringAppFocus = useRef(false);
  const [routeParams] = useSearchParams();
  const experience = useAppExperience(user.id);
  const action = useAsyncAction();
  const { pushToast } = useToast();
  const [hosts, setHosts] = useState<DockerHost[]>([]);
  const [resources, setResources] = useState<ResourceSnapshot[]>([]);
  const [stacks, setStacks] = useState<ComposeStack[]>([]);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [jobs, setJobs] = useState<OperationJob[]>([]);
  const [favoriteImages, setFavoriteImages] = useState<FavoriteImage[]>([]);
  const [apps, setApps] = useState<DockerApp[]>([]);
  const [readiness, setReadiness] = useState<RecoveryReadiness[]>([]);
  const hostIds = useMemo(() => hosts.map((host) => host.id), [hosts]);
  const [hostsLoaded, setHostsLoaded] = useState(false);
  const routeHostId = routeParams.get("host");
  const { hostScope, customHostIds } = experience.ui;
  const selectedHostId = useHostPreference(hostIds, experience.ui.selectedHostId, routeHostId, experience.ready && hostsLoaded);
  const [actionTarget, setActionTarget] = useState({ scope: "", id: "" });
  const setHostScope = (scope: HostScope) => {
    setActionTarget({ scope: "", id: "" });
    experience.updateUi({ hostScope: scope });
  };
  const setCustomHostIds = (ids: string[]) => {
    setActionTarget({ scope: "", id: "" });
    experience.updateUi({ customHostIds: ids });
  };
  function selectHost(hostId: string) {
    experience.updateUi({ selectedHostId: hostId, hostScope: "selected" });
    if (routeHostId && routeHostId !== hostId) {
      const next = new URLSearchParams(routeParams);
      for (const name of ["app", "stack", "container", "resource", "host"]) next.delete(name);
      navigate({ pathname: location.pathname, search: next.toString() }, { replace: true });
    }
  }
  const [showHostForm, setShowHostForm] = useState(false);
  const [terminalHost, setTerminalHost] = useState<DockerHost | null>(null);
  const terminalReturnFocusRef = useRef<HTMLElement | null>(null);
  const [activity, setActivity] = useState<string | null>(null);
  const [canceledJob, setCanceledJob] = useState<OperationJob | null>(null);
  const hostUsage = useContainerUsage(location.pathname === "/containers" || (location.pathname === "/apps" && routeParams.get("section") === "containers") ? hosts : []);
  const [optimisticContainerStates, setOptimisticContainerStates] = useState<Record<string, { state: string; timestamp: number }>>({});
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const refreshController = useRef<AbortController | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [loadingInventory, setLoadingInventory] = useState(false);
  const refreshing = loadingSummary || loadingInventory;
  const [sections, setSections] = useState<Record<string, { updated?: number; error?: string }>>({});
  const record = useCallback((name: string, result: PromiseSettledResult<unknown>) => {
    setSections((previous) => ({ ...previous, [name]: result.status === "fulfilled"
      ? { updated: Date.now() }
      : { updated: previous[name]?.updated, error: String(result.reason) } }));
  }, []);
  const clearActivityTimer = useRef<number | null>(null);

  const setOptimisticStates = useCallback((updates: Record<string, string>) => {
    const now = Date.now();
    const stateUpdates = Object.fromEntries(
      Object.entries(updates).map(([id, state]) => [id, { state, timestamp: now }])
    );
    setOptimisticContainerStates((current) => ({ ...current, ...stateUpdates }));
  }, []);


  const selectedHost = hosts.find((host) => host.id === selectedHostId) ?? hosts[0] ?? null;
  const { tab, setTab } = useDashboardTab(Boolean(selectedHost), hostsLoaded, authorization.allowedTabs);
  const scopedHostIds = useMemo(() => getScopedHostIds(hosts, selectedHost?.id ?? selectedHostId, hostScope, customHostIds), [hosts, selectedHost?.id, selectedHostId, hostScope, customHostIds]);
  const scopedHosts = useMemo(() => scopedHostIds.map((hostId) => hosts.find((host) => host.id === hostId)).filter((host): host is DockerHost => Boolean(host)), [hosts, scopedHostIds]);
  const scopeKey = JSON.stringify([hostScope, scopedHostIds]);
  const actionHost = scopedHosts.length === 1 ? scopedHosts[0]
    : scopedHosts.find((host) => actionTarget.scope === scopeKey && host.id === actionTarget.id);
  const deployTarget = scopedHosts.find((host) => host.id === routeHostId) ?? (scopedHosts.length === 1 ? scopedHosts[0] : undefined);
  const deployPath = deployTarget ? `/deploy?host=${encodeURIComponent(deployTarget.id)}` : "/deploy";
  const fleetScope = hostScope !== "selected";
  const scopeTitle = fleetScope
    ? hostScope === "all"
      ? "All Docker hosts"
      : `${scopedHosts.length} selected ${scopedHosts.length === 1 ? "host" : "hosts"}`
    : selectedHost?.name ?? "Add a Docker host";
  const scopeChipLabel = hostScope === "all" ? "All hosts" : hostScope === "custom" ? "Selected hosts" : "Single host";

  const loadSummary = useCallback(async (only?: string) => {
    refreshController.current?.abort();
    const controller = new AbortController();
    refreshController.current = controller;
    const { signal } = controller;
    setLoadingSummary(true);
    async function read<T>(name: string, path: string, apply: (value: T) => void) {
      if (only && only !== name) return;
      try {
        const value = await api<T>(path, { signal });
        if (signal.aborted) return;
        apply(value);
        record(name, { status: "fulfilled", value });
      } catch (reason) {
        if (!signal.aborted) record(name, { status: "rejected", reason });
      }
    }
    await Promise.all([
      read<{ hosts: DockerHost[] }>("Hosts", "/api/hosts", ({ hosts }) => {
        setHosts(arrayOrEmpty(hosts));
        setHostsLoaded(true);
      }),
      read<{ backups: Backup[] }>("Backups", "/api/backups", ({ backups }) => setBackups(arrayOrEmpty(backups))),
      read<{ jobs: OperationJob[] }>("Jobs", "/api/jobs?limit=80", ({ jobs }) => setJobs(arrayOrEmpty(jobs))),
      read<{ images: FavoriteImage[] }>("Favorites", "/api/favorite-images", ({ images }) => setFavoriteImages(arrayOrEmpty(images))),
      read<{ apps: DockerApp[] }>("Apps", "/api/apps", ({ apps }) => setApps(arrayOrEmpty(apps))),
      read<{ readiness: RecoveryReadiness[] }>("Recovery readiness", "/api/recovery/readiness", ({ readiness }) => setReadiness(arrayOrEmpty(readiness)))
    ]);
    if (!signal.aborted) {
      setLoadingSummary(false);
      if (!only || only === "Hosts") setRevision((value) => value + 1);
    }
  }, [record]);
  const refresh = useCallback(() => loadSummary(), [loadSummary]);
  function retrySection(name: string) {
    if (["Resources", "Host details", "Compose stacks"].includes(name)) setRevision((value) => value + 1);
    else void loadSummary(name);
  }

  const detailApp = apps.find((app) => app.id === routeParams.get("app") || (routeParams.get("stack") && app.stackId === routeParams.get("stack")));
  const inventoryKey = JSON.stringify(detailApp && !scopedHostIds.includes(detailApp.hostId)
    ? [...scopedHostIds, detailApp.hostId] : scopedHostIds);
  const resourceTab = ["containers", "images", "volumes", "networks"].includes(tab);
  const inventoryReady = experience.ready && hostsLoaded && revision > 0;
  useEffect(() => {
    if (!inventoryReady) return;
    const inventoryIds: string[] = JSON.parse(inventoryKey);
    const hostId = selectedHostId && inventoryIds.includes(selectedHostId) ? selectedHostId : inventoryIds[0];
    const controller = new AbortController();
    const { signal } = controller;
    async function loadPages() {
      const rows: ResourceSnapshot[] = [];
      let offset: number | null = inventoryIds.length ? 0 : null;
      while (offset !== null) {
        const page = await api<{ resources: ResourceSnapshot[]; nextOffset: number | null }>(
          `/api/fleet/resources?hostIds=${encodeURIComponent(inventoryIds.join(","))}&limit=500&offset=${offset}`, { signal });
        rows.push(...page.resources);
        if (page.nextOffset !== null && page.nextOffset <= offset) throw new Error("Inventory pagination did not advance");
        offset = page.nextOffset;
      }
      return rows;
    }
    async function loadInventory() {
      setLoadingInventory(true);
      const [fleet, details, compose] = await Promise.allSettled([
        loadPages(),
        hostId && inventoryIds.includes(hostId)
          ? api<{ resources: ResourceSnapshot[] }>(`/api/hosts/${hostId}/resources`, { signal }) : Promise.resolve({ resources: [] }),
        hostId ? api<{ stacks: ComposeStack[] }>(`/api/hosts/${hostId}/compose`, { signal }) : Promise.resolve({ stacks: [] })
      ]);
      if (signal.aborted) return;
      setLoadingInventory(false);
      setLoadedScope(inventoryKey);
      record("Resources", fleet);
      record("Host details", details);
      record("Compose stacks", compose);
      if (compose.status === "fulfilled") setStacks(compose.value.stacks);
      else setStacks((previous) => previous.filter((stack) => stack.hostId === hostId));
      if (fleet.status === "fulfilled") {
        const detailById = new Map(details.status === "fulfilled" ? details.value.resources.map((row) => [row.id, row]) : []);
        const nextResources = fleet.value.map((row) => detailById.get(row.id) ?? row);
        setResources(nextResources);
        setOptimisticContainerStates((current) => {
          const next = { ...current };
          let changed = false;
          const now = Date.now();
          for (const [id, record] of Object.entries(next)) {
            if (now - record.timestamp > 15000) {
              delete next[id];
              changed = true;
              continue;
            }
            const container = nextResources.find((r) => r.kind === "container" && r.externalId === id);
            if (container) {
              const actualState = (container.data as any)?.State ?? "";
              if (actualState === record.state || (record.state === "exited" && (actualState === "exited" || actualState === "stopped" || actualState === "dead"))) {
                delete next[id];
                changed = true;
              }
            } else if (record.state === "removing") {
              delete next[id];
              changed = true;
            }
          }
          return changed ? next : current;
        });
      }
    }
    void loadInventory();
    return () => controller.abort();
  }, [inventoryReady, inventoryKey, selectedHostId, revision, record]);

  useKeyboardShortcuts({
    setTab,
    refresh,
    hasHost: Boolean(selectedHost),
    allowedTabs: authorization.allowedTabs
  });

  useEffect(() => {
    void refresh();
    return () => refreshController.current?.abort();
  }, [refresh]);

  useEffect(() => {
    // Route changes close the mobile drawer. Background host reconciliation
    // must not dismiss navigation that the user has just opened.
    setIsSidebarOpen(false);
  }, [tab]);

  useEffect(() => () => {
    if (clearActivityTimer.current) window.clearTimeout(clearActivityTimer.current);
  }, []);

  const waitForJob = useCallback(async (jobId: string) => {
    for (let attempt = 0; attempt < 360; attempt += 1) {
      const result = await api<{ job: OperationJob }>(`/api/jobs/${jobId}`);
      setJobs((current) => [result.job, ...current.filter((job) => job.id !== result.job.id)].slice(0, 80));
      setActivity(`${jobLabel(result.job.type)} ${result.job.status}`);
      if (result.job.status === "completed" || result.job.status === "failed" || result.job.status === "canceled") return result.job;
      await sleep(1_000);
    }
    throw new Error("Job did not finish within six minutes");
  }, []);

  const waitForJobs = useCallback(async (nextJobs: OperationJob[]) => {
    const completed = [];
    for (const job of nextJobs) {
      completed.push(job.status === "canceled" ? job : await waitForJob(job.id));
    }
    return completed;
  }, [waitForJob]);

  const runJob = useCallback(async <T extends Jobish>(request: () => Promise<T>) => {
    if (clearActivityTimer.current) window.clearTimeout(clearActivityTimer.current);
    setCanceledJob(null);
    setActivity("Starting operation");
    try {
      const result = await request();
      const completed: OperationJob[] = [];
      if (result.job) completed.push(...await waitForJobs([result.job]));
      if (result.jobs?.length) completed.push(...await waitForJobs(result.jobs));
      await refresh();
      const canceled = completed.find((job) => job.status === "canceled");
      if (canceled) setCanceledJob(canceled);
      const failed = completed.find((job) => job.status === "failed");
      if (failed) throw new Error(failed.error ?? `${failed.type} failed`);
      if (canceled) throw new Error(`${jobLabel(canceled.type)} canceled`);
      if (completed.length > 0) {
        pushToast(`${jobLabel(completed[completed.length - 1]!.type)} completed`, "success");
      }
      return result;
    } catch (caught) {
      pushToast(caught instanceof Error ? caught.message : String(caught), "error");
      throw caught;
    } finally {
      clearActivityTimer.current = window.setTimeout(() => setActivity(null), 450);
    }
  }, [pushToast, refresh, waitForJob, waitForJobs]);

  const resourcesByKind = useMemo(
    () => ({
      container: resources.filter((resource) => scopedHostIds.includes(resource.hostId) && resource.kind === "container"),
      image: resources.filter((resource) => scopedHostIds.includes(resource.hostId) && resource.kind === "image"),
      network: resources.filter((resource) => scopedHostIds.includes(resource.hostId) && resource.kind === "network"),
      volume: resources.filter((resource) => scopedHostIds.includes(resource.hostId) && resource.kind === "volume")
    }),
    [resources, scopedHostIds]
  );
  const hostContainerCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const container of resourcesByKind.container) counts[container.hostId] = (counts[container.hostId] ?? 0) + 1;
    for (const [hostId, usageRows] of Object.entries(hostUsage)) {
      if (!counts[hostId]) counts[hostId] = usageRows.length;
    }
    return counts;
  }, [resourcesByKind.container, hostUsage]);
  const onlineScopedHosts = scopedHosts.filter((host) => host.lastStatus === "online").length;
  const activeContainers = resourcesByKind.container.filter((container) => containerStateLabel(String((container.data as any).State ?? "")) === "running").length;
  const updatesAvailable = apps.filter((app) => app.update.status === "update_available").length;
  const queuedOrRunningJobs = jobs.filter((job) => job.status === "queued" || job.status === "running").length;
  const failedJobs = jobs.filter((job) => job.status === "failed").length;
  const transitioningContainerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const job of jobs) {
      if (job.status === "queued" || job.status === "running") {
        if (typeof job.payload?.containerId === "string") {
          ids.add(job.payload.containerId);
        }
      }
    }
    return ids;
  }, [jobs]);
  const scopeHealth = scopedHosts.length === 0 ? "unknown" : onlineScopedHosts === scopedHosts.length ? "online" : onlineScopedHosts > 0 ? "checking" : "offline";
  const defaultAdminSection = tab === "admin" ? "settings" : adminTabDefaults[tab as keyof typeof adminTabDefaults];
  const requestedAdminSection = routeParams.get("section") as AdminSection;
  const adminSection = defaultAdminSection && authorization.allowedAdminSections.includes(requestedAdminSection) ? requestedAdminSection : defaultAdminSection;
  const defaultRecoverySection = tab === "migrate" ? "move" : recoveryTabDefaults[tab as keyof typeof recoveryTabDefaults];
  const requestedRecoverySection = routeParams.get("section") as RecoverySection;
  const recoverySection = defaultRecoverySection && ["points", "move", "schedules", "targets", "runs", "volume-backups"].includes(requestedRecoverySection) ? requestedRecoverySection : defaultRecoverySection;
  const showTopbarScope = hosts.length > 0 && tab !== "catalog" && tab !== "files";
  const showTopbarKpis = false;
  const topbarTitle = tab === "home" ? "Home" : tab === "apps" ? "Apps" : tab === "hosts" ? "Hosts" : tab === "settings" || tab === "admin" ? "Settings" : tab === "files" ? "Host Files" : recoverySection ? "Recovery Center" : tab === "catalog" ? "Catalog" : scopeTitle;

  async function logout() {
    try {
      await postJson("/api/auth/logout", {});
      onLogout();
    } catch (caught) {
      pushToast(caught instanceof Error ? caught.message : String(caught), "error");
    }
  }

  async function hostAction(type: string, payload: Record<string, unknown> = {}, hostId = selectedHost?.id) {
    if (!authorization.canOperate) throw new Error("Your role cannot perform Docker mutations");
    if (!hostId) return;
    let targetContainerId: string | null = null;
    if (type.startsWith("container.") && typeof payload.containerId === "string") {
      targetContainerId = payload.containerId;
      const targetState = type === "container.start" || type === "container.restart"
        ? "running"
        : type === "container.stop"
          ? "exited"
          : type === "container.remove"
            ? "removing"
            : null;
      if (targetState) {
        setOptimisticStates({ [targetContainerId]: targetState });
      }
    }
    try {
      await action.run(async () => {
        await runJob(() => postJson<JobResult>(`/api/hosts/${hostId}/actions`, { type, payload }));
      });
    } catch (err) {
      if (targetContainerId) {
        setOptimisticContainerStates((current) => {
          const next = { ...current };
          delete next[targetContainerId!];
          return next;
        });
      }
      throw err;
    }
  }

  function handleSearchPick(result: SearchResult) {
    selectHost(result.hostId);
    setTab(result.tab);
    if (result.kind === "app") { navigate(`/apps?app=${encodeURIComponent(result.appId)}&host=${result.hostId}`); return; }
    if (result.kind === "resource") { navigate(`/${result.tab}?host=${result.hostId}&resource=${encodeURIComponent(result.resourceId)}`); }
  }

  const scopedApps = useMemo(() => apps.filter((app) => scopedHostIds.includes(app.hostId)), [apps, scopedHostIds]);
  const scopedJobs = useMemo(() => jobs.filter((job) => !job.hostId || scopedHostIds.includes(job.hostId)), [jobs, scopedHostIds]);
  function openApp(app: DockerApp, section: AppDetailSection = "overview", trigger?: HTMLElement) {
    const active = trigger ?? document.activeElement as HTMLElement | null;
    appReturnRef.current = { path: location.pathname + location.search, key: app.accessKey ?? app.id, action: active?.dataset.appAction ?? "details" };
    navigate(`/apps?app=${encodeURIComponent(app.id)}&host=${app.hostId}&section=${section}`);
  }
  function closeAppDetails() {
    restoringAppFocus.current = true;
    navigate(appReturnRef.current?.path ?? "/apps");
  }

  // The router may commit the destination after the next animation frame.
  // Look up the new card only after its route has rendered.
  useEffect(() => {
    if (!restoringAppFocus.current) return;
    const back = appReturnRef.current;
    if (location.pathname + location.search !== (back?.path ?? "/apps")) return;
    restoringAppFocus.current = false;
    appReturnRef.current = null;
    const target = back
      ? document.querySelector<HTMLButtonElement>(`[data-app-key="${CSS.escape(back.key)}"][data-app-action="${CSS.escape(back.action)}"]`)
      : null;
    restoreAccessibleFocus(captureFocusReturn(target ?? document.querySelector<HTMLInputElement>('input[aria-label="Find apps"]')));
  }, [location.pathname, location.search]);

  function openAppContainer(app: DockerApp, id: string, section: "logs" | "exec") {
    selectHost(app.hostId);
    navigate(`/containers?host=${app.hostId}&container=${encodeURIComponent(id)}&section=${section}`);
  }
  function renderAppSection(app: DockerApp, section: AppDetailSection) {
    const appHost = hosts.find((host) => host.id === app.hostId);
    const appContainers = resources.filter((container) => container.kind === "container" && container.hostId === app.hostId && app.containerIds.includes(container.externalId));
    const appStacks = stacks.filter((stack) => stack.hostId === app.hostId && (stack.id === app.stackId || stack.projectName === app.projectName));
    if (section === "connections") return <AppConnectionPanel key={app.id} app={app} host={appHost} onChanged={refresh} onContainer={(id, detail) => openAppContainer(app, id, detail)} onTerminal={openHostTerminal} onOpened={() => void experience.updatePreference(app, { opened: true })} />;
    if (section === "containers" && appHost) return <ContainersPanel onAppOpened={(app) => void experience.updatePreference(app, { opened: true })} apps={[app]} host={appHost} hosts={hosts} containers={appContainers} images={resourcesByKind.image} networks={resourcesByKind.network} usage={hostUsage} onAction={hostAction} refresh={refresh} runJob={runJob} />;
    if (section === "recovery") return <RecoveryCenterPanel key={app.id} migrationHosts={hosts} hosts={appHost ? [appHost] : []} apps={[app]} readiness={readiness.filter((item) => item.hostId === app.hostId)} resources={appContainers} backups={backups.filter((backup) => backup.hostId === app.hostId)} jobs={scopedJobs} refresh={refresh} runJob={runJob} appFilter={app} />;
    if (section === "deployment" || section === "advanced") return <><p>{app.source === "git" ? `Git source: ${app.repositoryUrl ?? "Configured privately"}` : `Source: ${app.source}`}</p><ServicesPanel hosts={hosts} apps={[app]} containers={appContainers} images={resourcesByKind.image} stacks={appStacks} readiness={readiness} refresh={refresh} runJob={runJob} onOpenContainers={() => { setHostScope("selected"); navigate(`/containers?host=${app.hostId}&q=${encodeURIComponent(app.projectName ?? app.name)}`); }} /><ButtonRow>{authorization.canOperate && <Link className="buttonLink" to={`/deploy?host=${app.hostId}`}>New deployment</Link>}{app.stackId && <Link className="buttonLink" to={`/deployments?host=${app.hostId}&stack=${app.stackId}`}>Deployment history</Link>}<Link className="buttonLink" to={`/ingress?host=${app.hostId}`}>Domains and gateways</Link></ButtonRow></>;
    return <div className="appOverview"><p><strong>{app.status}</strong> on {app.hostName}</p><p>{app.containerCount ?? app.containerIds.length} containers · {app.source} source</p>{app.update.status === "update_available" && (
      <section className="cardSection">
        <h3>Update available for {app.name}</h3>
        <p>Current version · <code>{app.update.currentVersion || app.update.currentDigest || "Unknown"}</code></p>
        <p>Available version · <code>{app.update.availableVersion || app.update.remoteDigest || "Unknown"}</code></p>
        {authorization.canOperate ? <Link className="buttonLink" to={`/apps?app=${encodeURIComponent(app.id)}&host=${app.hostId}&section=deployment`}>Review deployment</Link>
          : <p>Ask a host operator to review this update.</p>}
      </section>
    )}{app.healthIssue && <div className="notice error" role="alert">{app.healthIssue}</div>}{app.connection?.primary?.url && <div className="appEndpoint"><input className="endpointAddress" aria-label="Primary app URL" readOnly value={app.connection.primary.url} onFocus={(event) => event.currentTarget.select()} /><a className="buttonLink primary" href={app.connection.primary.url} target="_blank" rel="noreferrer" onClick={() => void experience.updatePreference(app, { opened: true })}>Open</a><small>Browser reachability is unverified.</small></div>}<ButtonRow><button onClick={() => { const next = new URLSearchParams(routeParams); next.set("section", "connections"); navigate(`/apps?${next}`); }}>Connection details</button></ButtonRow><details><summary>Inventory details</summary><p>Observed: {app.observedAt ? new Date(app.observedAt).toLocaleString() : "Unavailable"}</p></details></div>;
  }

  function openHostTerminal(host: DockerHost, returnFocus: HTMLElement) {
    terminalReturnFocusRef.current = returnFocus;
    setTerminalHost(host);
  }

  function closeHostTerminal() {
    const returnFocus = terminalReturnFocusRef.current;
    terminalReturnFocusRef.current = null;
    setTerminalHost(null);
    window.setTimeout(() => {
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
    }, 0);
  }

  return (
    <AuthorizationProvider role={user.role}>
    <main className={`appShell ${isSidebarCollapsed ? "sidebarCollapsed" : ""}`}>
      <aside className={`sidebar ${isSidebarOpen ? "open" : ""} ${isSidebarCollapsed ? "collapsed" : ""}`}>
        <div className="sideHeader">
          <div className="sideBrand">
            <div className="sideLogo">
              <BrandMark size={22} />
            </div>
            <div className="sideIdentity">
              <strong>ComposeBastion</strong>
              <span>{user.username ?? user.email}</span>
            </div>
          </div>
          <div className="sideHeaderActions">
            <button
              className="iconButton desktopSidebarToggle"
              onClick={() => setIsSidebarCollapsed((value) => !value)}
              title={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {isSidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </button>
            <button className="mobileMenuClose" onClick={() => setIsSidebarOpen(false)} aria-label="Close sidebar">
              <X size={18} />
            </button>
            <button className="iconButton" onClick={logout} title="Log out">
              <LogOut size={18} />
            </button>
          </div>
          <div className="sideHeaderMeta">
            <small className="rolePill">{roleLabel(user.role)}</small>
            <small className="appVersion">v{APP_VERSION}</small>
          </div>
        </div>

        {authorization.canOperate && hostsLoaded && (hosts.length === 0 ? tab !== "hosts" : tab === "hosts" && scopedHosts.length > 0) && (
          <button className="primary full" onClick={() => setShowHostForm((value) => !value)}>
            <Plus size={18} />
            <span className="buttonText">Host</span>
          </button>
        )}
        {authorization.canOperate && showHostForm && <HostForm runJob={runJob} onCreated={() => { setShowHostForm(false); void refresh().catch(() => undefined); }} />}

        <SideNavigation
          currentTab={tab}
          hasHost={Boolean(selectedHost)}
          onTabChange={(nextTab) => {
            setTab(nextTab);
            setIsSidebarOpen(false);
          }}
        />
      </aside>

      <section className="workspace">
        {isSidebarOpen && (
          <div className="sidebarBackdrop" onClick={() => setIsSidebarOpen(false)} />
        )}
        <header className={`topbar ${showTopbarScope ? "" : "topbarNoScope"} ${showTopbarKpis ? "" : "topbarNoKpis"}`}>
          <button className="mobileMenuToggle" onClick={() => setIsSidebarOpen(true)} aria-label="Open sidebar">
            <Menu size={20} />
          </button>
          <div className="topbarTitle">
            <div className="topbarEyebrow">
              <span className={`hostStatus ${fleetScope ? scopeHealth : selectedHost?.lastStatus ?? "unknown"}`}>{fleetScope ? `${onlineScopedHosts}/${scopedHosts.length} online` : selectedHost?.lastStatus ?? "no host"}</span>
              <span className="scopeChip">{scopeChipLabel}</span>
            </div>
            <h2>{topbarTitle}</h2>
            {!fleetScope && selectedHost && (
              <p>
                {selectedHost.dockerVersion ? `Docker ${selectedHost.dockerVersion}` : "Docker version pending"}
                {selectedHost.composeVersion ? ` - Compose ${selectedHost.composeVersion}` : ""}
              </p>
            )}
          </div>
          {showTopbarScope && experience.ready && (
            <HostScopeControl
              hosts={hosts}
              selectedHostId={selectedHost?.id ?? selectedHostId ?? ""}
              scope={hostScope}
              customHostIds={customHostIds}
              onScopeChange={(nextScope) => setHostScope(nextScope)}
              onSelectedHostChange={selectHost}
              onCustomHostIdsChange={setCustomHostIds}
              variant="topbar"
            />
          )}
          {hosts.length > 0 && (
            <GlobalSearch
              hosts={hosts}
              resources={resources}
              scopedHostIds={scopedHostIds}
              onPick={handleSearchPick}
            />
          )}
          <button type="button" className="topbarRefresh" aria-label="Reload inventory" onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={15} className={refreshing ? "spin" : undefined} />Reload</button>
          {showTopbarKpis && (
            <div className="topbarKpis" aria-label="Workspace summary">
              <div className="topbarKpi" title={`${onlineScopedHosts} of ${scopedHosts.length} hosts online`}>
                <span>Hosts</span>
                <strong>{onlineScopedHosts}/{scopedHosts.length}</strong>
              </div>
              <div className="topbarKpi" title={`${activeContainers} of ${resourcesByKind.container.length} containers running`}>
                <span>Running</span>
                <strong>{activeContainers}/{resourcesByKind.container.length}</strong>
              </div>
              <div className="topbarKpi" title={`${updatesAvailable} services with updates available`}>
                <span>Updates</span>
                <strong>{updatesAvailable}</strong>
              </div>
              <div className={`topbarKpi${failedJobs > 0 ? " alert" : ""}`} title={`${failedJobs} failed jobs, ${queuedOrRunningJobs} queued or running`}>
                <span>Failed jobs</span>
                <strong>{failedJobs}</strong>
              </div>
              <button
                type="button"
                className="topbarRefresh"
                onClick={() => void refresh().catch(() => undefined)}
                disabled={refreshing}
                title="Refresh data (r)"
                aria-label="Refresh data"
              >
                <RefreshCw size={16} className={refreshing ? "spin" : undefined} />
              </button>
            </div>
          )}
        </header>

        {Object.entries(sections).map(([name, state]) => state.error && (
          <div key={name} className="notice error noticeRow" role="alert">
            <span>{name} unavailable. {state.error} {state.updated && `Showing data from ${new Date(state.updated).toLocaleString()}.`}</span>
            <button type="button" onClick={() => retrySection(name)} disabled={refreshing}>Retry {name.toLowerCase()}</button>
          </div>
        ))}
        {selectedHost?.lastError && <div className="notice error" role="alert">{selectedHost.lastError}</div>}
        {action.error && <div className="notice error" role="alert">{action.error}</div>}
        {location.state?.unavailableTab && <div className="notice" role="status">Your {user.role} role does not include this page. Home is shown instead.</div>}
        {experience.error && <div className="notice error" role="alert">Personal preferences unavailable: {experience.error}</div>}
        {canceledJob && <div role="status" className="notice warning">
          {jobLabel(canceledJob.type)} canceled. <Link to={`/jobs?job=${encodeURIComponent(canceledJob.id)}`}>View canceled operation</Link>
        </div>}
        {activity && (
          <div className="activityBanner">
            <RefreshCw className="spin" size={16} />
            <span>{activity}</span>
          </div>
        )}

        <ErrorBoundary resetKey={tab} title={`The ${tab} view failed to load`}>
          <Suspense fallback={<SkeletonPanel title={`Loading ${tab}`} rows={6} />}>
            {!inventoryReady ? (sections.Hosts?.error ? null : <SkeletonPanel title="Loading inventory" rows={5} />)
              : (tab === "apps" || tab === "home") && sections.Apps?.error && !apps.length ? null
              : (tab === "jobs" || adminSection === "jobs") && sections.Jobs?.error && !jobs.length ? null
              : recoverySection === "volume-backups" && sections.Backups?.error && !backups.length ? null
              : resourceTab && loadedScope !== inventoryKey ? <SkeletonPanel title="Loading resources" rows={5} />
              : resourceTab && sections.Resources?.error && !resources.some((row) => scopedHostIds.includes(row.hostId)) ? null
              : tab === "deployments" && sections["Compose stacks"]?.error && !sections["Compose stacks"].updated ? null
              : !selectedHost && !hostlessTabs.has(tab) ? (
              <section className="panel">
                <h3>Host Inventory</h3>
                <p>Add a Linux server reachable by SSH. ComposeBastion will check Docker Engine and Compose before syncing inventory.</p>
                <ButtonRow>
                  {authorization.canOperate && <button className="primary" onClick={() => setShowHostForm(true)}><Plus size={18} />Add Host</button>}
                  {authorization.canAdminister && <Link className="buttonLink" to={tabPath("settings")}><Upload size={18} />Restore Config</Link>}
                </ButtonRow>
              </section>
            ) : (
              <section className="contentGrid">
                {(["hosts", "ssh", "host-metrics"] as string[]).includes(tab) && <div className="workspaceSubnav"><Link to="/hosts">Hosts</Link>{authorization.allowedTabs.has("ssh") && <Link to="/ssh">Connections</Link>}<Link to="/hosts?view=metrics">Fleet overview</Link><Link to="/host-metrics">Metrics</Link></div>}
                {(["deploy", "deployments", "catalog"] as string[]).includes(tab) && <div className="workspaceSubnav">{authorization.allowedTabs.has("deploy") && <Link to={deployPath}>New deployment</Link>}{authorization.allowedTabs.has("catalog") && <Link to="/catalog">Templates</Link>}{authorization.allowedTabs.has("deploy") && <Link to={deployPath + (deployTarget ? "&" : "?") + "view=library"}>Library</Link>}<Link to="/deployments">History</Link>{authorization.canOperate && <Link to="/deployments?view=automation">Automation</Link>}</div>}

                {authorization.canOperate && resourceTab && (
                  <div className="notice">
                    {scopedHosts.length > 1 ? <label>Action host <HostSelect hosts={scopedHosts} ariaLabel="Action host"
                      value={actionHost?.id ?? ""} onChange={(id) => setActionTarget({ scope: scopeKey, id })} /></label>
                      : actionHost ? <span>Action host · {actionHost.name}</span> : "No hosts in scope. Change the host filter to enable actions."}
                  </div>
                )}
                {tab === "home" && <HomePanel revision={revision} onShowAll={hosts.length && !scopedHosts.length ? () => setHostScope("all") : undefined} apps={scopedApps} hosts={scopedHosts} jobs={scopedJobs} preferences={experience.preferences} layout={experience.ui.layout} onLayout={(layout) => experience.updateUi({ layout })} onConnect={(app, trigger) => openApp(app, "connections", trigger)} onOpenDetails={(app, trigger) => openApp(app, "overview", trigger)} onPreference={experience.updatePreference} />}
                {tab === "apps" && routeParams.get("view") === "advanced" && !routeParams.has("app") && !routeParams.has("stack") ? <><ButtonRow><Link className="buttonLink" to="/apps">Back to apps</Link></ButtonRow><ServicesPanel hosts={scopedHosts} apps={scopedApps} containers={resourcesByKind.container} images={resourcesByKind.image} stacks={stacks} readiness={readiness} refresh={refresh} runJob={runJob} onOpenContainers={(query) => { navigate(`/containers?q=${encodeURIComponent(query ?? "")}`); }} /></> : tab === "apps" && <AppsPanel apps={apps} scopeHostIds={scopedHostIds} preferences={experience.preferences} layout={experience.ui.layout} onLayout={(layout) => experience.updateUi({ layout })} onConnect={(app, trigger) => openApp(app, "connections", trigger)} onOpenDetails={(app, trigger) => openApp(app, "overview", trigger)} onPreference={experience.updatePreference} renderSection={renderAppSection} onBack={closeAppDetails} />}
                {tab === "containers" && selectedHost && (
                  <ContainersPanel
                    key={actionHost?.id ?? "unselected"}
                    host={actionHost ?? scopedHosts[0] ?? selectedHost}
                    hasActionHost={Boolean(actionHost)}
                    hosts={scopedHosts}
                    apps={scopedApps}
                    onAppOpened={(app) => void experience.updatePreference(app, { opened: true })}
                    containers={resourcesByKind.container}
                    images={resourcesByKind.image}
                    networks={resourcesByKind.network}
                    usage={hostUsage}
                    onAction={hostAction}
                    refresh={refresh}
                    runJob={runJob}
                    listQuery={routeParams.get("q") ?? ""}
                    transitioningContainerIds={transitioningContainerIds}
                    optimisticContainerStates={optimisticContainerStates}
                    onSetOptimisticStates={setOptimisticStates}
                    selectedContainerId={routeParams.get("container") ?? undefined}
                    selectedResourceId={routeParams.get("resource") ?? undefined}
                    onCloseDetails={() => { const next = new URLSearchParams(routeParams); next.delete("container"); next.delete("resource"); next.delete("section"); navigate(`/containers${next.size ? `?${next}` : ""}`, { replace: true }); }}
                    initialDetailSection={routeParams.get("section") === "exec" ? "exec" : routeParams.get("section") === "logs" ? "logs" : "overview"}
                  />
                )}
                {tab === "hosts" && (routeParams.get("view") === "metrics" ? selectedHost ? <OverviewPanel host={selectedHost} hosts={hosts} apps={scopedApps} resources={resources} backups={backups} jobs={scopedJobs} scopeHosts={scopedHosts} /> : <SkeletonPanel title="Loading fleet overview" rows={3} /> : (
                  <HostsPanel
                    onShowAll={hosts.length ? () => setHostScope("all") : undefined}
                    hosts={scopedHosts}
                    selectedHostId={selectedHost?.id ?? ""}
                    containerCounts={hostContainerCounts}
                    user={user}
                    onSelectHost={(hostId) => { selectHost(hostId); }}
                    refresh={refresh}
                    runJob={runJob}
                    onHostAction={(type, hostId) => hostAction(type, {}, hostId)}
                    onOpenMetrics={(targetHost) => {
                      selectHost(targetHost.id);
                      setTab("host-metrics");
                    }}
                    onOpenAdmin={() => setTab("admin")}
                    onOpenTerminal={openHostTerminal}
                  />
                ))}
                {tab === "ssh" && (
                  <SshAccessPanel
                    hosts={scopedHosts}
                    selectedHostId={selectedHost?.id ?? ""}
                    user={user}
                    onSelectHost={(hostId) => {
                      selectHost(hostId);
                    }}
                    onHostAction={(type, hostId) => hostAction(type, {}, hostId)}
                    onOpenHostSettings={(hostId) => {
                      selectHost(hostId);
                      setTab("admin");
                    }}
                    onOpenTerminal={openHostTerminal}
                    refresh={refresh}
                    runJob={runJob}
                  />
                )}
                {tab === "host-metrics" && selectedHost && (
                  hostScope === "selected"
                    ? <HostMetricsPanel host={selectedHost} />
                    : <FleetMetricsPanel hosts={hosts} scopeHosts={scopedHosts} />
                )}
                {tab === "images" && selectedHost && (
                  <ImagesPanel
                    key={actionHost?.id ?? "unselected"}
                    host={actionHost ?? scopedHosts[0] ?? selectedHost}
                    hasActionHost={Boolean(actionHost)}
                    hosts={scopedHosts}
                    images={resourcesByKind.image}
                    containers={resourcesByKind.container}
                    networks={resourcesByKind.network}
                    favoriteImages={favoriteImages}
                    onAction={hostAction}
                    refresh={refresh}
                    selectedResourceId={routeParams.get("resource") ?? undefined}
                    resourceHostId={routeHostId ?? undefined}
                  />
                )}
                {tab === "networks" && selectedHost && <NetworksPanel selectedResourceId={routeParams.get("resource") ?? undefined} key={actionHost?.id} host={actionHost} hosts={scopedHosts} networks={resourcesByKind.network} onAction={hostAction} />}
                {tab === "volumes" && selectedHost && <VolumesPanel selectedResourceId={routeParams.get("resource") ?? undefined} key={actionHost?.id} host={actionHost} hosts={scopedHosts} volumes={resourcesByKind.volume} onAction={hostAction} runJob={runJob} />}
                {tab === "catalog" && <CatalogPanel hosts={hosts} refresh={refresh} runJob={runJob} />}
                {tab === "deploy" && <GithubDeployPanel key={scopeKey} hosts={scopedHosts} refresh={refresh} runJob={runJob} />}
                {tab === "deployments" && <DeploymentsPanel key={location.search} stacks={stacks} runJob={runJob} />}
                {tab === "ingress" && <IngressPanel hosts={hosts} stacks={stacks} canOperate={authorization.canOperate} />}
                {tab === "access" && <AccessPanel hosts={hosts} />}
                {tab === "agents" && <AgentsPanel canAdminister={authorization.canAdminister} />}
                {tab === "updates" && <UpdatesPanel hosts={hosts} refresh={refresh} runJob={runJob} />}
                {tab === "files" && selectedHost && (
                  <HostFilesPanel
                    host={selectedHost}
                    hosts={hosts}
                    onHostChange={(hostId) => {
                      selectHost(hostId);
                    }}
                    runJob={runJob}
                    refresh={refresh}
                  />
                )}
                {tab === "learn" && <LearnPanel />}
                {recoverySection && (
                  <RecoveryCenterPanel
                    hosts={hosts}
                    apps={scopedApps}
                    readiness={readiness.filter((item) => scopedHostIds.includes(item.hostId))}
                    resources={resources.filter((item) => scopedHostIds.includes(item.hostId))}
                    backups={backups.filter((item) => scopedHostIds.includes(item.hostId))}
                    jobs={scopedJobs}
                    refresh={refresh}
                    runJob={runJob}
                    scopeHostIds={scopedHostIds}
                    section={recoverySection}
                    onSectionChange={(nextSection) => setTab(recoverySectionTabs[nextSection])}
                  />
                )}
                {adminSection && (
                  <AdminPanel
                    defaultSection={adminSection}
                    selectedJobId={routeParams.get("job") ?? undefined}
                    user={user}
                    hosts={hosts}
                    selectedHost={selectedHost}
                    backups={backups}
                    jobs={jobs}
                    resources={resources}
                    refresh={refresh}
                    runJob={runJob}
                    theme={theme}
                    onToggleTheme={onToggleTheme}
                  />
                )}
              </section>
            )}
          </Suspense>
        </ErrorBoundary>
      </section>
      {authorization.canUseTerminal && terminalHost && (
        <ErrorBoundary resetKey={terminalHost.id} title="The host terminal failed to load">
          <Suspense fallback={<div className="drawer hostTerminalDrawer"><div className="notice">Loading host terminal...</div></div>}>
            <HostTerminalDrawer host={terminalHost} onClose={closeHostTerminal} />
          </Suspense>
        </ErrorBoundary>
      )}
    </main>
    </AuthorizationProvider>
  );
}
