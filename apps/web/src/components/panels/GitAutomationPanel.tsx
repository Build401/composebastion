import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, GitBranch, RefreshCw } from "lucide-react";
import type { DeploymentSource } from "@composebastion/shared";
import { api, putJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { ButtonRow, DataTable, EmptyState, Panel, StatusPill } from "../ui/primitives.js";

type Delivery = {
  id: string;
  deliveryId: string;
  commitSha: string;
  ref: string;
  status: string;
  deploymentRunId: string | null;
  error: string | null;
  receivedAt: string;
};

export function GitAutomationPanel() {
  const action = useAsyncAction();
  const [sources, setSources] = useState<DeploymentSource[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [form, setForm] = useState({ provider: "github", repositoryIdentity: "", refPattern: "main", autoDeploy: false, pollingIntervalSeconds: 300, webhookSecret: "" });
  const source = useMemo(() => sources.find((item) => item.id === sourceId) ?? null, [sources, sourceId]);

  const load = useCallback(async () => {
    const result = await api<{ sources: DeploymentSource[] }>("/api/deployment-sources");
    const gitSources = result.sources.filter((item) => item.sourceType === "git");
    setSources(gitSources);
    setSourceId((current) => gitSources.some((item) => item.id === current) ? current : gitSources[0]?.id ?? "");
  }, []);

  useEffect(() => { void load().catch(() => undefined); }, [load]);

  useEffect(() => {
    if (!source) return;
    setForm({
      provider: source.gitProvider ?? "github",
      repositoryIdentity: source.repositoryIdentity ?? source.sourceLocator,
      refPattern: source.refPattern ?? source.branch ?? "main",
      autoDeploy: source.autoDeploy,
      pollingIntervalSeconds: source.pollingIntervalSeconds,
      webhookSecret: ""
    });
    void api<{ deliveries: Delivery[] }>(`/api/deployment-sources/${source.id}/webhook-deliveries?limit=25`)
      .then((result) => setDeliveries(result.deliveries))
      .catch(() => setDeliveries([]));
  }, [source?.id]);

  async function save() {
    if (!source) return;
    await action.run(async () => {
      await putJson(`/api/deployment-sources/${source.id}`, {
        gitProvider: form.provider,
        repositoryIdentity: form.repositoryIdentity,
        refPattern: form.refPattern,
        autoDeploy: form.autoDeploy,
        pollingIntervalSeconds: form.pollingIntervalSeconds,
        ...(form.webhookSecret ? { webhookSecret: form.webhookSecret } : {})
      });
      await load();
      setForm((current) => ({ ...current, webhookSecret: "" }));
    });
  }

  const webhookUrl = source ? `${window.location.origin}/api/v1/webhooks/deployments/${source.id}` : "";
  return (
    <Panel title="Git automation" count={sources.length}>
      {sources.length === 0 ? <EmptyState headline="No Git deployment sources" hint="Save a Git source in Deploy first, then return here to enable signed pushes." /> : (
        <div className="gitAutomationGrid">
          <label><span>Deployment source</span><select value={sourceId} onChange={(event) => setSourceId(event.target.value)}>{sources.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label><span>Provider</span><select value={form.provider} onChange={(event) => setForm({ ...form, provider: event.target.value })}><option value="github">GitHub</option><option value="gitlab">GitLab</option><option value="gitea">Gitea</option></select></label>
          <label><span>Repository identity</span><input value={form.repositoryIdentity} onChange={(event) => setForm({ ...form, repositoryIdentity: event.target.value })} placeholder="owner/repository" /></label>
          <label><span>Exact ref</span><input value={form.refPattern} onChange={(event) => setForm({ ...form, refPattern: event.target.value })} placeholder="main" /></label>
          <label><span>Polling fallback</span><select value={form.pollingIntervalSeconds} onChange={(event) => setForm({ ...form, pollingIntervalSeconds: Number(event.target.value) })}><option value={300}>5 minutes</option><option value={900}>15 minutes</option><option value={3600}>1 hour</option></select></label>
          <label><span>Webhook secret {source?.hasWebhookSecret ? "(configured)" : ""}</span><input type="password" minLength={16} value={form.webhookSecret} onChange={(event) => setForm({ ...form, webhookSecret: event.target.value })} placeholder={source?.hasWebhookSecret ? "Leave blank to keep" : "16+ character secret"} /></label>
          <label className="checkRow"><input type="checkbox" checked={form.autoDeploy} onChange={(event) => setForm({ ...form, autoDeploy: event.target.checked })} /><span>Automatically approve valid pushes</span></label>
          <div className="webhookUrl"><code>{webhookUrl}</code><button onClick={() => void navigator.clipboard.writeText(webhookUrl)}><Copy size={16} />Copy</button></div>
          <ButtonRow><button className="primary" disabled={action.busy} onClick={() => void save().catch(() => undefined)}>{action.busy ? <RefreshCw className="spin" size={16} /> : <GitBranch size={16} />}Save automation</button></ButtonRow>
        </div>
      )}
      {action.error && <div className="notice error" role="alert">{action.error}</div>}
      {deliveries.length > 0 && <DataTable rows={deliveries} columns={["Received", "Delivery", "Commit", "Ref", "State", "Result"]} render={(delivery) => [
        new Date(delivery.receivedAt).toLocaleString(), delivery.deliveryId, <code key="sha">{delivery.commitSha.slice(0, 12)}</code>, delivery.ref,
        <StatusPill key="state" status={delivery.status} />,
        delivery.error ?? (delivery.deploymentRunId ? `Run ${delivery.deploymentRunId.slice(0, 8)}` : "Analysis queued")
      ]} />}
    </Panel>
  );
}
