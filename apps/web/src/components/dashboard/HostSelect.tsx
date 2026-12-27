import type { DockerHost } from "@composebastion/shared";

export function HostSelect({ hosts, value, onChange, ariaLabel, disabled }: { disabled?: boolean; ariaLabel?: string; hosts: DockerHost[]; value: string; onChange: (value: string) => void }) {
  return (
    <select disabled={disabled} aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} required>
      <option value="">Select host</option>
      {hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}
    </select>
  );
}
