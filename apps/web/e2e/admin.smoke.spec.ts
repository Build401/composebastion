import { expect, test } from "@playwright/test";
import {
  app, backup, composeStack, composeVersion, containerResource, deploymentAnalysis,
  deploymentSource, fileHost, gotoApp, host, imageResource, managedUser, migrationPlanRun,
  fixtureNow, fixtureNowMs, mockApi, networkResource, packageJson, recoveryPoint, recoveryReadiness, recoveryProfile,
  registry, s3RecoveryTarget, smbRecoveryTarget, user, volumeResource
} from "./fixtures/dashboard.js";

test("first-run setup reaches the dashboard", { tag: ["@critical", "@setup"] }, async ({ page }) => {
  await mockApi(page, { needsSetup: true, hosts: [] });
  await gotoApp(page, "/");
  await expect(page.getByRole("heading", { name: "ComposeBastion" })).toBeVisible();
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password").fill("long-enough-password");
  await page.getByRole("button", { name: "Create Admin" }).click();
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect(page.getByText("Your apps will appear here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Host", exact: true })).toBeVisible();
});

test("login reaches the dashboard through the signed-out screen", { tag: ["@critical", "@login"] }, async ({ page }) => {
  const mock = await mockApi(page, { requiresLogin: true });
  await gotoApp(page, "/");
  await expect(page.getByRole("heading", { name: "ComposeBastion" })).toBeVisible();
  await page.getByLabel("Username or email").fill("admin");
  await page.getByLabel("Password").fill("long-enough-password");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect.poll(() => mock.requests).toContain("POST /api/auth/login");
});

