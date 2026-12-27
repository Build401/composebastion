import { expect, test } from "@playwright/test";
import {
  app, backup, composeStack, composeVersion, containerResource, deploymentAnalysis,
  deploymentSource, fileHost, gotoApp, host, imageResource, managedUser, migrationPlanRun,
  fixtureNow, fixtureNowMs, mockApi, networkResource, packageJson, recoveryPoint, recoveryReadiness, recoveryProfile,
  registry, s3RecoveryTarget, smbRecoveryTarget, user, volumeResource
} from "./fixtures/dashboard.js";

test("mobile navigation opens and supports keyboard-visible links", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await mockApi(page);
  await gotoApp(page, "/overview");
  await page.getByLabel("Open sidebar").click();
  await expect(page.getByLabel("Close sidebar")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Home", exact: true })).toBeVisible();
});

test("mobile drawer remains open while initial host selection settles", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  let releaseHosts!: () => void;
  const hostsReady = new Promise<void>((resolve) => {
    releaseHosts = resolve;
  });
  await page.addInitScript(() => {
    window.localStorage.removeItem("composebastion.selectedHostId");
  });
  await mockApi(page, { hostsReady });
  await gotoApp(page, "/overview");
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();

  await page.getByLabel("Open sidebar").click();
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar).toHaveClass(/\bopen\b/);

  releaseHosts();
  await expect(page.getByRole("heading", { name: "Your apps" })).toBeVisible();
  await page.waitForFunction(
    (hostId) => window.localStorage.getItem("composebastion.selectedHostId") === hostId,
    host.id
  );
  await expect(sidebar).toHaveClass(/\bopen\b/);
  await page.getByText("Infrastructure", { exact: true }).first().click();
  const containersLink = page.getByRole("link", { name: "Containers", exact: true });
  await expect(containersLink).toBeInViewport();
  await containersLink.click();
  await expect(page).toHaveURL(/\/containers$/);
  await expect(sidebar).not.toHaveClass(/\bopen\b/);
});

test("mobile admin settings remain reachable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await mockApi(page);
  await gotoApp(page, "/admin");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Operations" }).click();
  await expect(page.getByRole("heading", { name: "Readiness checks" })).toBeVisible();
  await page.getByRole("button", { name: "General" }).click();
  await expect(page.getByRole("heading", { name: "Active Sessions" })).toBeVisible();
});

test("host SSH terminal action opens a visible warning drawer", async ({ page }) => {
  let closeTerminalSocket = async () => undefined;
  const terminalMessages: Array<string | Buffer> = [];
  await page.routeWebSocket(/\/api\/hosts\/[^/]+\/terminal$/, (socket) => {
    closeTerminalSocket = () => socket.close({ code: 1000, reason: "test complete" });
    socket.onMessage((message) => terminalMessages.push(message));
    socket.send(JSON.stringify({ type: "ready" }));
  });
  await mockApi(page);
  await gotoApp(page, "/hosts");
  const terminalButton = page.locator('button[title="Open SSH terminal"]');
  await expect(terminalButton).toHaveCount(1);
  await terminalButton.click();
  const dialog = page.getByRole("dialog", { name: "Host SSH terminal for prod-01" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Privileged shell access")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Open shell" })).toBeVisible();
  const cancelButton = dialog.getByRole("button", { name: "Cancel" });
  await expect(cancelButton).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Close host terminal" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(cancelButton).toBeFocused();

  const box = await dialog.boundingBox();
  expect(box?.y ?? 9999).toBeLessThan(80);

  await dialog.getByRole("button", { name: "Open shell" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Connected to prod-01");
  const frame = dialog.locator(".hostTerminalFrame");
  const xterm = frame.locator(".terminal.xterm");
  await expect(frame).toBeVisible();
  await expect(xterm).toBeVisible();
  await page.waitForTimeout(100);

  const sizes = await frame.evaluate((node) => {
    const frameRect = node.getBoundingClientRect();
    const terminal = node.querySelector(".terminal.xterm");
    const terminalRect = terminal?.getBoundingClientRect();
    return {
      frameHeight: frameRect.height,
      terminalHeight: terminalRect?.height ?? 0
    };
  });
  expect(sizes.frameHeight).toBeGreaterThan(500);
  expect(sizes.terminalHeight).toBeGreaterThan(sizes.frameHeight * 0.85);
  const terminalInput = xterm.locator("textarea.xterm-helper-textarea");
  await terminalInput.focus();
  await expect(terminalInput).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(terminalInput).toBeFocused();
  await expect.poll(() => terminalMessages.some((message) => Buffer.isBuffer(message) && message.includes(0x1b))).toBe(true);
  await expect(dialog).toBeVisible();
  await closeTerminalSocket();
  await expect(dialog.getByRole("status")).toHaveText("Terminal disconnected from prod-01");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close host terminal" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(terminalButton).toBeFocused();
});

test("hosts add button opens the host form inline", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/hosts");
  await expect(page.getByRole("heading", { name: "Hosts", exact: true, level: 2 })).toBeVisible();
  await page.getByRole("button", { name: "Add host" }).click();
  await expect(page.getByRole("button", { name: "Close form" })).toBeVisible();
  await expect(page.getByPlaceholder("Hostname or IP")).toBeVisible();
  await expect(page.locator(".hostsAddPanel .hostForm")).toBeVisible();
});

