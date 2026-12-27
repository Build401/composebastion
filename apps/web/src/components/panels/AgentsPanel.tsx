import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, KeyRound, Plus, RefreshCw, ShieldOff } from "lucide-react";
import type { AgentEnrollment, OutboundAgent } from "@composebastion/shared";
import { api, postJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { useConfirm } from "../ConfirmProvider.js";
import { useToast } from "../ToastProvider.js";
import { ButtonRow, DataTable, EmptyState, Panel, StatusPill } from "../ui/primitives.js";

type EnrollmentSummary = AgentEnrollment & { hostName: string };
type CreatedEnrollment = {
  enrollment: AgentEnrollment;
  token: string;
  managerUrl: string;
};

function dateLabel(value: string | null) {
  return value ? new Date(value).toLocaleString() : "never";
}

export function AgentsPanel({ canAdminister }: { canAdminister: boolean }) {
  const action = useAsyncAction();
  const { confirm } = useConfirm();
  const { pushToast } = useToast();
  const [agents, setAgents] = useState<OutboundAgent[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentSummary[]>([]);
  const [created, setCreated] = useState<CreatedEnrollment | null>(null);
  const [form, setForm] = useState({ name: "", tags: "" });

  const load = useCallback(async () => {
    const [agentResult, enrollmentResult] = await Promise.all([
      api<{ agents: OutboundAgent[] }>("/api/agents"),
      canAdminister
        ? api<{ enrollments: EnrollmentSummary[] }>("/api/agent-enrollments")
        : Promise.resolve({ enrollments: [] })
    ]);
    setAgents(agentResult.agents);
    setEnrollments(enrollmentResult.enrollments);
  }, [canAdminister]);

  useEffect(() => {
    void action.run(load).catch(() => undefined);
  }, [action.run, load]);

  const installationEnvironment = useMemo(() => created ? [
    `OUTBOUND_MANAGER_URL=${created.managerUrl}`,
    `OUTBOUND_ENROLLMENT_TOKEN=${created.token}`,
    "AGENT_TOKEN=<generate-a-private-random-value-of-at-least-24-characters>"
  ].join("\n") : "", [created]);

  async function createEnrollment() {
    const tags = form.tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    const result = await action.run(() => postJson<CreatedEnrollment>("/api/agent-enrollments", {
      name: form.name,
      tags
    }));
    setCreated(result);
    setForm({ name: "", tags: "" });
    await load();
  }

  async function rotate(agent: OutboundAgent) {
    if (!await confirm({
      title: "Rotate outbound credential",
      message: `Rotate ${agent.hostName}'s application credential? The current credential remains valid for ten minutes while the agent switches.`,
      confirmLabel: "Rotate credential"
    })) return;
    await action.run(async () => {
      await postJson(`/api/agents/${agent.id}/rotate-credential`, {});
      pushToast("Credential rotation queued with a ten-minute overlap.", "success");
      await load();
    });
  }

  async function revoke(agent: OutboundAgent) {
    if (!await confirm({
      title: "Revoke outbound agent",
      tone: "danger",
      confirmLabel: "Revoke immediately",
      verificationText: agent.hostName,
      message: "The agent will disconnect and all queued commands will stop dispatching. Create a new one-time enrollment to reconnect this host."
    })) return;
    await action.run(async () => {
      await postJson(`/api/agents/${agent.id}/revoke`, {});
      pushToast("Outbound agent revoked.", "success");
      await load();
    });
  }

  return (
    <div className="accessWorkspace">
      <Panel title="Outbound agents" count={agents.length}>
        <p className="muted">Agents initiate an encrypted WebSocket connection to this manager. Docker hosts behind NAT do not need an inbound port.</p>
        <ButtonRow><button onClick={() => void action.run(load).catch(() => undefined)} disabled={action.busy}><RefreshCw size={16} />Refresh</button></ButtonRow>
        {action.error && <div className="notice error" role="alert">{action.error}</div>}
        {agents.length === 0 ? <EmptyState headline="No outbound agents" hint={canAdminister ? "Create a 15-minute enrollment below." : "An administrator can enroll a host."} /> : (
          <DataTable rows={agents} columns={["Host", "State", "Version", "Last heartbeat", "Connected", "Actions"]} render={(agent) => [
            <div key="host"><strong>{agent.hostName}</strong><small>{agent.hostId}</small></div>,
            <StatusPill key="status" status={agent.status} />,
            agent.agentVersion ?? "unknown",
            dateLabel(agent.lastHeartbeatAt),
            dateLabel(agent.connectedAt),
            canAdminister ? <ButtonRow key="actions">
              <button disabled={action.busy || ["revoked", "incompatible"].includes(agent.status)} onClick={() => void rotate(agent).catch(() => undefined)}><KeyRound size={16} />Rotate</button>
              <button className="danger" disabled={action.busy || agent.status === "revoked"} onClick={() => void revoke(agent).catch(() => undefined)}><ShieldOff size={16} />Revoke</button>
            </ButtonRow> : "—"
          ]} />
        )}
      </Panel>

      {canAdminister && (
        <Panel title="Enroll a host">
          <p className="muted">The token expires after 15 minutes and is consumed exactly once. Enrollment creates the host inventory record immediately.</p>
          <form className="inlineForm" onSubmit={(event) => {
            event.preventDefault();
            void createEnrollment().catch(() => undefined);
          }}>
            <input aria-label="Outbound host name" placeholder="Edge host" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
            <input aria-label="Outbound host tags" placeholder="Tags, comma separated" value={form.tags} onChange={(event) => setForm({ ...form, tags: event.target.value })} />
            <button className="primary" disabled={action.busy}><Plus size={17} />Create enrollment</button>
          </form>
        </Panel>
      )}

      {created && (
        <Panel title="Copy the enrollment now">
          <div className="notice warning" role="status">This token is shown once and expires at {new Date(created.enrollment.expiresAt).toLocaleString()}.</div>
          <p>Set these values in <code>agent-compose.outbound.yml</code>. Generate a separate local <code>AGENT_TOKEN</code>; it protects the loopback agent API and never leaves the host.</p>
          <div className="oneTimeSecret">
            <code style={{ whiteSpace: "pre-wrap" }}>{installationEnvironment}</code>
            <button onClick={() => void navigator.clipboard.writeText(installationEnvironment)}><Copy size={16} />Copy</button>
          </div>
          <ButtonRow>
            <button onClick={() => setCreated(null)}>I saved it</button>
          </ButtonRow>
        </Panel>
      )}

      {canAdminister && (
        <Panel title="Recent enrollments" count={enrollments.length}>
          <DataTable rows={enrollments} columns={["Host", "Created", "Expires", "State"]} render={(enrollment) => [
            enrollment.hostName,
            dateLabel(enrollment.createdAt),
            dateLabel(enrollment.expiresAt),
            <StatusPill key="state" status={enrollment.revokedAt ? "revoked" : enrollment.consumedAt ? "consumed" : new Date(enrollment.expiresAt) <= new Date() ? "expired" : "active"} />
          ]} />
        </Panel>
      )}
    </div>
  );
}
