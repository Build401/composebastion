import { useEffect, useMemo, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import type { AccessGrant, AdminUser, DockerHost, UserAccessGrantInput } from "@composebastion/shared";
import { api, putJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { ButtonRow, Panel } from "../ui/primitives.js";

const roleRank = { viewer: 1, operator: 2, admin: 3, owner: 4 } as const;

export function UserAccessGrantsPanel({ users, currentUser }: { users: AdminUser[]; currentUser: AdminUser }) {
  const action = useAsyncAction();
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [hosts, setHosts] = useState<DockerHost[]>([]);
  const [selectedUserId, setSelectedUserId] = useState(() => users.find((user) => user.role !== "owner" && user.id !== currentUser.id)?.id || users[0]?.id || "");
  const [draft, setDraft] = useState<UserAccessGrantInput[]>([]);
  const [saved, setSaved] = useState(false);
  const selectedUser = users.find((user) => user.id === selectedUserId) ?? null;
  const tags = useMemo(() => [...new Set(hosts.flatMap((host) => host.tags))].sort(), [hosts]);

  useEffect(() => {
    void action.run(async () => {
      const [grantResult, hostResult] = await Promise.all([
        api<{ grants: AccessGrant[] }>("/api/access-grants?principalType=user"),
        api<{ hosts: DockerHost[] }>("/api/hosts")
      ]);
      setGrants(grantResult.grants);
      setHosts(hostResult.hosts);
      setSelectedUserId((current) => current || users.find((user) => user.role !== "owner" && user.id !== currentUser.id)?.id || users[0]?.id || "");
    }).catch(() => undefined);
  }, [action.run, currentUser.id, users]);

  useEffect(() => {
    if (!selectedUserId) return;
    setDraft(grants.filter((grant) => grant.principalId === selectedUserId).map(({ role, scopeType, scopeId }) => ({ role, scopeType, scopeId })));
    setSaved(false);
  }, [grants, selectedUserId]);

  function updateGrant(index: number, patch: Partial<UserAccessGrantInput>) {
    setDraft((current) => current.map((grant, grantIndex) => grantIndex === index ? { ...grant, ...patch } : grant));
    setSaved(false);
  }

  async function save() {
    if (!selectedUser) return;
    const result = await action.run(() => putJson<{ grants: AccessGrant[] }>(`/api/access-grants/users/${selectedUser.id}`, { grants: draft }));
    setGrants((current) => [...current.filter((grant) => grant.principalId !== selectedUser.id), ...result.grants]);
    setSaved(true);
  }

  const editable = Boolean(selectedUser && selectedUser.role !== "owner" && selectedUser.id !== currentUser.id);
  const allowedRoles = (["admin", "operator", "viewer"] as const).filter((role) => selectedUser && roleRank[role] <= roleRank[selectedUser.role]);

  return (
    <Panel title="Scoped user access">
      <p className="muted">A user's role is a ceiling. Grants can restrict that role globally, to one host, or to hosts carrying a tag; they can never elevate it.</p>
      <label>
        User
        <select value={selectedUserId} onChange={(event) => setSelectedUserId(event.target.value)}>
          <option value="">Select user</option>
          {users.map((user) => <option key={user.id} value={user.id}>{user.name || user.email} · {user.role}</option>)}
        </select>
      </label>
      {selectedUser?.role === "owner" && <div className="notice warning">Owners always retain exactly one global owner grant.</div>}
      {selectedUser?.id === currentUser.id && selectedUser.role !== "owner" && <div className="notice warning">Ask another administrator to change your grants; saving permission changes revokes active sessions immediately.</div>}
      {draft.map((grant, index) => (
        <div className="inlineForm" key={`${index}-${grant.scopeType}-${grant.scopeId ?? ""}`}>
          <select aria-label={`Grant role ${index + 1}`} value={grant.role} disabled={!editable} onChange={(event) => updateGrant(index, { role: event.target.value as UserAccessGrantInput["role"] })}>
            {selectedUser?.role === "owner" && <option value="owner">owner</option>}
            {allowedRoles.map((role) => <option key={role} value={role}>{role}</option>)}
          </select>
          <select aria-label={`Grant scope ${index + 1}`} value={grant.scopeType} disabled={!editable} onChange={(event) => updateGrant(index, { scopeType: event.target.value as UserAccessGrantInput["scopeType"], scopeId: event.target.value === "global" ? null : "" })}>
            <option value="global">global</option><option value="host">host</option><option value="host_tag">host tag</option>
          </select>
          {grant.scopeType === "host" && <select aria-label={`Grant host ${index + 1}`} value={grant.scopeId ?? ""} disabled={!editable} onChange={(event) => updateGrant(index, { scopeId: event.target.value })} required><option value="">Select host</option>{hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}</select>}
          {grant.scopeType === "host_tag" && <><input aria-label={`Grant host tag ${index + 1}`} list="user-access-host-tags" value={grant.scopeId ?? ""} disabled={!editable} onChange={(event) => updateGrant(index, { scopeId: event.target.value })} required /><datalist id="user-access-host-tags">{tags.map((tag) => <option key={tag} value={tag} />)}</datalist></>}
          {editable && <button type="button" className="danger" aria-label={`Remove grant ${index + 1}`} disabled={draft.length <= 1} onClick={() => setDraft((current) => current.filter((_, grantIndex) => grantIndex !== index))}><Trash2 size={16} /></button>}
        </div>
      ))}
      {editable && <ButtonRow>
        <button type="button" onClick={() => setDraft((current) => [...current, { role: allowedRoles.at(-1) ?? "viewer", scopeType: "global", scopeId: null }])}><Plus size={16} />Add grant</button>
        <button type="button" className="primary" disabled={action.busy || draft.length === 0} onClick={() => void save().catch(() => undefined)}><Save size={16} />Save grants</button>
      </ButtonRow>}
      {saved && <div className="notice success" role="status">Access grants saved. Existing sessions for that user were revoked.</div>}
      {action.error && <div className="notice error" role="alert">{action.error}</div>}
    </Panel>
  );
}