test("dedicated SSH route manages SSH connections", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/ssh");
  await expect(page.getByRole("heading", { name: "SSH connections" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Connections", exact: true })).toBeVisible();
  await expect(page.getByText("docker@prod-01.local:22")).toBeVisible();
  await expect(page.getByText("Terminal ready")).toBeVisible();

  await page.getByRole("button", { name: "Add SSH connection" }).click();
  await expect(page.getByText("Add a Docker host reachable over SSH")).toBeVisible();
  await expect(page.getByText("SSH executor")).toBeVisible();
  await expect(page.getByText("Load Demo Workspace")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save SSH connection" })).toBeVisible();

  await page.locator(".sshAccessSurface").getByTitle("Open SSH terminal").click();
  await expect(page.getByRole("dialog", { name: "Host SSH terminal for prod-01" })).toBeVisible();
});

test("universal deploy analyzes Git, deploys, and saves the source to My Library", { tag: ["@critical", "@deployment"] }, async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/deploy");
  await page.getByLabel("Deployment source").fill("https://git.example.com/acme/example-app.git");
  await page.getByRole("button", { name: "Analyze" }).click();

  const review = page.locator(".universalDeploy", { hasText: "Review deployment" });
  await expect(review.getByText("Ready to deploy")).toBeVisible();
  await expect(review.getByRole("heading", { name: "Example App" })).toBeVisible();
  await expect(review).toContainText("registry.example.com/acme/example-app:1.2.1");
  await expect(review).toContainText("8080:8080");
  await expect.poll(() => mock.requests).toContain("POST /api/deploy/analyses");

  await review.getByRole("button", { name: "Deploy & save" }).click();
  await expect(page.getByText("Example App deployed and saved to My Library.")).toBeVisible();
  await expect(page.locator(".deploymentSourceCard", { hasText: "Example App" })).toBeVisible();
  await expect.poll(() => mock.requests).toContain(`POST /api/deploy/analyses/${deploymentAnalysis.id}/deploy`);
});

test("apps compatibility route renders the services experience", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, `/apps?app=${encodeURIComponent(app.id)}&section=advanced`);
  await expect(page.getByRole("heading", { name: "Services" })).toBeVisible();
  const versionRow = page.locator(".serviceVersionRow", { hasText: "Current" });
  await expect(versionRow).toBeVisible();
  await expect(versionRow).toContainText("Latest");
  await expect(page.getByText("Ready 97")).toBeVisible();
  await expect(page.getByRole("button", { name: "Scan updates" })).toBeVisible();
  await expect(page.getByText("No apps discovered yet")).toHaveCount(0);
});

test("services load GitHub versions and select a tracked ref", async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, `/apps?app=${encodeURIComponent(app.id)}&section=advanced`);
  const versionButton = page.locator('button[title="GitHub versions for Web"]');
  await expect(versionButton).toHaveCount(1);
  await versionButton.click();
  await expect(page.getByRole("heading", { name: "GitHub versions for Web" })).toBeVisible();
  await page.getByRole("button", { name: "Load from GitHub" }).click();
  await expect(page.locator(".sourceVersionToolbar")).toContainText(/2 update candidates from 3 GitHub refs/);

  const devOption = page.locator(".sourceVersionOption", { hasText: "dev" });
  await expect(devOption).toHaveCount(1);
  await devOption.click();
  await expect(page.getByLabel("Branch or tag")).toHaveValue("dev");
  await expect.poll(() => mock.requests).toContain(`PUT /api/apps/${app.id}/version`);
});