test("keyboard focus and theme toggle are visible", { tag: ["@critical", "@navigation"] }, async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/overview");
  await expect(page.getByRole("heading", { name: "Your apps" })).toBeVisible();
  await expect(page.locator(".globalSearch")).toHaveCSS("display", "grid");
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: /Search apps, addresses, and hosts/ })).toBeFocused();
  const openSidebar = page.getByRole("button", { name: "Open sidebar" });
  if ((page.viewportSize()?.width ?? 1_440) <= 980) {
    await openSidebar.click();
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  }
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("button", { name: /dark mode/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("reduced-motion mode keeps focus and contrast usable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockApi(page);
  await gotoApp(page, "/overview");
  await expect(page.locator(".globalSearch")).toHaveCSS("display", "grid");
  const search = page.getByRole("searchbox", { name: /Search apps, addresses, and hosts/ });
  await search.focus();
  await expect(search).toBeFocused();

  const focusVisible = await search.evaluate((element) => {
    const style = getComputedStyle(element.closest(".globalSearch") ?? element);
    return style.outlineStyle !== "none" || style.boxShadow !== "none";
  });
  expect(focusVisible).toBe(true);

  const transitionDurationMs = await search.evaluate((element) => {
    const raw = getComputedStyle(element).transitionDuration.split(",")[0]?.trim() ?? "0s";
    if (raw.endsWith("ms")) return Number.parseFloat(raw);
    if (raw.endsWith("s")) return Number.parseFloat(raw) * 1000;
    return Number.parseFloat(raw);
  });
  expect(transitionDurationMs).toBeLessThanOrEqual(0.01);

  const contrastRatio = await search.evaluate((element) => {
    const parseRgb = (value: string) => {
      const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
    };
    const luminance = ([r, g, b]: number[]) => {
      const channels = [r, g, b].map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const style = getComputedStyle(element);
    const shellStyle = getComputedStyle(element.closest(".globalSearch") ?? element);
    const color = parseRgb(style.color);
    const background = parseRgb(shellStyle.backgroundColor);
    if (!color || !background) return 0;
    const lighter = Math.max(luminance(color), luminance(background));
    const darker = Math.min(luminance(color), luminance(background));
    return (lighter + 0.05) / (darker + 0.05);
  });
  expect(contrastRatio).toBeGreaterThan(3);
});

test("operations panel exposes readiness, backup health, and failed jobs", { tag: ["@critical", "@admin"] }, async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/admin");
  await page.getByRole("button", { name: "Operations" }).click();
  await expect(page.locator(".opsSummary strong", { hasText: "Readiness" })).toBeVisible();
  await expect(page.locator(".opsSummary")).toContainText("active · 1 active");
  await expect(page.locator(".opsSummary strong", { hasText: "Worker heartbeat" })).toBeVisible();
  await expect(page.locator(".opsSummary strong", { hasText: "Backups" })).toBeVisible();
  await expect(page.getByText("sync failed")).toBeVisible();
  await expect(page.getByText(/Confirm SSH or agent connectivity/)).toBeVisible();
});

test("job actions expose recovery context and confirm focus return", async ({ page }) => {
  let releaseCancel!: () => void;
  const cancelReady = new Promise<void>((resolve) => {
    releaseCancel = resolve;
  });
  const mock = await mockApi(page, { cancelJobReady: cancelReady });
  await gotoApp(page, "/admin");
  await page.getByRole("button", { name: "Jobs" }).click();
  await expect(page.getByText(/Confirm SSH or agent connectivity/)).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => mock.requests).toContain("POST /api/jobs/33333333-3333-4333-8333-333333333333/retry");

  const cancelJobButton = page.getByRole("button", { name: "Cancel" }).first();
  await cancelJobButton.click();
  const dialog = page.getByRole("alertdialog", { name: "Cancel queued job" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Confirm" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(cancelJobButton).toBeFocused();

  await cancelJobButton.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(cancelJobButton).toBeDisabled();
  await expect(page.getByRole("heading", { name: "Operation jobs" })).toBeFocused();
  releaseCancel();
  await expect(cancelJobButton).toBeEnabled();
});

test("high-impact deletion flows require exact typed confirmation", async ({ page }) => {
  await mockApi(page, {
    resources: [containerResource, volumeResource, networkResource],
    composeStacks: [composeStack]
  });

  await gotoApp(page, "/volumes");
  await page.getByTitle("Remove volume").click();
  let dialog = page.getByRole("alertdialog", { name: "Permanently remove volume" });
  const volumeInput = dialog.getByRole("textbox");
  await expect(volumeInput).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Remove volume" })).toBeDisabled();
  await volumeInput.fill("wrong-volume");
  await expect(dialog.getByRole("button", { name: "Remove volume" })).toBeDisabled();
  await volumeInput.fill(volumeResource.name);
  await expect(dialog.getByRole("button", { name: "Remove volume" })).toBeEnabled();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Prune", exact: true }).click();
  dialog = page.getByRole("alertdialog", { name: "Prune volumes" });
  await dialog.getByRole("textbox").fill(host.name);
  await expect(dialog.getByRole("button", { name: "Prune" })).toBeEnabled();
  await page.keyboard.press("Escape");

  await gotoApp(page, "/compose");
  await page.getByTitle("Advanced deployment settings").click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  dialog = page.getByRole("alertdialog", { name: "Remove service from Docker" });
  await expect(dialog.getByRole("button", { name: "Compose down" })).toBeEnabled();
  await page.keyboard.press("Escape");

  await gotoApp(page, "/admin");
  await page.getByRole("button", { name: "General" }).click();
  await page.getByLabel("Backup passphrase").fill("qualification-passphrase");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  dialog = page.getByRole("alertdialog", { name: "Import configuration" });
  await expect(dialog.getByRole("button", { name: "Import configuration" })).toBeDisabled();
  await dialog.getByRole("textbox").fill("IMPORT");
  await expect(dialog.getByRole("button", { name: "Import configuration" })).toBeEnabled();
  await page.keyboard.press("Escape");
});

test("destructive network, alert, registry, user, and self-update actions use danger dialogs", async ({ page }) => {
  await mockApi(page, {
    resources: [containerResource, networkResource],
    registries: [registry],
    users: [user, managedUser],
    selfUpdateAvailable: true
  });

  const expectDangerDialog = async (name: string) => {
    const dialog = page.getByRole("alertdialog", { name });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  };

  await gotoApp(page, "/networks");
  await page.getByTitle("Remove network").click();
  await expectDangerDialog("Remove network");

  await gotoApp(page, "/alerts");
  await page.getByRole("row", { name: /CPU sustained/ }).locator("button.danger").click();
  await expectDangerDialog("Delete alert rule");

  await gotoApp(page, "/admin");
  await page.getByRole("button", { name: "Registries" }).click();
  await page.getByRole("row", { name: /Private registry/ }).locator("button.danger").click();
  await expectDangerDialog("Delete registry");

  await page.getByRole("button", { name: "Users" }).click();
  await page.getByRole("row", { name: /Managed Operator/ }).locator("button.danger").click();
  await expectDangerDialog("Delete user");

  await page.getByRole("button", { name: "Operations" }).click();
  await page.getByRole("button", { name: "Update to latest version v1.2.2" }).click();
  const updateDialog = page.getByRole("alertdialog", { name: "Restart ComposeBastion" });
  await expect(updateDialog).toContainText(`Update from v${packageJson.version} to v1.2.2`);
  await expect(updateDialog).toContainText("app and worker will restart");
  await expectDangerDialog("Restart ComposeBastion");
});

test("alerts show silences and history", { tag: ["@critical", "@alerts"] }, async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/alerts");
  await expect(page.getByRole("heading", { name: "Alerts" })).toBeVisible();
  await expect(page.getByText("CPU sustained")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Maintenance" })).toBeVisible();
  await expect(page.getByText("CPU recovered")).toBeVisible();
  await expect(page.getByText("Channel Test History")).toBeVisible();
  await expect(page.getByRole("cell", { name: "success" })).toBeVisible();
});

test("failed alert channel tests refresh into history", async ({ page }) => {
  await mockApi(page, { failChannelTest: true });
  await gotoApp(page, "/alerts");
  await page.getByRole("button", { name: "Test" }).click();
  await expect(page.locator(".notice.error", { hasText: "Webhook failed with 500" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "failed", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Webhook failed with 500" })).toBeVisible();
});

test("viewer alerts avoid operator endpoints and show read-only history", async ({ page }) => {
  const mock = await mockApi(page, { role: "viewer" });
  await gotoApp(page, "/alerts");
  await expect(page.getByRole("heading", { name: "Alerts" })).toBeVisible();
  await expect(page.getByText("Channel Test History")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Maintenance" })).toBeVisible();
  await expect(page.getByText("CPU recovered")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Channel" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save Rule" })).toHaveCount(0);
  await expect.poll(() => mock.requests.filter((request) => [
    "GET /api/alerts/channels",
    "GET /api/alerts/rules",
    "POST /api/alerts/channels",
    "POST /api/alerts/rules",
    "POST /api/alerts/silences"
  ].includes(request))).toEqual([]);
});

test("viewer direct restricted routes redirect without issuing mutation requests", { tag: ["@critical", "@rbac"] }, async ({ page }) => {
  const mock = await mockApi(page, { role: "viewer" });
  await gotoApp(page, "/deploy");
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("link", { name: "Deploy", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Host", exact: true })).toHaveCount(0);
  await expect(page.locator('button[title="Open SSH terminal"]')).toHaveCount(0);
  await expect.poll(() => mock.requests.filter((request) => request === "GET /api/github/repos")).toEqual([]);
  await expect.poll(() => mock.requests.filter((request) => /^(POST|PUT|PATCH|DELETE) /.test(request))).toEqual([]);
});

test("operator sees Docker controls but not terminal or administrator-only sections", { tag: ["@critical", "@rbac"] }, async ({ page }) => {
  const mock = await mockApi(page, { role: "operator" });
  await gotoApp(page, "/hosts");
  await expect(page.getByRole("button", { name: "Host", exact: true })).toBeVisible();
  await expect(page.locator('button[title="Open SSH terminal"]')).toHaveCount(0);
  const openSidebar = page.getByRole("button", { name: "Open sidebar" });
  if (await openSidebar.isVisible()) await openSidebar.click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("button", { name: "Users" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Audit" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Registries" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Config Backup" })).toHaveCount(0);
  await expect.poll(() => mock.requests.filter((request) => request.includes("/api/config/"))).toEqual([]);
});

test("owner sees terminal and administrator-only sections", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/hosts");
  await expect(page.locator('button[title="Open SSH terminal"]')).toHaveCount(1);
  await gotoApp(page, "/admin");
  await expect(page.getByRole("button", { name: "Users" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Audit" })).toBeVisible();
});

test("active sessions are reachable from admin settings", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/admin");
  await page.getByRole("button", { name: "General" }).click();
  await expect(page.getByRole("heading", { name: "Active Sessions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Config Backup" })).toBeVisible();
  await expect(page.getByText("This device")).toBeVisible();
  await expect(page.getByRole("button", { name: "Log out everywhere" })).toBeVisible();
});

test("admin about shows V1 licensing details", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/admin");
  await page.getByRole("button", { name: "About" }).click();
  await expect(page.getByRole("heading", { name: "About ComposeBastion" })).toBeVisible();
  await expect(page.locator(".adminPane").getByText(`v${packageJson.version}`)).toBeVisible();
  await expect(page.getByText("Copyright (c) 2026 ComposeBastion Admin. All rights reserved.")).toBeVisible();
  await expect(page.getByRole("link", { name: "support@composebastion.com" })).toBeVisible();
});

test("configuration export and import remain encrypted, validated, and confirmed", { tag: ["@critical", "@admin"] }, async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/settings");
  await expect(page.getByRole("heading", { name: "Config Backup" })).toBeVisible();
  const passphrase = "qualification-passphrase";
  await page.getByLabel("Backup passphrase").fill(passphrase);

  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByRole("status")).toContainText("Config export ready");
  const backupText = page.getByRole("textbox", { name: "Encrypted config JSON", exact: true });
  await expect(backupText).toHaveValue(/"encrypted": true/);
  expect(mock.requestBodies["POST /api/config/export"]?.at(-1)).toEqual({ passphrase });

  await backupText.fill(JSON.stringify({
    format: "composebastion-config",
    version: 1,
    encrypted: true,
    payload: "ciphertext"
  }));
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Import configuration" });
  await dialog.getByRole("textbox").fill("IMPORT");
  await dialog.getByRole("button", { name: "Import configuration" }).click();
  await expect(page.getByRole("status")).toContainText("Imported 4 records");
  expect(mock.requestBodies["POST /api/config/import"]?.at(-1)).toEqual({
    passphrase,
    backup: {
      format: "composebastion-config",
      version: 1,
      encrypted: true,
      payload: "ciphertext"
    }
  });
});

test("session revocation confirms the exact secondary session", { tag: ["@critical", "@admin"] }, async ({ page }) => {
  const secondarySession = {
    id: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd",
    ipAddress: "192.0.2.44",
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    createdAt: fixtureNow,
    lastSeenAt: fixtureNow,
    expiresAt: new Date(fixtureNowMs + 86_400_000).toISOString(),
    current: false
  };
  const mock = await mockApi(page, {
    sessions: [{
      ...secondarySession,
      id: "abababab-abab-4bab-8bab-abababababab",
      ipAddress: "127.0.0.1",
      current: true
    }, secondarySession]
  });
  await gotoApp(page, "/settings");
  const secondaryRow = page.locator(".sessionRow", { hasText: "192.0.2.44" });
  await secondaryRow.getByRole("button", { name: "Revoke" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Revoke session" });
  await expect(dialog).toContainText("iOS device");
  await dialog.getByRole("button", { name: "Revoke" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/auth/sessions/${secondarySession.id}`);
});

test("alert channel creation sends only the credential field for its selected channel type", { tag: ["@critical", "@alerts"] }, async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/alerts");

  await page.getByLabel("Channel name").fill("Primary email");
  await page.getByLabel("Email recipient").fill("alerts@example.com");
  await page.getByRole("button", { name: "Save Channel" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/notification-channels"]?.length ?? 0).toBe(1);
  expect(mock.requestBodies["POST /api/notification-channels"]?.[0]).toEqual({
    name: "Primary email",
    type: "email",
    emailTo: "alerts@example.com",
    enabled: true
  });

  await expect(page.getByLabel("Channel name")).toHaveValue("");
  await page.getByLabel("Channel type").selectOption("webhook");
  await page.getByLabel("Channel name").fill("Primary webhook");
  await page.getByLabel("Webhook URL").fill("https://hooks.example.test/composebastion");
  await page.getByRole("button", { name: "Save Channel" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/notification-channels"]?.length ?? 0).toBe(2);
  expect(mock.requestBodies["POST /api/notification-channels"]?.[1]).toEqual({
    name: "Primary webhook",
    type: "webhook",
    webhookUrl: "https://hooks.example.test/composebastion",
    enabled: true
  });
});

test("alert channel validation blocks malformed input and busy state prevents duplicate submission", async ({ page }) => {
  let releaseCreate!: () => void;
  const channelCreateReady = new Promise<void>((resolve) => {
    releaseCreate = resolve;
  });
  const mock = await mockApi(page, { channelCreateReady });
  await gotoApp(page, "/alerts");

  await page.getByLabel("Channel name").fill("Invalid email");
  const email = page.getByLabel("Email recipient");
  await email.fill("not-an-email");
  await page.getByRole("button", { name: "Save Channel" }).click();
  expect(await email.evaluate((element: HTMLInputElement) => element.validity.valid)).toBe(false);
  expect(mock.requestBodies["POST /api/notification-channels"] ?? []).toHaveLength(0);

  await email.fill("alerts@example.com");
  const save = page.getByRole("button", { name: "Save Channel" });
  await save.click();
  await expect.poll(() => mock.requestBodies["POST /api/notification-channels"]?.length ?? 0).toBe(1);
  await expect(save).toBeDisabled();
  await save.click({ force: true });
  expect(mock.requestBodies["POST /api/notification-channels"]).toHaveLength(1);

  releaseCreate();
  await expect(page.getByLabel("Channel name")).toHaveValue("");
});

test("alert channel API errors are rendered without an unhandled rejection", async ({ page }) => {
  await mockApi(page, {
    failures: {
      "POST /api/notification-channels": { status: 503, error: "SMTP receiver is unavailable" }
    }
  });
  await gotoApp(page, "/alerts");
  await page.getByLabel("Channel name").fill("Unavailable email");
  await page.getByLabel("Email recipient").fill("alerts@example.com");
  await page.getByRole("button", { name: "Save Channel" }).click();
  await expect(page.getByRole("alert")).toContainText("SMTP receiver is unavailable");
});

test("registry and user mutation failures are visible without unhandled browser errors", { tag: ["@critical", "@admin"] }, async ({ page }) => {
  const mock = await mockApi(page, {
    registries: [registry],
    users: [user, managedUser],
    failures: {
      "POST /api/registries": { status: 422, error: "Registry credentials were rejected" },
      "POST /api/users": { status: 409, error: "A user with that email already exists" }
    }
  });

  await gotoApp(page, "/registries");
  await page.getByLabel("Registry name").fill("Broken registry");
  await page.getByLabel("Registry URL").fill("https://broken.example.test");
  await page.getByRole("button", { name: "Save Registry" }).click();
  await expect(page.getByRole("alert")).toContainText("Registry credentials were rejected");

  await page.getByRole("row", { name: /Private registry/ }).getByRole("button", { name: "Login" }).click();
  await expect.poll(() => mock.requests).toContain(`POST /api/hosts/${host.id}/registries/${registry.id}/login`);

  // Stay inside the SPA so WebKit does not surface the dashboard's in-flight
  // registry refreshes as cross-origin page errors while a full navigation
  // tears down the previous document.
  await page.getByRole("button", { name: "Users" }).click();
  await page.getByLabel(`Role for ${managedUser.email}`).selectOption("viewer");
  await expect.poll(() => mock.requestBodies[`PUT /api/users/${managedUser.id}`]?.at(-1)).toEqual({ role: "viewer" });

  await page.getByLabel("User email").fill("managed@example.com");
  await page.getByLabel("Temporary password").fill("temporary-password");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("A user with that email already exists");
});

test("audit and job panels expose filtering, detail, pagination, and contained action errors", async ({ page }) => {
  const auditEvents = Array.from({ length: 50 }, (_, index) => ({
    id: `${String(index + 1).padStart(8, "0")}-1111-4111-8111-111111111111`,
    userId: user.id,
    hostId: host.id,
    action: index === 0 ? "config.import" : "host.sync",
    targetKind: index === 0 ? "config" : "host",
    targetId: index === 0 ? null : host.id,
    details: index === 0 ? { passphrase: "[redacted]", imported: 4 } : { status: "completed" },
    createdAt: new Date(index * 1000).toISOString()
  }));
  await mockApi(page, {
    auditEvents,
    auditTotal: 75,
    failures: {
      "POST /api/jobs/33333333-3333-4333-8333-333333333333/retry": {
        status: 409,
        error: "This job is not eligible for retry"
      }
    }
  });

  await gotoApp(page, "/audit");
  await page.getByLabel("Filter audit events").fill("config.import");
  await expect(page.getByRole("cell", { name: "config.import" })).toBeVisible();
  await page.getByText("View redacted details").click();
  await expect(page.locator("code", { hasText: '"passphrase":"[redacted]"' })).toBeVisible();
  await page.getByRole("button", { name: "Older events" }).click();
  await expect(page.getByText("51-75 of 75")).toBeVisible();

  await gotoApp(page, "/jobs");
  await page.getByLabel("Filter jobs").fill("sync failed");
  await expect(page.getByText("1 matching")).toBeVisible();
  await page.getByText("Job details").click();
  await expect(page.getByText("Created by")).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("alert")).toContainText("This job is not eligible for retry");
});

test("recovery target secrets stay redacted and schedules remain confirmation-protected", { tag: ["@critical", "@backup-restore"] }, async ({ page }) => {
  const mock = await mockApi(page, {
    recoveryTargets: [s3RecoveryTarget, smbRecoveryTarget]
  });
  await gotoApp(page, "/recovery-targets");

  const s3Row = page.getByRole("row", { name: /Client object storage/ });
  await s3Row.getByTitle("Edit target").click();
  await expect(page.getByPlaceholder("Secret access key (leave blank to keep)")).toHaveValue("");
  await expect(page.getByText("Clear saved S3 credentials and disable target")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await s3Row.getByTitle("Test target").click();
  await expect.poll(() => mock.requests).toContain(`POST /api/recovery/targets/${s3RecoveryTarget.id}/test`);

  const smbRow = page.getByRole("row", { name: /Client SMB/ });
  await smbRow.getByTitle("Edit target").click();
  await expect(page.getByPlaceholder("Password (leave blank to keep)")).toHaveValue("");
  await expect(page.getByText("Clear saved password")).toBeVisible();

  await gotoApp(page, "/recovery-schedules");
  await page.getByRole("row", { name: /Nightly Web/ }).locator("button.danger").click();
  const dialog = page.getByRole("alertdialog", { name: "Delete schedule" });
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain("DELETE /api/recovery/schedules/cccccccc-cccc-4ccc-8ccc-cccccccccccc");
});
