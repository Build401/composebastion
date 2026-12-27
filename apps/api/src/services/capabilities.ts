import type { Capability, CapabilityKey } from "@composebastion/shared";
import { query } from "../db/pool.js";

const capabilityKeys = [
  "safe_deploy",
  "git_automation",
  "outbound_agent",
  "fleet",
  "oidc",
  "notifications",
  "managed_ingress"
] as const satisfies readonly CapabilityKey[];

type CapabilityCountRow = Record<CapabilityKey, string>;

export async function listCapabilities(): Promise<Capability[]> {
  const result = await query<CapabilityCountRow>(
    `SELECT
       (SELECT count(*)::text FROM deployment_runs) AS safe_deploy,
       (SELECT count(*)::text FROM git_webhook_deliveries) AS git_automation,
       (SELECT count(*)::text FROM outbound_agents) AS outbound_agent,
       (SELECT count(DISTINCT host_id)::text FROM fleet_host_snapshots) AS fleet,
       (SELECT count(*)::text FROM oidc_provider_config WHERE enabled = true) AS oidc,
       (SELECT count(*)::text FROM notification_subscriptions WHERE enabled = true) AS notifications,
       (SELECT count(*)::text FROM ingress_gateways WHERE status <> 'disabled') AS managed_ingress`
  );
  const counts = result.rows[0];
  if (!counts) throw new Error("Capability counts were not returned");

  return capabilityKeys.map((key) => ({
    key,
    enabled: true,
    maturity: "beta",
    usageCount: Number(counts[key] ?? 0),
    usageTrackedLocally: true
  }));
}