test("services rename the display name without changing the container", async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/services");
  await expect(page.getByText("Web").first()).toBeVisible();
  await page.getByTitle("Rename Web").click();
  await expect(page.getByRole("heading", { name: "Rename Web" })).toBeVisible();
  await page.getByLabel("Display name").fill("Example App");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect.poll(() => mock.requests).toContain(`PUT /api/apps/${app.id}/name`);
  await expect(page.getByText("Example App").first()).toBeVisible();
});

test("services expose service-level image tag updates", { tag: ["@critical", "@docker-lifecycle"] }, async ({ page }) => {
  await mockApi(page, {
    appOverride: {
      source: "image",
      repositoryId: null,
      repositoryUrl: null,
      branch: null,
      update: {
        status: "update_available",
        kind: "image",
        imageReference: "nginx:latest",
        currentDigest: "sha256:local",
        remoteDigest: "sha256:remote",
        checkedAt: fixtureNow,
        riskNote: "Mutable tag"
      }
    }
  });
  await gotoApp(page, "/services");
  const updateTrigger = page.getByTitle("Update service image tags");
  await updateTrigger.click();
  const dialog = page.getByRole("dialog", { name: "Update images for Web" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(dialog.getByText("Update Web images")).toBeVisible();
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Current latest channel");
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Latest stable v0.9.7");
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Remote digest remote");
  await expect(dialog.getByRole("button", { name: "Update 1 container" })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "latest current" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "beta" })).toBeVisible();
  await dialog.getByLabel("Filter tags for nginx").fill("v0.9");
  await expect(dialog.getByRole("button", { name: "v0.9.7" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "main" })).toHaveCount(0);

  const close = dialog.getByTitle("Close");
  const submit = dialog.getByRole("button", { name: "Update 1 container" });
  await close.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(submit).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(updateTrigger).toBeFocused();
});

