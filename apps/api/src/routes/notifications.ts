import type { FastifyInstance } from "fastify";
import { idSchema, notificationDeliveryStatusSchema } from "@composebastion/shared";
import { z } from "zod";
import { withTransaction } from "../db/pool.js";
import { requireRole } from "../services/auth.js";
import { createChannel, listChannels } from "../services/alerts.js";
import {
  createNotificationSubscription,
  deleteNotificationSubscription,
  listNotificationDeliveries,
  listNotificationSubscriptions,
  retireNotificationChannel,
  retryNotificationDelivery,
  sendNotificationChannelTest,
  updateNotificationSubscription
} from "../services/notifications.js";
import {
  auditContextFromRequest,
  auditPrincipalFromRequest,
  writeAuditEvent
} from "../services/audit.js";
import { authenticatedReadRateLimit, sensitiveMutationRateLimit } from "../services/rateLimits.js";

const deliveryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  status: notificationDeliveryStatusSchema.optional()
});

export async function registerNotificationRoutes(app: FastifyInstance) {
  // Notification configuration and history can span multiple hosts. Requiring
  // a global grant here prevents a scoped principal from inferring events or
  // destinations outside its authorized host set.
  const viewer = requireRole(["owner", "admin", "operator", "viewer"]);
  const operator = requireRole(["owner", "admin", "operator"]);

  app.get("/api/notification-channels", { preHandler: operator, config: { rateLimit: authenticatedReadRateLimit } }, async () => ({
    channels: await listChannels()
  }));

  app.post("/api/notification-channels", { preHandler: operator, config: { rateLimit: sensitiveMutationRateLimit } }, async (request) => {
    const channel = await createChannel(request.body, async (client, created) => {
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        action: "notification.channel.create",
        targetKind: "notification_channel",
        targetId: created.id,
        details: { provider: created.type },
        ...auditContextFromRequest(request)
      }, client);
    });
    return { channel };
  });

  app.delete("/api/notification-channels/:id", { preHandler: operator, config: { rateLimit: sensitiveMutationRateLimit } }, async (request) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    await withTransaction(async (client) => {
      await retireNotificationChannel(id, client);
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        action: "notification.channel.delete",
        targetKind: "notification_channel",
        targetId: id,
        details: { retainedForDeliveryHistory: true },
        ...auditContextFromRequest(request)
      }, client);
    });
    return { ok: true };
  });

  app.post("/api/notification-channels/:id/test", { preHandler: operator, config: { rateLimit: sensitiveMutationRateLimit } }, async (request) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    await writeAuditEvent({
      ...auditPrincipalFromRequest(request),
      action: "notification.channel.test",
      targetKind: "notification_channel",
      targetId: id,
      details: { phase: "intent" },
      ...auditContextFromRequest(request)
    });
    return { ok: true, response: await sendNotificationChannelTest(id) };
  });

  app.get("/api/notification-subscriptions", { preHandler: viewer, config: { rateLimit: authenticatedReadRateLimit } }, async () => ({
    subscriptions: await listNotificationSubscriptions()
  }));

  app.post("/api/notification-subscriptions", { preHandler: operator, config: { rateLimit: sensitiveMutationRateLimit } }, async (request) => {
    const subscription = await withTransaction(async (client) => {
      const created = await createNotificationSubscription(request.body, request.user?.id, client);
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        action: "notification.subscription.create",
        targetKind: "notification_subscription",
        targetId: created.id,
        ...auditContextFromRequest(request)
      }, client);
      return created;
    });
    return { subscription };
  });

  app.put("/api/notification-subscriptions/:id", { preHandler: operator, config: { rateLimit: sensitiveMutationRateLimit } }, async (request) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    const subscription = await withTransaction(async (client) => {
      const updated = await updateNotificationSubscription(id, request.body, client);
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        action: "notification.subscription.update",
        targetKind: "notification_subscription",
        targetId: id,
        ...auditContextFromRequest(request)
      }, client);
      return updated;
    });
    return { subscription };
  });

  app.delete("/api/notification-subscriptions/:id", { preHandler: operator, config: { rateLimit: sensitiveMutationRateLimit } }, async (request) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    await withTransaction(async (client) => {
      await deleteNotificationSubscription(id, client);
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        action: "notification.subscription.delete",
        targetKind: "notification_subscription",
        targetId: id,
        ...auditContextFromRequest(request)
      }, client);
    });
    return { ok: true };
  });

  app.get("/api/notification-deliveries", { preHandler: viewer, config: { rateLimit: authenticatedReadRateLimit } }, async (request) => ({
    deliveries: await listNotificationDeliveries(deliveryQuerySchema.parse(request.query ?? {}))
  }));

  app.post("/api/notification-deliveries/:id/retry", { preHandler: operator, config: { rateLimit: sensitiveMutationRateLimit } }, async (request) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    await withTransaction(async (client) => {
      await retryNotificationDelivery(id, client);
      await writeAuditEvent({
        ...auditPrincipalFromRequest(request),
        action: "notification.delivery.retry",
        targetKind: "notification_delivery",
        targetId: id,
        ...auditContextFromRequest(request)
      }, client);
    });
    return { ok: true };
  });
}
