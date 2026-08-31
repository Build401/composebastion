import { useCallback, useEffect, useState } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import type { DockerHost, OidcGroupMappingInput, OidcProviderSummary } from "@composebastion/shared";
import { api, postJson, putJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { ButtonRow, Panel, StatusPill } from "../ui/primitives.js";

type OidcForm = {
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  audience: string;
  groupClaim: string;
  enabled: boolean;
  allowJit: boolean;
  mappings: OidcGroupMappingInput[];
};

const emptyForm: OidcForm = {
  issuerUrl: "",
  clientId: "",
  clientSecret: "",
  audience: "",
  groupClaim: "groups",
  enabled: false,
  allowJit: false,
  mappings: []
};

export function OidcPanel({ hosts }: { hosts: DockerHost[] }) {
  const action = useAsyncAction();
  const [provider, setProvider] = useState<OidcProviderSummary | null>(null);
  const [form, setForm] = useState<OidcForm>(emptyForm);
  const [message, setMessage] = useState<string | null>(null);
  const tags = [...new Set(hosts.flatMap((host) => host.tags))].sort();

  const load = useCallback(async () => {
    const result = await api<{ provider: OidcProviderSummary | null }>("/api/identity/oidc");
    setProvider(result.provider);
    if (result.provider) {
      setForm({
        issuerUrl: result.provider.issuerUrl,
        clientId: result.provider.clientId,
        clientSecret: "",
        audience: result.provider.audience,
        groupClaim: result.provider.groupClaim,
        enabled: result.provider.enabled,
        allowJit: result.provider.allowJit,
        mappings: result.provider.mappings.map(({ groupValue, role, scopeType, scopeId }) => ({ groupValue, role, scopeType, scopeId }))
      });
    }
  }, []);

  useEffect(() => {
    void action.run(load).catch(() => undefined);
  }, [action.run, load]);

  function updateMapping(index: number, patch: Partial<OidcGroupMappingInput>) {
    setForm((current) => ({
      ...current,
      mappings: current.mappings.map((mapping, mappingIndex) => mappingIndex === index ? { ...mapping, ...patch } : mapping)
    }));
  }

  async function save() {
    await action.run(async () => {
      const body = {
        ...form,
        clientSecret: form.clientSecret || undefined,
        mappings: form.mappings.map((mapping) => ({
          ...mapping,
          scopeId: mapping.scopeType === "global" ? null : mapping.scopeId
        }))
      };
      const result = await putJson<{ provider: OidcProviderSummary }>("/api/identity/oidc", body);
      setProvider(result.provider);
      setForm((current) => ({ ...current, clientSecret: "" }));
      setMessage("OIDC configuration saved.");
      await load();
    });
  }

  async function test() {
    await action.run(async () => {
      const result = await postJson<{ ok: boolean; issuer: string }>("/api/identity/oidc/test", {});
      setMessage(`Discovery succeeded for ${result.issuer}.`);
    });
  }

  return (
    <Panel title="OpenID Connect">
      <StatusPill status={provider?.enabled ? "active" : "disabled"} />
      <p className="muted">Use one standards-based identity provider. Local owner sign-in stays available as break-glass access.</p>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        void save().catch(() => undefined);
      }}>
        <div className="inlineForm">
          <input aria-label="OIDC issuer URL" placeholder="https://identity.example.com" type="url" value={form.issuerUrl} onChange={(event) => setForm({ ...form, issuerUrl: event.target.value })} required />
          <input aria-label="OIDC client ID" placeholder="Client ID" value={form.clientId} onChange={(event) => setForm({ ...form, clientId: event.target.value })} required />
          <input aria-label="OIDC client secret" placeholder={provider?.hasClientSecret ? "Leave blank to keep secret" : "Client secret"} type="password" value={form.clientSecret} onChange={(event) => setForm({ ...form, clientSecret: event.target.value })} required={!provider?.hasClientSecret} />
          <input aria-label="OIDC audience" placeholder="Audience" value={form.audience} onChange={(event) => setForm({ ...form, audience: event.target.value })} required />
          <input aria-label="OIDC group claim" placeholder="groups" value={form.groupClaim} onChange={(event) => setForm({ ...form, groupClaim: event.target.value })} required />
        </div>
        <label className="checkLine"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />Enable OIDC sign-in</label>
        <label className="checkLine"><input type="checkbox" checked={form.allowJit} onChange={(event) => setForm({ ...form, allowJit: event.target.checked })} />Create users just in time when a group mapping grants access</label>

        <div className="stack">
          <ButtonRow>
            <strong>Group mappings</strong>
            <button type="button" onClick={() => setForm((current) => ({
              ...current,
              mappings: [...current.mappings, { groupValue: "", role: "viewer", scopeType: "global", scopeId: null }]
            }))}><Plus size={16} />Add mapping</button>
          </ButtonRow>
          {form.mappings.map((mapping, index) => (
            <div className="inlineForm" key={`${index}-${mapping.groupValue}`}>
              <input aria-label={`OIDC group ${index + 1}`} placeholder="docker-operators" value={mapping.groupValue} onChange={(event) => updateMapping(index, { groupValue: event.target.value })} required />
              <select aria-label={`OIDC role ${index + 1}`} value={mapping.role} onChange={(event) => updateMapping(index, { role: event.target.value as OidcGroupMappingInput["role"] })}>
                <option value="admin">admin</option><option value="operator">operator</option><option value="viewer">viewer</option>
              </select>
              <select aria-label={`OIDC scope ${index + 1}`} value={mapping.scopeType} onChange={(event) => updateMapping(index, { scopeType: event.target.value as OidcGroupMappingInput["scopeType"], scopeId: event.target.value === "global" ? null : "" })}>
                <option value="global">global</option><option value="host">host</option><option value="host_tag">host tag</option>
              </select>
              {mapping.scopeType === "host" && <select aria-label={`OIDC host ${index + 1}`} value={mapping.scopeId ?? ""} onChange={(event) => updateMapping(index, { scopeId: event.target.value })} required><option value="">Select host</option>{hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}</select>}
              {mapping.scopeType === "host_tag" && <><input aria-label={`OIDC host tag ${index + 1}`} list="oidc-host-tags" placeholder="production" value={mapping.scopeId ?? ""} onChange={(event) => updateMapping(index, { scopeId: event.target.value })} required /><datalist id="oidc-host-tags">{tags.map((tag) => <option key={tag} value={tag} />)}</datalist></>}
              <button type="button" className="danger" aria-label={`Remove OIDC mapping ${index + 1}`} onClick={() => setForm((current) => ({ ...current, mappings: current.mappings.filter((_, mappingIndex) => mappingIndex !== index) }))}><Trash2 size={16} /></button>
            </div>
          ))}
        </div>
        {message && <div className="notice success" role="status">{message}</div>}
        {action.error && <div className="notice error" role="alert">{action.error}</div>}
        <ButtonRow>
          <button className="primary" disabled={action.busy}><ShieldCheck size={17} />Save identity provider</button>
          <button type="button" disabled={action.busy || !provider} onClick={() => void test().catch(() => undefined)}>Test discovery</button>
        </ButtonRow>
      </form>
    </Panel>
  );
}