test("service image update failures stay in the drawer without unhandled rejection", async ({ page }) => {
  const mock = await mockApi(page, {
    appOverride: {
      source: "image",
      repositoryId: null,
      repositoryUrl: null,
      branch: null,
      update: {
        status: "update_available",
        kind: "image",
        imageReference: "nginx:latest",
        currentDigest: "sha256:local",
        remoteDigest: "sha256:remote",
        checkedAt: fixtureNow
      }
    },
    failures: {
      [`POST /api/hosts/${host.id}/actions`]: { status: 503, error: "Docker host is unavailable" }
    }
  });
  await gotoApp(page, "/services");
  await page.getByTitle("Update service image tags").click();
  const dialog = page.getByRole("dialog", { name: "Update images for Web" });
  await dialog.getByRole("button", { name: "Update 1 container" }).click();
  await page.getByRole("alertdialog", { name: "Update Web" }).getByRole("button", { name: "Update service" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Docker host is unavailable");
  await expect(page.locator(".toast-error", { hasText: "Docker host is unavailable" })).toHaveCount(1);
  await expect(dialog).toBeVisible();
  await expect.poll(() => mock.requestBodies[`POST /api/hosts/${host.id}/actions`]?.at(-1)).toEqual({
    type: "container.update",
    payload: { containerId: containerResource.externalId, targetImage: "nginx:latest" }
  });
});

test("container create and detail action failures remain contained and visible", async ({ page }) => {
  await mockApi(page, {
    failures: {
      [`POST /api/hosts/${host.id}/actions`]: { status: 503, error: "Docker mutation service is unavailable" }
    }
  });
  await gotoApp(page, "/containers");

  if ((page.viewportSize()?.width ?? 1440) <= 700) await page.getByText("Filters and actions", { exact: true }).click();
  await page.getByRole("button", { name: /Run container/ }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Create Container" }).click();
  await page.getByPlaceholder("Image, e.g. nginx:alpine").fill("alpine:3.21");
  await page.locator("form.composeForm").filter({ has: page.getByPlaceholder("Image, e.g. nginx:alpine") }).getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Docker mutation service is unavailable" }).first()).toBeVisible();

  await page.getByTitle("Open logs, stats, inspect, and exec").filter({ visible: true }).click();
  const detail = page.locator(".containerDetailDrawer");
  await detail.getByRole("button", { name: "Start", exact: true }).click();
  await expect(detail.getByRole("alert").filter({ hasText: "Docker mutation service is unavailable" })).toBeVisible();
});

test("universal deployment analysis failures render inline without escaping the event boundary", async ({ page }) => {
  await mockApi(page, {
    failures: {
      "POST /api/deploy/analyses": { status: 502, error: "Deployment analyzer is unavailable" }
    }
  });
  await gotoApp(page, "/deploy");
  await page.getByLabel("Deployment source").fill("ghcr.io/example/qualification:latest");
  await page.getByRole("button", { name: "Analyze" }).click();

  await expect(page.getByRole("alert").filter({ hasText: "Deployment analyzer is unavailable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Deploy an app" })).toBeVisible();
});

test("compose version and proxy failures stay scoped to the advanced service drawer", async ({ page }) => {
  await mockApi(page, {
    composeStacks: [composeStack],
    failures: {
      [`GET /api/compose/${composeStack.id}/versions`]: { status: 503, error: "Version history is unavailable" },
      [`GET /api/compose/${composeStack.id}/proxy/snippets`]: { status: 503, error: "Proxy preview is unavailable" }
    }
  });
  await gotoApp(page, "/compose");
  await page.getByTitle("Advanced deployment settings").click();
  const drawer = page.getByLabel(`Advanced deployment settings for ${composeStack.name}`);

  await expect(drawer.getByRole("alert").filter({ hasText: "Version history is unavailable" })).toBeVisible();
  await drawer.getByRole("button", { name: "Preview snippets" }).click();
  await expect(drawer.getByRole("alert").filter({ hasText: "Proxy preview is unavailable" })).toBeVisible();
  await expect(drawer).toBeVisible();
});

test("services allow beta channel refresh when a newer prerelease exists", async ({ page }) => {
  const image = "ghcr.io/composebastion-tests/example-app:beta";
  await mockApi(page, {
    containerImage: image,
    imageTags: ["latest", "main", "beta", "dev", "1.7.0-beta.4", "1.7.0-beta.3", "1.6.7", "1.2.2"],
    appOverride: {
      source: "image",
      repositoryId: null,
      repositoryUrl: null,
      branch: null,
      imageReferences: [image],
      update: {
        status: "up_to_date",
        kind: "image",
        imageReference: image,
        currentDigest: "sha256:local",
        remoteDigest: "sha256:local",
        checkedAt: fixtureNow
      }
    }
  });
  await gotoApp(page, "/services");
  await page.getByTitle("Update service image tags").click();
  const dialog = page.getByRole("dialog", { name: "Update images for Web" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Current beta channel");
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Latest prerelease 1.7.0-beta.4");
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Refresh channel 1.7.0-beta.4");
  await expect(dialog.getByLabel("Target image for ghcr.io/composebastion-tests/example-app")).toHaveValue(image);
  await expect(dialog.getByRole("button", { name: "Update 1 container" })).toBeEnabled();
});

test("services order a stable image release ahead of its release candidates", async ({ page }) => {
  const image = "ghcr.io/composebastion-admin/example:1.1.0-rc.2";
  await mockApi(page, {
    containerImage: image,
    imageTags: ["1.1.0-rc.2", "1.1.0", "1.1.0-rc.10", "1.0.9"],
    appOverride: {
      source: "image",
      repositoryId: null,
      repositoryUrl: null,
      branch: null,
      imageReferences: [image],
      update: { status: "up_to_date", kind: "image", imageReference: image }
    }
  });
  await gotoApp(page, "/services");
  await page.getByTitle("Update service image tags").click();
  const dialog = page.getByRole("dialog", { name: "Update images for Web" });
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Latest stable 1.1.0");
  await expect(dialog.locator(".serviceImageVersionSummary")).toContainText("Latest prerelease 1.1.0-rc.10");
  const orderedTags = await dialog.locator(".imageTagOption").allTextContents();
  expect(orderedTags.slice(0, 3).map((value) => value.trim())).toEqual(["1.1.0", "1.1.0-rc.10", "1.1.0-rc.2current"]);
});

test("files route uses an in-panel host selector and resets paths", async ({ page }) => {
  await mockApi(page, { hosts: [host, fileHost] });
  await gotoApp(page, "/files");
  await expect(page.getByRole("heading", { name: "Host Files" }).first()).toBeVisible();
  await expect(page.getByLabel("Management scope")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^Host/ })).toHaveValue(host.id);
  await expect(page.locator("form.inlineForm input.monoText").first()).toHaveValue("/home/docker");
  await expect(page.getByText("DemoApp")).toBeVisible();

  await page.getByRole("combobox", { name: /^Host/ }).selectOption(fileHost.id);
  await expect(page.getByRole("combobox", { name: /^Host/ })).toHaveValue(fileHost.id);
  await expect(page.locator("form.inlineForm input.monoText").first()).toHaveValue("/home/deploy");
  await expect(page.getByText("OtherApp")).toBeVisible();
});

test("images cleanup preview explains blocked stopped-container images", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/images");
  await page.getByRole("button", { name: "Clean unused" }).click();
  await expect(page.getByText("held by stopped container demoapp-old")).toBeVisible();
  await expect(page.getByText("ghcr.io/composebastion-admin/demo-app:old")).toBeVisible();
  await expect(page.getByLabel("Select nginx:old")).toBeChecked();
  await expect(page.getByLabel("Select ghcr.io/composebastion-admin/demo-app:old")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete selected" })).toBeEnabled();
});

test("migrate compatibility route renders the unified migrate app panel", async ({ page }) => {
  await mockApi(page, { hosts: [host, fileHost] });
  await gotoApp(page, "/migrate");
  await expect(page.getByRole("heading", { name: "Recovery Center" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Migrate app", exact: true })).toBeVisible();
  await expect(page.getByText("Safe move")).toBeVisible();
  await expect(page.getByText("Warm move")).toBeVisible();
  await expect(page.getByText("Clone to host")).toBeVisible();
  await page.getByText("Advanced direct clone tools").click();
  await expect(page.getByText("Clone volume data")).toBeVisible();
  await expect(page.getByText("Clone container definition")).toBeVisible();
});

test("changing migration intent invalidates the displayed reviewed plan", async ({ page }) => {
  const mock = await mockApi(page, { hosts: [host, fileHost] });
  await gotoApp(page, "/migrate");
  await page.getByRole("button", { name: "Plan / check" }).click();
  const execute = page.getByRole("button", { name: "Execute migration" });
  await expect(execute).toBeEnabled();
  await page.getByLabel("Safe move").check();
  await expect(execute).toBeDisabled();
  await expect.poll(() => mock.requests.filter((request) => request === "POST /api/recovery/migrations/execute")).toEqual([]);
});

test("catalog imports external discovery as a review draft", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/catalog");
  await expect(page.getByRole("heading", { name: "Catalog", level: 2 })).toBeVisible();
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByText("ArchiveBox")).toBeVisible();
  await page.getByRole("button", { name: "Import draft" }).click();
  await expect(page.getByRole("heading", { name: "Custom template" })).toBeVisible();
  await expect(page.getByPlaceholder("Template ID, e.g. home-assistant")).toHaveValue("awesome-archivebox");
  await expect(page.getByPlaceholder("Display name")).toHaveValue("ArchiveBox");
  await expect(page.locator(".composeEditor").first()).toContainText("replace-with-official-image:latest");
});

test("catalog load and refresh failures remain contained and disclose unavailability", async ({ page }) => {
  const mock = await mockApi(page, {
    failures: {
      "GET /api/catalog/templates": { status: 503, error: "Catalog service is unavailable" }
    }
  });
  await gotoApp(page, "/catalog");

  await expect(page.getByRole("alert").filter({ hasText: "Catalog service is unavailable" })).toBeVisible();
  await expect(page.getByText("Catalog unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Refresh catalog" }).click();
  await expect.poll(() => mock.requests.filter((request) => request === "GET /api/catalog/templates").length).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole("alert").filter({ hasText: "Catalog service is unavailable" })).toBeVisible();
});

test("custom catalog template delete failures remain contained and visible", async ({ page }) => {
  const customTemplate = {
    id: "qualification-template",
    name: "Qualification template",
    description: "Disposable qualification fixture",
    category: "utility",
    docsUrl: "https://example.com/docs",
    suggestedPorts: ["18080:80"],
    suggestedVolumes: ["qualification_data:/data"],
    defaultEnv: {},
    composeYaml: "services:\n  app:\n    image: nginx:alpine",
    source: "custom"
  };
  await mockApi(page, {
    catalogTemplates: [customTemplate],
    failures: {
      "DELETE /api/catalog/templates/qualification-template": { status: 409, error: "Template is currently in use" }
    }
  });
  await gotoApp(page, "/catalog");

  const row = page.locator("tbody tr", { hasText: "Qualification template" });
  await row.getByTitle("Delete custom template").click();
  await page.getByRole("alertdialog", { name: "Delete catalog template" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Template is currently in use" })).toBeVisible();
  await expect(row).toBeVisible();
});
