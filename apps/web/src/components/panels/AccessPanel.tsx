import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Plus, ShieldOff } from "lucide-react";
import type { ApiTokenSummary, DockerHost, ServiceAccount } from "@composebastion/shared";
import { api, deleteJson, patchJson, postJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { useConfirm } from "../ConfirmProvider.js";
import { ButtonRow, DataTable, EmptyState, Panel, StatusPill } from "../ui/primitives.js";
import { OidcPanel } from "./OidcPanel.js";

export function AccessPanel({ hosts }: { hosts: DockerHost[] }) {
  const action = useAsyncAction();
  const { confirm } = useConfirm();
  const [accounts, setAccounts] = useState<ServiceAccount[]>([]);
  const [tokens, setTokens] = useState<ApiTokenSummary[]>([]);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", description: "", maximumRole: "operator" as "admin" | "operator" | "viewer", scopeType: "global" as "global" | "host" | "host_tag", scopeId: "" });

  const load = useCallback(async () => {
    const [accountResult, tokenResult] = await Promise.all([
      api<{ serviceAccounts: ServiceAccount[] }>("/api/service-accounts"),
      api<{ tokens: ApiTokenSummary[] }>("/api/api-tokens")
    ]);
    setAccounts(accountResult.serviceAccounts);
    setTokens(tokenResult.tokens);
  }, []);

  useEffect(() => {
    void action.run(load).catch(() => undefined);
  }, [action.run, load]);

  async function createAccount() {
    await action.run(async () => {
      await postJson("/api/service-accounts", {
        ...form,
        description: form.description || null,
        grants: [{ role: form.maximumRole, scopeType: form.scopeType, scopeId: form.scopeType === "global" ? null : form.scopeId }]
      });
      setForm({ name: "", description: "", maximumRole: "operator", scopeType: "global", scopeId: "" });
      await load();
    });
  }

  async function createToken(account: ServiceAccount) {
    const result = await action.run(() => postJson<{ token: ApiTokenSummary; secret: string }>("/api/api-tokens", {
      serviceAccountId: account.id,
      name: `${account.name} token`,
      expiresInDays: 90
    }));
    setRevealedSecret(result.secret);
    await load();
  }

  async function toggleAccount(account: ServiceAccount) {
    if (account.active && !await confirm({
      title: "Disable service account",
      tone: "danger",
      confirmLabel: "Disable and revoke",
      message: `Disable ${account.name} and immediately revoke all of its API tokens?`
    })) return;
    await action.run(async () => {
      await patchJson(`/api/service-accounts/${account.id}`, { active: !account.active });
      await load();
    });
  }

  async function revokeToken(token: ApiTokenSummary) {
    if (!await confirm({
      title: "Revoke API token",
      tone: "danger",
      confirmLabel: "Revoke",
      message: "This credential will stop working immediately."
    })) return;
    await action.run(async () => {
      await deleteJson(`/api/api-tokens/${token.id}`);
      await load();
    });
  }

  return (
    <div className="accessWorkspace">
      <Panel title="Service accounts" count={accounts.length}>
        <p className="muted">Automation credentials inherit only the grants shown here. They cannot sign in to the browser or use session endpoints.</p>
        <form className="inlineForm" onSubmit={(event) => {
          event.preventDefault();
          void createAccount().catch(() => undefined);
        }}>
          <input aria-label="Service account name" placeholder="CI deployer" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
          <input aria-label="Service account description" placeholder="Description, optional" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          <select aria-label="Maximum service account role" value={form.maximumRole} onChange={(event) => setForm({ ...form, maximumRole: event.target.value as typeof form.maximumRole })}>
            <option value="admin">admin</option>
            <option value="operator">operator</option>
            <option value="viewer">viewer</option>
          </select>
          <select aria-label="Service account scope" value={form.scopeType} onChange={(event) => setForm({ ...form, scopeType: event.target.value as typeof form.scopeType, scopeId: "" })}>
            <option value="global">global</option><option value="host">host</option><option value="host_tag">host tag</option>
          </select>
          {form.scopeType === "host" && <select aria-label="Service account host" value={form.scopeId} onChange={(event) => setForm({ ...form, scopeId: event.target.value })} required><option value="">Select host</option>{hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}</select>}
          {form.scopeType === "host_tag" && <input aria-label="Service account host tag" placeholder="production" value={form.scopeId} onChange={(event) => setForm({ ...form, scopeId: event.target.value })} required />}
          <button className="primary" disabled={action.busy}><Plus size={17} />Create</button>
        </form>
        {action.error && <div className="notice error" role="alert">{action.error}</div>}
        <DataTable rows={accounts} columns={["Account", "Ceiling", "Grants", "State", "Actions"]} render={(account) => [
          <div key="account"><strong>{account.name}</strong><small>{account.description}</small></div>,
          account.maximumRole,
          account.grants.map((grant) => `${grant.role} · ${grant.scopeType}${grant.scopeId ? `:${grant.scopeId}` : ""}`).join(", "),
          <StatusPill key="state" status={account.active ? "active" : "disabled"} />,
          <ButtonRow key="actions">
            <button disabled={!account.active || action.busy} onClick={() => void createToken(account).catch(() => undefined)}><KeyRound size={16} />New token</button>
            <button className={account.active ? "danger" : ""} disabled={action.busy} onClick={() => void toggleAccount(account).catch(() => undefined)}><ShieldOff size={16} />{account.active ? "Disable" : "Enable"}</button>
          </ButtonRow>
        ]} />
      </Panel>

      {revealedSecret && (
        <Panel title="Copy this token now">
          <div className="notice warning" role="status">The secret is shown once. ComposeBastion stores only its SHA-256 hash.</div>
          <div className="oneTimeSecret"><code>{revealedSecret}</code><button onClick={() => void navigator.clipboard.writeText(revealedSecret)}><Copy size={16} />Copy</button></div>
          <button onClick={() => setRevealedSecret(null)}>I saved it</button>
        </Panel>
      )}

      <Panel title="API tokens" count={tokens.length}>
        {tokens.length === 0 ? <EmptyState headline="No API tokens" hint="Create a token from an active service account." /> : (
          <DataTable rows={tokens} columns={["Name", "Token ID", "Expires", "Last used", "State", "Actions"]} render={(token) => [
            token.name,
            <code key="id">cbt_{token.tokenId}.…</code>,
            new Date(token.expiresAt).toLocaleString(),
            token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : "never",
            <StatusPill key="state" status={token.revokedAt ? "revoked" : new Date(token.expiresAt) <= new Date() ? "expired" : "active"} />,
            <button key="revoke" className="danger" disabled={Boolean(token.revokedAt) || action.busy} onClick={() => void revokeToken(token).catch(() => undefined)}>Revoke</button>
          ]} />
        )}
      </Panel>
      <OidcPanel hosts={hosts} />
    </div>
  );
}
