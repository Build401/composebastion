import { expect, test } from "@playwright/test";
import {
  app, backup, composeStack, composeVersion, containerResource, deploymentAnalysis,
  deploymentSource, fileHost, gotoApp, host, imageResource, managedUser, migrationPlanRun,
  fixtureNow, fixtureNowMs, mockApi, networkResource, packageJson, recoveryPoint, recoveryReadiness, recoveryProfile,
  registry, s3RecoveryTarget, smbRecoveryTarget, user, volumeResource
} from "./fixtures/dashboard.js";

test("metrics route follows host scope", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/host-metrics");
  await expect(page.getByRole("heading", { name: "Fleet metrics" })).toBeVisible();
  await page.getByLabel("Management scope").selectOption("selected");
  await expect(page.getByRole("heading", { name: "prod-01 metrics" })).toBeVisible();
});

test("recovery points surface restore drill status", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/recovery");
  await expect(page.getByRole("heading", { name: "Recovery Center" })).toBeVisible();
  await page.getByText("Recovery readiness", { exact: true }).click();
  await page.getByRole("button", { name: "Create recovery point", exact: true }).click();
  await expect(page.locator(".readinessSummaryPanel")).toContainText("Ready");
  await expect(page.locator(".readinessDetailPanel")).toContainText("Volume web_data -> /data");
  await expect(page.getByText(/Last passed|Passed/).first()).toBeVisible();
});

