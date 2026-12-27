import { expect, test } from "@playwright/test";
import { composeStack, gotoApp, mockApi } from "./fixtures/dashboard.js";

test("1.3 control-plane navigation exposes the integrated operator workflows", { tag: ["@critical", "@control-plane"] }, async ({ page }) => {
  const mock = await mockApi(page, { composeStacks: [composeStack] });

  await gotoApp(page, "/deployments");
  await expect(page.getByRole("heading", { name: "Safe Deploy" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recovery-backed deployment" })).toBeVisible();
  await page.getByText("Git automation", { exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Git automation" })).toBeVisible();

  await gotoApp(page, "/agents");
  await expect(page.getByRole("heading", { name: "Outbound agents" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Enroll a host" })).toBeVisible();

  await gotoApp(page, "/access");
  await expect(page.getByRole("heading", { name: "Service accounts" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "API tokens" })).toBeVisible();

  await gotoApp(page, "/ingress");
  await expect(page.getByRole("heading", { name: "Traefik gateways" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Managed routes" })).toBeVisible();

  await gotoApp(page, "/alerts");
  await expect(page.getByRole("heading", { name: "Event subscriptions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Delivery history" })).toBeVisible();

  await gotoApp(page, "/hosts?view=metrics");
  await expect(page.getByRole("heading", { name: "Fleet metrics" })).toBeVisible();

  await expect.poll(() => mock.requests).toEqual(expect.arrayContaining([
    "GET /api/deployment-runs",
    "GET /api/deployment-sources",
    "GET /api/agents",
    "GET /api/agent-enrollments",
    "GET /api/service-accounts",
    "GET /api/api-tokens",
    "GET /api/identity/oidc",
    "GET /api/ingress/gateways",
    "GET /api/ingress/routes",
    "GET /api/notification-subscriptions",
    "GET /api/notification-deliveries",
    "GET /api/fleet/summary"
  ]));
});
