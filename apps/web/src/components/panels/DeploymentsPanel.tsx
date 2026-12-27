import { useSearchParams } from "react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, History, Play, RefreshCw, RotateCcw, ShieldCheck, X } from "lucide-react";
import type { ComposeStack, DeploymentRun, OperationJob } from "@composebastion/shared";
import { api, postJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { useAuthorization } from "../AuthorizationContext.js";
import { useConfirm } from "../ConfirmProvider.js";
import { ButtonRow, EmptyState, InlineStatus, Panel, ProgressSteps, StatusPill, type ProgressStep } from "../ui/primitives.js";
import { GitAutomationPanel } from "./GitAutomationPanel.js";

type DeploymentRunTransition = {
  id: string;
  fromState: string | null;
  toState: string;
  evidence: Record<string, unknown>;
  error: string | null;
  createdAt: string;
};

type DeploymentRunDetail = {
  run: DeploymentRun;
  transitions: DeploymentRunTransition[];
};

const terminalStates = new Set(["succeeded", "rolled_back", "failed", "rollback_failed", "cancelled"]);

function progressFor(run: DeploymentRun): ProgressStep[] {
  const stages = [
    ["Plan", ["planned", "awaiting_approval"]],
    ["Recovery point", ["preparing"]],
    ["Deploy", ["deploying"]],
    ["Health gate", ["verifying"]],
    ["Promote or rollback", ["succeeded", "rolling_back", "rolled_back", "failed", "rollback_failed", "cancelled"]]
  ] as const;
  const current = stages.findIndex(([, states]) => (states as readonly string[]).includes(run.state));
  return stages.map(([label], index) => ({
    label,
    status: run.state === "rollback_failed" || run.state === "failed"
      ? index === Math.max(0, current) ? "failed" : index < current ? "done" : "pending"
      : index < current || (terminalStates.has(run.state) && index <= current)
        ? "done"
        : index === current ? "active" : "pending"
  }));
}

function runTone(state: DeploymentRun["state"]): "success" | "warning" | "danger" | "muted" {
  if (state === "succeeded") return "success";
  if (state === "failed" || state === "rollback_failed") return "danger";
  if (state === "rolled_back" || state === "rolling_back" || state === "cancelled") return "warning";
  return "muted";
}

export function DeploymentsPanel({
  stacks,
  runJob
}: {
  stacks: ComposeStack[];
  runJob: <T extends { job?: OperationJob }>(request: () => Promise<T>) => Promise<T>;
}) {
  const authorization = useAuthorization();
  const { confirm } = useConfirm();
  const action = useAsyncAction();
  const [runs, setRuns] = useState<DeploymentRun[]>([]);
  const [viewParams] = useSearchParams();
  const appliedStack = useRef<string | null>(null);
  const requestedHostId = viewParams.get("host");
  const requestedStackId = viewParams.get("stack");
  const [selectedStackId, setSelectedStackId] = useState(stacks[0]?.id ?? "");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DeploymentRunDetail | null>(null);

  const stackById = useMemo(() => new Map(stacks.map((stack) => [stack.id, stack])), [stacks]);

  const [historyError, setHistoryError] = useState<string | null>(null);
  const [lastLoaded, setLastLoaded] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const pending = useRef<AbortController | null>(null);

  async function loadRuns(preferredId = selectedRunId) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setLoading(true);
    try {
      const result = await api<{ runs: DeploymentRun[] }>("/api/deployment-runs?limit=100", { signal });
      const visible = result.runs.filter((run) => (!requestedStackId || run.stackId === requestedStackId) && (!requestedHostId || run.hostId === requestedHostId));
      const id = visible.find((run) => run.id === preferredId)?.id ?? visible[0]?.id ?? null;
      const nextDetail = id ? await api<DeploymentRunDetail>(`/api/deployment-runs/${id}`, { signal }) : null;
      if (signal.aborted) return;
      setRuns(visible);
      setSelectedRunId(id);
      setDetail(nextDetail);
      setLastLoaded(Date.now());
      setHistoryError(null);
    } catch (error) {
      if (!signal.aborted) setHistoryError(String(error));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void loadRuns();
    return () => pending.current?.abort();
  }, [requestedStackId, requestedHostId]);

  useEffect(() => {
    if (loading || !runs.some((run) => !terminalStates.has(run.state))) return;
    const timer = window.setTimeout(() => void loadRuns(), 3_000);
    return () => window.clearTimeout(timer);
  }, [runs, selectedRunId, loading]);

  async function plan() {
    if (!selectedStackId) return;
    await action.run(async () => {
      const result = await postJson<{ run: DeploymentRun }>("/api/deployment-runs", { stackId: selectedStackId });
      await loadRuns(result.run.id);
    });
  }

  async function approve(run: DeploymentRun) {
    const approved = await confirm({
      title: "Approve Safe Deploy",
      confirmLabel: "Capture recovery & deploy",
      message: "ComposeBastion will capture the required recovery point, deploy the immutable image lock, enforce the health gate, and roll configuration and images back automatically if verification fails."
    });
    if (!approved) return;
    await action.run(async () => {
      await runJob(() => postJson<{ run: DeploymentRun; job: OperationJob }>(`/api/deployment-runs/${run.id}/approve`, {}));
      await loadRuns();
    });
  }

  async function cancel(run: DeploymentRun) {
    await action.run(async () => {
      await postJson(`/api/deployment-runs/${run.id}/cancel`, {});
      await loadRuns();
    });
  }

  useEffect(() => {
    if (!requestedStackId) appliedStack.current = null;
    if (requestedStackId && appliedStack.current !== requestedStackId && stacks.some((stack) => stack.id === requestedStackId)) { appliedStack.current = requestedStackId; setSelectedStackId(requestedStackId); }
    else if (!stacks.some((stack) => stack.id === selectedStackId)) setSelectedStackId(stacks[0]?.id ?? "");
  }, [requestedStackId, selectedStackId, stacks]);
  const automationView = viewParams.get("view") === "automation";
  return (
    <div className="deploymentWorkspace">
      {!automationView && <Panel title="Safe Deploy">
        <div className="safeDeployHero">
          <div>
            <h2>Recovery-backed deployment</h2>
            <p>Resolve immutable image digests, capture recovery evidence, deploy, verify health, then promote or roll back.</p>
          </div>
          {authorization.canOperate && (
            <div className="safeDeployPlanner">
              <label>
                <span>Compose stack</span>
                <select value={selectedStackId} onChange={(event) => setSelectedStackId(event.target.value)}>
                  {stacks.map((stack) => <option key={stack.id} value={stack.id}>{stack.name}</option>)}
                </select>
              </label>
              <button className="primary" disabled={!selectedStackId || action.busy} onClick={() => void plan().catch(() => undefined)}>
                {action.busy ? <RefreshCw className="spin" size={17} /> : <ShieldCheck size={17} />}
                Create immutable plan
              </button>
            </div>
          )}
        </div>
        {action.error && <div className="notice error" role="alert">{action.error}</div>}
      </Panel>}

      {authorization.canOperate && (automationView ? <GitAutomationPanel /> : <details><summary>Git automation</summary><GitAutomationPanel /></details>)}

      {historyError && <div className="notice error" role="alert">
        Deployment history unavailable. {historyError} {lastLoaded && `Showing data from ${new Date(lastLoaded).toLocaleString()}.`}
        <button type="button" onClick={() => void loadRuns()} disabled={loading}>Retry history</button>
      </div>}
      {loading && !lastLoaded && <p role="status">Loading deployment history…</p>}
      {!runs.length && (!lastLoaded || historyError) ? null : runs.length === 0 ? (
        <Panel title="Deployment history">
          <EmptyState headline="No Safe Deploy runs yet" hint="Choose a saved Compose stack and create its first immutable deployment plan." />
        </Panel>
      ) : (
        <div className="deploymentRunGrid">
          <Panel title="Runs" count={runs.length}>
            <div className="deploymentRunList">
              {runs.map((run) => (
                <button key={run.id} className={selectedRunId === run.id ? "selected" : undefined} onClick={() => void loadRuns(run.id)}>
                  <span><strong>{stackById.get(run.stackId ?? "")?.name ?? run.targetKey}</strong><small>{new Date(run.createdAt).toLocaleString()}</small></span>
                  <StatusPill status={run.state} />
                </button>
              ))}
            </div>
          </Panel>

          {detail && (
            <Panel title={stackById.get(detail.run.stackId ?? "")?.name ?? detail.run.targetKey}>
              <div className="deploymentRunDetail">
                <div className="deploymentRunHeading">
                  <InlineStatus tone={runTone(detail.run.state)}>{detail.run.state.replaceAll("_", " ")}</InlineStatus>
                  <code>{detail.run.imageLockDigest.slice(0, 12)}</code>
                </div>
                <ProgressSteps steps={progressFor(detail.run)} />
                <dl className="deploymentEvidenceGrid">
                  <div><dt>Approval</dt><dd>{detail.run.policy.approvalMode}</dd></div>
                  <div><dt>Images pinned</dt><dd>{Object.keys(detail.run.resolvedImages).length}</dd></div>
                  <div><dt>Recovery</dt><dd>{detail.run.recoveryPointId ? "Captured" : detail.run.plan.stateful ? "Required" : "Not required"}</dd></div>
                  <div><dt>TLS probe</dt><dd>{detail.run.healthGate.probeUrl ? detail.run.healthGate.validateTls ? "Validated" : "Disabled" : "Not configured"}</dd></div>
                </dl>
                {detail.run.error && <div className="notice error" role="alert">{detail.run.error}</div>}
                {authorization.canOperate && !terminalStates.has(detail.run.state) && (
                  <ButtonRow>
                    {detail.run.state === "awaiting_approval" && <button className="primary" onClick={() => void approve(detail.run).catch(() => undefined)}><Play size={16} />Approve</button>}
                    <button onClick={() => void cancel(detail.run).catch(() => undefined)}><X size={16} />Cancel</button>
                  </ButtonRow>
                )}
                {detail.run.state === "rolled_back" && <div className="notice"><RotateCcw size={16} />Configuration and images were restored. Volume data was not restored automatically.</div>}
                {detail.run.state === "succeeded" && <div className="notice success"><Check size={16} />Deployment passed its health gate and was promoted.</div>}
                <div className="deploymentTimeline">
                  <h4><History size={16} />Evidence timeline</h4>
                  <ol>
                    {detail.transitions.map((transition) => (
                      <li key={transition.id}>
                        <span className="timelineDot" />
                        <div><strong>{transition.toState.replaceAll("_", " ")}</strong><small>{new Date(transition.createdAt).toLocaleString()}</small>{transition.error && <p>{transition.error}</p>}</div>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