test("backups route renders recovery-owned backups with sparse backup pages", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/backups");
  await expect(page.getByRole("heading", { name: "Recovery Center" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Recovery", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Backups" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Backup inventory" })).toBeVisible();
  await expect(page.getByText("Create backup")).toBeVisible();
  await expect(page.getByText(/view failed to load|view failed to render/i)).toHaveCount(0);
});

test("backup auxiliary failures disclose partial data while fulfilled sections remain usable", async ({ page }) => {
  await mockApi(page, {
    failures: {
      "GET /api/backup-schedules": { status: 503, error: "Schedule service is unavailable" }
    }
  });
  await gotoApp(page, "/backups");

  const alert = page.getByRole("alert").filter({ hasText: "Backup data is partially unavailable" });
  await expect(alert).toContainText("schedules");
  await expect(alert).toContainText("Schedule service is unavailable");
  await expect(page.getByRole("heading", { name: "Backup inventory" })).toBeVisible();
  await expect(page.getByText("Backup health")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create", exact: true })).toBeEnabled();
});

test("backup deletion failures stay visible without an unhandled rejection", async ({ page }) => {
  await mockApi(page, {
    backups: [backup],
    failures: {
      [`DELETE /api/backups/${backup.id}`]: { status: 409, error: "Backup is protected by retention policy" }
    }
  });
  await gotoApp(page, "/backups");

  await page.getByTitle("Delete backup").click();
  await page.getByRole("alertdialog", { name: "Delete backup" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Backup is protected by retention policy" })).toBeVisible();
  await expect(page.getByText(backup.volumeName ?? "", { exact: true })).toBeVisible();
});

test("restore run surfaces render V1 labels", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/recovery-runs");
  await expect(page.getByRole("heading", { name: "Recovery Center" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Recovery", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore / Migration Runs" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent Restore / Migration Jobs" })).toBeVisible();
});

test("recovery drill flow uses confirmation before enqueue", { tag: ["@critical", "@backup-restore"] }, async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/recovery");
  await page.getByTitle("Run restore drill").click();
  const dialog = page.getByRole("alertdialog", { name: "Run restore drill" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Run drill" })).toBeFocused();
  await dialog.getByRole("button", { name: "Run drill" }).click();
  await expect.poll(() => mock.requests).toContain("POST /api/recovery/points/66666666-6666-4666-8666-666666666666/drill");
});

test("container detail drawer exposes logs, stats, inspect, and exec tabs", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/containers");
  await expect(page.getByRole("heading", { name: "Containers" })).toBeVisible();
  await page.getByTitle("Open logs, stats, inspect, and exec").filter({ visible: true }).click();
  await expect(page.getByRole("heading", { name: "web" })).toBeVisible();
  await page.getByRole("tab", { name: "Logs", exact: true }).click();
  await expect(page.getByText("server started")).toBeVisible();
  await page.getByRole("tab", { name: "Stats", exact: true }).click();
  await expect(page.getByText("CPUPerc")).toBeVisible();
  await page.getByRole("tab", { name: "Inspect", exact: true }).click();
  await expect(page.getByText("SECRET=<redacted>")).toBeVisible();
  await page.getByRole("tab", { name: "Run command", exact: true }).first().click();
  await expect(page.locator("form.inlineForm").getByRole("button", { name: "Run command" })).toBeVisible();
});

test("container usage consumes production-shaped streamed updates", { tag: "@sse" }, async ({ page }) => {
  let releaseSnapshotFallback!: () => void;
  const snapshotFallbackReady = new Promise<void>((resolve) => {
    releaseSnapshotFallback = resolve;
  });
  await mockApi(page, {
    usageSnapshot: [{ ID: "unrelated", CPUPerc: "0.1%", MemPerc: "0.2%", MemUsage: "1MiB / 512MiB" }],
    usageSnapshotFallbackReady: snapshotFallbackReady,
    usageStreamStats: {
      ID: "web",
      CPUPerc: "73.5%",
      MemPerc: "64.2%",
      MemUsage: "329MiB / 512MiB"
    }
  });
  try {
    await gotoApp(page, "/containers");
    if ((page.viewportSize()?.width ?? 1440) <= 700) await page.getByText("Filters and actions", { exact: true }).click();
    await page.getByRole("checkbox", { name: (page.viewportSize()?.width ?? 1440) <= 700 ? "Show mobile usage metrics" : "Show usage metrics", exact: true }).check();
    const containerRow = page.locator(".containerTable tbody tr, .mobileContainer", { hasText: "web" }).filter({ visible: true });
    await expect(containerRow).toContainText("73.5%");
    await expect(containerRow).toContainText("64.2%");
  } finally {
    releaseSnapshotFallback();
  }
});

test("Docker lifecycle submits a container stop job", { tag: ["@critical", "@docker-lifecycle"] }, async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/containers");
  const containerRow = page.locator(".containerTable tbody tr, .mobileContainer", { hasText: "web" }).filter({ visible: true });
  await containerRow.getByTitle("Stop").click();
  await expect.poll(() => mock.requests).toContain(`POST /api/hosts/${host.id}/actions`);
});

test("image update preview traps focus and restores its current trigger on every close path", async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/updates");
  await expect(page.getByRole("heading", { name: "Image Updates" })).toBeVisible();
  await expect(page.getByText(/Scanner: trivy/)).toBeVisible();
  const updateButton = page.getByTitle("Update container");
  const redeployButton = page.getByTitle("Redeploy Web");

  await updateButton.click();
  let dialog = page.getByRole("dialog", { name: "Update container" });
  await expect(dialog).toBeVisible();
  const closeButton = dialog.getByLabel("Close update preview");
  const cancelButton = dialog.getByRole("button", { name: "Cancel" });
  const confirmButton = dialog.getByRole("button", { name: "Update container" });
  await expect(cancelButton).toBeFocused();
  await expect(dialog.getByText("update_container")).toBeVisible();
  await expect(dialog.getByText("Mutable tag")).toBeVisible();

  await page.keyboard.press("Shift+Tab");
  await expect(closeButton).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancelButton).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(closeButton).toBeFocused();
  await closeButton.click();
  await expect(dialog).toHaveCount(0);
  await expect(updateButton).toBeFocused();

  await redeployButton.click();
  dialog = page.getByRole("dialog", { name: "Redeploy Web" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(redeployButton).toBeFocused();

  await updateButton.click();
  dialog = page.getByRole("dialog", { name: "Update container" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(updateButton).toBeFocused();

  await redeployButton.click();
  dialog = page.getByRole("dialog", { name: "Redeploy Web" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Redeploy stack" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(redeployButton).toBeFocused();
  await expect.poll(() => mock.requests).toContain(`POST /api/compose/${app.stackId}/deploy`);
});

test("image update confirmation restores focus only after a slow action settles", async ({ page }) => {
  let releaseUpdate!: () => void;
  const updateReady = new Promise<void>((resolve) => {
    releaseUpdate = resolve;
  });
  const mock = await mockApi(page, { containerUpdateReady: updateReady });
  await gotoApp(page, "/updates");
  const updateButton = page.getByTitle("Update container");
  await updateButton.click();
  const dialog = page.getByRole("dialog", { name: "Update container" });
  await dialog.getByRole("button", { name: "Update container" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => mock.requests).toContain(`POST /api/hosts/${host.id}/actions`);
  await expect(updateButton).toBeDisabled();

  releaseUpdate();
  await expect(page.locator(".notice.success[role='status']")).toContainText("Container update successful");
  await expect(updateButton).toBeEnabled();
  await expect(updateButton).toBeFocused();
});

test("image update confirmation consumes failed action rejections and restores focus", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  await mockApi(page, { failContainerUpdate: true });
  await gotoApp(page, "/updates");
  const updateButton = page.getByTitle("Update container");
  await updateButton.click();
  const dialog = page.getByRole("dialog", { name: "Update container" });
  await dialog.getByRole("button", { name: "Update container" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".notice.error")).toContainText("Container update failed intentionally");
  await expect(updateButton).toBeEnabled();
  await expect(updateButton).toBeFocused();
  await page.waitForTimeout(50);
  expect(pageErrors).toEqual([]);
});

test("image update preview failure is rendered without an unhandled rejection and restores focus", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  await mockApi(page, { failUpdatePreview: true });
  await gotoApp(page, "/updates");
  const updateButton = page.getByTitle("Update container");
  await updateButton.click();

  await expect(page.getByRole("dialog", { name: "Update container" })).toHaveCount(0);
  await expect(page.locator(".notice.error")).toContainText("Update preview failed intentionally");
  await expect(updateButton).toBeEnabled();
  await expect(updateButton).toBeFocused();
  await page.waitForTimeout(50);
  expect(pageErrors).toEqual([]);
});

test("image update inventory load failures are contained and disclosed", async ({ page }) => {
  await mockApi(page, {
    failures: {
      "GET /api/image-updates": { status: 503, error: "Update inventory is unavailable" }
    }
  });
  await gotoApp(page, "/updates");

  await expect(page.getByRole("alert").filter({ hasText: "Update inventory is unavailable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Image Updates" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check now" })).toBeEnabled();
});
