import { expect, test } from "@playwright/test";
import {
  app, backup, composeStack, composeVersion, containerResource, deploymentAnalysis,
  deploymentSource, fileHost, gotoApp, host, imageResource, managedUser, migrationPlanRun,
  fixtureNow, fixtureNowMs, mockApi, networkResource, packageJson, recoveryPoint, recoveryReadiness, recoveryProfile,
  registry, s3RecoveryTarget, smbRecoveryTarget, user, volumeResource
} from "./fixtures/dashboard.js";

test("current product documentation screenshots", { tag: "@docs-screenshot" }, async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-08-21T10:00:00.000Z"));
  await mockApi(page, {
    hosts: [host, fileHost],
    resources: [containerResource, volumeResource, networkResource, imageResource],
    composeStacks: [composeStack],
    composeVersions: [composeVersion],
    deploymentSources: [deploymentSource],
    deploymentAnalysis,
    recoveryTargets: [s3RecoveryTarget, smbRecoveryTarget],
    backups: [backup],
    registries: [registry],
    users: [user, managedUser]
  });

  const capture = async (route: string, name: string, prepare?: () => Promise<void>) => {
    await gotoApp(page, route);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    if (prepare) await prepare();
    await page.waitForTimeout(150);
    await expect(page).toHaveScreenshot(name, {
      animations: "disabled",
      caret: "hide",
      fullPage: false,
      // Chromium occasionally rasterizes icon/glyph edge pixels differently even
      // inside the pinned image. This is under 0.07% of the 1440×1040 frame and
      // remains far below a visible copy, layout, or component change.
      maxDiffPixels: 1_000
    });
  };

  await capture("/home", "dashboard-overview.png");
  await capture("/apps", "services-inventory.png");
  await capture(`/apps?app=${encodeURIComponent(app.id)}&section=connections`, "app-connections.png");
  await capture("/containers", "containers-console.png", async () => {
    await page.getByTitle("Open logs, stats, inspect, and exec").filter({ visible: true }).click();
    await expect(page.getByRole("heading", { name: "web" })).toBeVisible();
  });
  await capture("/images", "images-inventory.png");
  await capture("/images", "images-cleanup.png", async () => {
    await page.getByLabel("Action host").selectOption(host.id);
    await page.getByRole("button", { name: "Clean unused" }).click();
    await expect(page.getByRole("heading", { name: "Clean unused images" })).toBeVisible();
  });
  await capture("/networks", "networks-inventory.png");
  await capture("/volumes", "volumes-inventory.png");
  await capture("/hosts", "hosts-inventory.png");
  await capture("/ssh", "ssh-connections.png");
  await capture("/host-metrics", "host-metrics.png");
  await capture("/deploy", "deploy-library.png");
  await capture("/deployments", "safe-deploy.png");
  await capture("/agents", "outbound-agents.png");
  await capture("/access", "access-control.png");
  await capture("/ingress", "managed-ingress.png");
  await capture("/catalog", "catalog-templates.png");
  await capture("/files", "host-files.png");
  await capture("/services", "compose-stacks.png", async () => {
    await page.getByTitle("Advanced deployment settings").click();
    await expect(page.getByLabel(`Advanced deployment settings for ${composeStack.name}`)).toBeVisible();
  });
  await capture("/updates", "image-updates.png");
  await capture("/recovery", "recovery-center.png");
  await capture("/recovery-move", "recovery-move.png");
  await capture("/recovery-schedules", "recovery-schedules.png");
  await capture("/recovery-targets", "backup-storage.png");
  await capture("/backups", "backups-workflows.png");
  await capture("/recovery-runs", "restore-runs.png");
  await capture("/alerts", "alerts-rules-history.png");
  await capture("/admin", "registries.png", async () => {
    await page.getByRole("button", { name: "Registries" }).click();
    await expect(page.getByRole("heading", { name: "Registries" })).toBeVisible();
  });
  await capture("/admin", "users-and-sessions.png", async () => {
    await page.getByRole("button", { name: "General" }).click();
    await expect(page.getByRole("heading", { name: "Active Sessions" })).toBeVisible();
  });
  await capture("/admin", "audit-log.png", async () => {
    await page.getByRole("button", { name: "Audit" }).click();
    await expect(page.getByRole("heading", { name: "Audit Log" })).toBeVisible();
  });
  await capture("/admin", "admin-operations.png", async () => {
    await page.getByRole("button", { name: "Operations" }).click();
    await expect(page.locator(".opsSummary strong", { hasText: "Readiness" })).toBeVisible();
  });
  await capture("/learn", "guided-help.png");
});
