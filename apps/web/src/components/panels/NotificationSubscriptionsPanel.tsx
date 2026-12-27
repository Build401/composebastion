import { useCallback, useEffect, useState } from "react";
import type { DockerHost, NotificationChannel, NotificationDelivery, NotificationSubscription } from "@composebastion/shared";
import { api, deleteJson, postJson } from "../../api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { formatDate } from "../../lib/format.js";
import { ButtonRow, DataTable, Panel, StatusPill } from "../ui/primitives.js";

export function NotificationSubscriptionsPanel({ channels, hosts }: { channels: NotificationChannel[]; hosts: DockerHost[] }) {
  const action = useAsyncAction();
  const [subscriptions, setSubscriptions] = useState<NotificationSubscription[]>([]);
  const [deliveries, setDeliveries] = useState<NotificationDelivery[]>([]);
  const [form, setForm] = useState({
    name: "Operations",
    channelId: "",
    eventTypes: "deployment.succeeded,deployment.rolled_back,deployment.rollback_failed",
    minimumSeverity: "warning",
    hostId: "",
    hostTag: ""
  });

  const load = useCallback(async () => {
    const [subscriptionResult, deliveryResult] = await Promise.all([
      api<{ subscriptions: NotificationSubscription[] }>("/api/notification-subscriptions"),
      api<{ deliveries: NotificationDelivery[] }>("/api/notification-deliveries?limit=50")
    ]);
    setSubscriptions(subscriptionResult.subscriptions);
    setDeliveries(deliveryResult.deliveries);
  }, []);

  useEffect(() => { void action.run(load).catch(() => undefined); }, [action.run, load]);
  useEffect(() => {
    if (!form.channelId && channels[0]?.id) setForm((current) => ({ ...current, channelId: channels[0]!.id }));
  }, [channels, form.channelId]);

  async function createSubscription() {
    await action.run(async () => {
      await postJson("/api/notification-subscriptions", {
        name: form.name,
        channelId: form.channelId,
        eventTypes: form.eventTypes.split(",").map((value) => value.trim()).filter(Boolean),
        minimumSeverity: form.minimumSeverity,
        hostIds: form.hostId ? [form.hostId] : [],
        hostTags: form.hostTag.trim() ? [form.hostTag.trim()] : [],
        enabled: true
      });
      await load();
    });
  }

  async function removeSubscription(id: string) {
    await action.run(async () => {
      await deleteJson(`/api/notification-subscriptions/${id}`);
      await load();
    });
  }

  async function retryDelivery(id: string) {
    await action.run(async () => {
      await postJson(`/api/notification-deliveries/${id}/retry`, {});
      await load();
    });
  }

  return (
    <>
      <Panel title="Event subscriptions">
        <p>Route durable deployment, recovery, host, agent, update, and security events by severity, host, or tag.</p>
        <form className="stack" onSubmit={(event) => { event.preventDefault(); void createSubscription().catch(() => undefined); }}>
          <input aria-label="Subscription name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
          <select aria-label="Notification channel" value={form.channelId} onChange={(event) => setForm({ ...form, channelId: event.target.value })} required>
            <option value="">Select a channel</option>
            {channels.filter((channel) => channel.enabled).map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
          </select>
          <input aria-label="Event types" value={form.eventTypes} onChange={(event) => setForm({ ...form, eventTypes: event.target.value })} placeholder="Comma-separated event types; blank matches all" />
          <select aria-label="Minimum severity" value={form.minimumSeverity} onChange={(event) => setForm({ ...form, minimumSeverity: event.target.value })}>
            <option value="info">Info</option><option value="warning">Warning</option><option value="error">Error</option><option value="critical">Critical</option>
          </select>
          <select aria-label="Subscription host" value={form.hostId} onChange={(event) => setForm({ ...form, hostId: event.target.value })}>
            <option value="">All hosts</option>{hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}
          </select>
          <input aria-label="Subscription host tag" value={form.hostTag} onChange={(event) => setForm({ ...form, hostTag: event.target.value })} placeholder="Optional host tag" />
          <ButtonRow><button className="primary" disabled={action.busy || !form.channelId}>Save subscription</button></ButtonRow>
        </form>
        {action.error && <div className="notice error" role="alert">{action.error}</div>}
        <DataTable rows={subscriptions} columns={["Name", "Events", "Scope", "Severity", "Actions"]} render={(subscription) => [
          <strong key="name">{subscription.name}</strong>,
          <span key="events">{subscription.eventTypes.length ? subscription.eventTypes.join(", ") : "All events"}</span>,
          <span key="scope">{subscription.hostIds.length ? `${subscription.hostIds.length} host(s)` : subscription.hostTags.length ? `tag: ${subscription.hostTags.join(", ")}` : "All hosts"}</span>,
          <StatusPill key="severity" status={subscription.minimumSeverity} />,
          <button key="delete" className="danger" type="button" onClick={() => void removeSubscription(subscription.id)}>Delete</button>
        ]} />
      </Panel>
      <Panel title="Delivery history">
        <p>Destinations and payload secrets are redacted. Failed deliveries remain available for manual retry.</p>
        <DataTable rows={deliveries} columns={["Event", "Severity", "Status", "Attempts", "When", "Result"]} render={(delivery) => [
          <span key="event">{delivery.eventType}</span>,
          <StatusPill key="severity" status={delivery.severity} />,
          <StatusPill key="status" status={delivery.status} />,
          <span key="attempts">{delivery.attemptCount}/5</span>,
          <span key="date">{formatDate(delivery.deliveredAt ?? delivery.createdAt)}</span>,
          delivery.status === "failed" ? <button key="retry" type="button" onClick={() => void retryDelivery(delivery.id)}>Retry</button> : <span key="error">{delivery.lastError ?? "—"}</span>
        ]} />
      </Panel>
    </>
  );
}
