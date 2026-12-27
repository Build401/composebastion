import { expect, test, type Page } from "@playwright/test";
import { app, containerResource, deploymentAnalysis, deploymentSource, fileHost, gotoApp, host, imageResource, mockApi } from "./fixtures/dashboard.js";

const hosts = [host, fileHost];
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const scope = (page: Page) => page.getByLabel("Management scope");
const current = (page: Page) => page.getByRole("combobox", { name: "Host", exact: true });
function deferred() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  return { ready, release };
}

test("@critical volume actions follow the visible host and require a destination in a fleet", async ({ page }) => {
  const mock = await mockApi(page, { hosts });
  await gotoApp(page, "/volumes");
  await expect(page.getByLabel("Action host")).toHaveValue("");
  await expect(button(page, "Prune")).toHaveCount(0);
  await scope(page).selectOption("selected");
  await current(page).selectOption(fileHost.id);
  await scope(page).selectOption("custom");
  await expect(page.getByText(/No hosts in scope/)).toBeVisible();
  await expect(button(page, "Prune")).toHaveCount(0);
  await page.getByText("Edit hosts", { exact: true }).click();
  await page.locator(".hostScopeList").getByRole("checkbox", { name: /prod-01/ }).check();
  await page.getByText("Edit hosts", { exact: true }).click();
  await button(page, "Prune").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(host.name);
  await dialog.getByRole("textbox").fill(host.name);
  await dialog.getByRole("button", { name: "Prune", exact: true }).click();
  await expect.poll(() => mock.requestBodies[`POST /api/hosts/${host.id}/actions`]).toMatchObject([{ type: "volume.prune" }]);
  expect(mock.requests).not.toContain(`POST /api/hosts/${fileHost.id}/actions`);
});

for (const slow of ["hosts", "settings"]) {
  test(`@critical saved host survives delayed ${slow}, bookmarks and removed hosts without a write`, async ({ page }) => {
    const gate = deferred();
    const mock = await mockApi(page, { hosts, hostsReady: slow === "hosts" ? gate.ready : undefined });
    let saved = fileHost.id;
    await page.route("**/api/me/ui-preferences", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      if (slow === "settings") await gate.ready;
      await route.fulfill({ json: { preferences: { hostScope: "selected", selectedHostId: saved } } });
    });
    const first = page.waitForResponse(`**/api/${slow === "hosts" ? "me/ui-preferences" : "hosts"}`);
    await gotoApp(page, "/home");
    await first;
    await expect(page.getByText("Your apps will appear here")).toHaveCount(0);
    gate.release();
    await expect(current(page)).toHaveValue(fileHost.id);
    await page.reload();
    await expect(current(page)).toHaveValue(fileHost.id);
    await gotoApp(page, `/home?host=${host.id}`);
    await expect(current(page)).toHaveValue(host.id);
    await gotoApp(page, "/home");
    await expect(current(page)).toHaveValue(fileHost.id);
    saved = "01010101-0101-4101-8101-010101010101";
    await page.reload();
    await expect(current(page)).toHaveValue(host.id);
    await expect(button(page, "Reload inventory")).toBeEnabled();
    expect(mock.requests).not.toContain("PUT /api/me/ui-preferences");
  });
}

test("@critical scoped deployment keeps its destination through Library and dispatch", async ({ page }) => {
  const mock = await mockApi(page, { hosts, deploymentSources: [deploymentSource], deploymentAnalysis: { ...deploymentAnalysis, hostId: fileHost.id } });
  await gotoApp(page, "/apps");
  await scope(page).selectOption("selected");
  await current(page).selectOption(fileHost.id);
  await page.getByRole("link", { name: "Deploy an app", exact: true }).click();
  await expect(page.locator(".deployHost select")).toHaveValue(fileHost.id);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.locator(".deploymentSourceCard select")).toHaveValue(fileHost.id);
  await button(page, "Analyze / Deploy").click();
  await expect(page.locator(".deployReviewHeader")).toContainText(fileHost.name);
  expect(mock.requestBodies["POST /api/deploy/analyses"]).toMatchObject([{ hostId: fileHost.id }]);
  await button(page, "Deploy & save").click();
  await expect.poll(() => mock.requests).toContain(`POST /api/deploy/analyses/${deploymentAnalysis.id}/deploy`);
});

test("@critical direct Library links show blocked and failed analyses and allow retry", async ({ page }) => {
  await mockApi(page, { hosts, deploymentSources: [deploymentSource],
    deploymentAnalysis: { ...deploymentAnalysis, status: "blocked", blockers: [{ code: "port", message: "Port unavailable" }] } });
  await page.route("**/api/deploy/analyses", (route) => route.fulfill({ status: 503, json: { error: "Analysis offline" } }), { times: 1 });
  await gotoApp(page, "/deploy?view=library");
  const analyze = button(page, "Analyze / Deploy");
  await expect(analyze).toBeDisabled();
  const target = page.locator(".deploymentSourceCard select");
  await target.selectOption(host.id);
  await analyze.click();
  await expect(page.getByRole("alert").filter({ hasText: "Analysis offline" })).toBeVisible();
  await analyze.click();
  await expect(page.getByText("Port unavailable")).toBeVisible();
  await expect(button(page, "Deploy & save")).toBeDisabled();
  await target.selectOption(fileHost.id);
  await expect(button(page, "Deploy & save")).toHaveCount(0);
});

test("@critical image previews cannot cross hosts or survive a failed reload", async ({ page }) => {
  const gate = deferred();
  await mockApi(page, { hosts, resources: [imageResource] });
  await gotoApp(page, "/images");
  await scope(page).selectOption("selected");
  await button(page, "Clean unused").click();
  await expect(page.getByLabel("Select nginx:old")).toBeChecked();
  await page.route(`**/api/hosts/${host.id}/image-cleanup`, async (route) => {
    await gate.ready;
    await route.fallback();
  });
  await button(page, "Refresh").click();
  await expect(page.getByText(/Checking image usage/)).toBeVisible();
  await current(page).selectOption(fileHost.id);
  await expect(button(page, "Clean unused")).toBeVisible();
  await expect(button(page, "Delete selected")).toHaveCount(0);
  let request = 0;
  await page.route(`**/api/hosts/${fileHost.id}/image-cleanup`, (route) => ++request === 1
    ? route.fulfill({ json: { candidates: [{ imageId: "other", reference: "nginx:old", eligible: false, usedBy: [], reason: "in use" }] } })
    : route.fulfill({ status: 503, json: { error: "Preview offline" } }));
  await button(page, "Clean unused").click();
  await expect(page.getByLabel("Select nginx:old")).toBeDisabled();
  const late = page.waitForResponse(`**/api/hosts/${host.id}/image-cleanup`);
  gate.release();
  await late;
  await expect(page.getByLabel("Select nginx:old")).not.toBeChecked();
  await button(page, "Refresh").click();
  await expect(page.getByText("Preview offline")).toBeVisible();
  await expect(page.getByLabel("Select nginx:old")).toHaveCount(0);
  await expect(button(page, "Delete selected")).toBeDisabled();
});

for (const count of [1, 2]) {
  test(`@critical app migration with ${count} host(s) keeps the source and distinguishes recreation`, async ({ page }) => {
    const mock = await mockApi(page, { hosts: hosts.slice(0, count) });
    await gotoApp(page, `/apps?app=${app.id}&host=${host.id}&section=recovery`);
    await button(page, "Migrate App").click();
    const target = page.getByLabel("Migration destination");
    await expect(target).toHaveValue(count === 2 ? fileHost.id : "");
    await expect(target.locator(`option[value="${host.id}"]`)).toHaveCount(0);
    const plan = button(page, "Plan / check");
    if (count === 1) {
      await expect(plan).toBeDisabled();
      await page.getByLabel("Recreate on source host").check();
    }
    await plan.click();
    await expect.poll(() => mock.requestBodies["POST /api/recovery/migrations/plan"]).toMatchObject([
      { sourceHostId: host.id, targetHostId: count === 2 ? fileHost.id : host.id }
    ]);
  });
}

for (const mode of ["immediate", "queued", "batch"]) {
  test(`canceled ${mode} job releases its action and links to the operation`, async ({ page }) => {
    await mockApi(page, { deploymentSources: [deploymentSource] });
    const id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const job = { id, status: "canceled", type: "deploy.analyze", hostId: host.id, payload: {} };
    let polls = 0;
    await page.route(`**/api/jobs/${id}`, (route) => {
      polls++;
      return route.fulfill({ json: { job: { ...job, status: polls === 1 && mode === "queued" ? "queued" : "canceled" } } });
    });
    if (mode !== "queued") {
      await page.route("**/api/deploy/analyses", (route) => route.fulfill({ json: {
        analysis: deploymentAnalysis, ...(mode === "immediate" ? { job } : { jobs: [{ ...job, status: "queued" }, { ...job, id: "next" }] })
      } }));
    }
    await gotoApp(page, "/deploy?view=library");
    const analyze = button(page, "Analyze / Deploy");
    await analyze.click();
    await expect(page.getByRole("link", { name: "View canceled operation" })).toHaveAttribute("href", `/jobs?job=${id}`);
    await expect(analyze).toBeEnabled();
    await expect(button(page, "Deploy & save")).toHaveCount(0);
    expect(polls).toBe(mode === "immediate" ? 0 : mode === "queued" ? 2 : 1);
  });
}

test("inventory outages distinguish first load and stale data and retry in place", async ({ page }) => {
  await mockApi(page);
  let down = true;
  await page.route("**/api/apps", (route) => down
    ? route.fulfill({ status: 503, json: { error: "Inventory offline" } }) : route.fallback());
  await gotoApp(page, "/home");
  await expect(page.getByRole("alert")).toContainText("Inventory offline");
  await expect(page.getByText("Your apps will appear here")).toHaveCount(0);
  down = false;
  await button(page, "Retry apps").click();
  await expect(page.locator(".appCatalogItem")).toHaveCount(1);
  down = true;
  await button(page, "Reload inventory").click();
  await expect(page.getByRole("alert")).toContainText("Showing data from");
  await expect(page.locator(".appCatalogItem")).toHaveCount(1);
  await page.route("**/api/deployment-runs?*", (route) => route.fulfill({ status: 503, json: { error: "History offline" } }), { times: 1 });
  await gotoApp(page, "/deployments");
  await expect(button(page, "Retry history")).toBeVisible();
  await expect(page.getByText("No Safe Deploy runs yet")).toHaveCount(0);
  await button(page, "Retry history").click();
  await expect(page.getByText("No Safe Deploy runs yet")).toBeVisible();
});

test("recovery tab changes reuse readiness and page large inventories once", async ({ page }) => {
  const resources = Array.from({ length: 501 }, (_, i) => ({ ...imageResource, id: String(i) }));
  const mock = await mockApi(page, { resources });
  await gotoApp(page, "/recovery");
  await button(page, "Migrate App").click();
  await button(page, "Recovery Points").click();
  const count = (path: string) => mock.requests.filter((request) => request === "GET /api/" + path).length;
  await expect.poll(() => count("fleet/resources")).toBe(2);
  for (const path of ["apps", "hosts", "recovery/readiness"]) expect(count(path)).toBe(1);
  await button(page, "Reload inventory").click();
  await expect.poll(() => count("fleet/resources")).toBe(4);
  for (const path of ["apps", "hosts", "recovery/readiness"]) expect(count(path)).toBe(2);
});

test("image bookmarks distinguish identical tags and leave other inputs empty", async ({ page }) => {
  const second = { ...imageResource, hostId: fileHost.id, id: "34343434-3434-4434-8434-343434343434" };
  await mockApi(page, { hosts, resources: [imageResource, second, containerResource] });
  await gotoApp(page, `/images?host=${fileHost.id}&resource=${second.id}`);
  const rows = page.locator(".imagesTable tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(fileHost.name);
  await page.getByLabel("Action host").selectOption(fileHost.id);
  await button(page, "Pull image").click();
  await expect(page.getByPlaceholder("nginx:alpine")).toHaveValue("");
  await page.getByRole("link", { name: "All images" }).click();
  await expect(rows).toHaveCount(2);
  const menu = button(page, "Open sidebar");
  if (await menu.isVisible()) await menu.click();
  const containers = page.getByRole("link", { name: "Containers", exact: true });
  if (!await containers.isVisible()) await page.getByText("Infrastructure", { exact: true }).first().click();
  await containers.click();
  await expect(page.getByLabel("Filter containers")).toHaveValue("");
});

test("connection drafts survive refresh and let operators resolve a remote change", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, `/apps?app=${app.id}&section=connections`);
  await page.getByText("Edit connection settings").click();
  const url = page.getByLabel("Preferred app URL");
  await url.fill("https://draft.example.test");
  await page.getByLabel("Preferred endpoint").selectOption({ index: 1 });
  await page.getByLabel("Web protocol").selectOption("https");
  const reload = button(page, "Reload inventory");
  await reload.click();
  await expect(reload).toBeEnabled();
  await expect(url).toHaveValue("https://draft.example.test");
  await expect(page.getByLabel("Web protocol")).toHaveValue("https");
  await page.route("**/api/apps", (route) => route.fulfill({ json: { apps: [{ ...app, connection: {
    endpoints: [], primary: null, settings: { preferredUrl: "https://changed.example.test", protocol: null, endpointId: null }
  } }] } }));
  await reload.click();
  await expect(button(page, "Keep my edits")).toBeVisible();
  await expect(button(page, "Save connection")).toBeDisabled();
  await expect(url).toHaveValue("https://draft.example.test");
  await button(page, "Load server settings").click();
  await expect(url).toHaveValue("https://changed.example.test");
});

test("viewer updates show versions and every advanced navigation link is role appropriate", async ({ page }) => {
  await mockApi(page, { role: "viewer", apps: [{ ...app, update: { ...app.update, status: "update_available", currentVersion: "v1.0", availableVersion: "v1.1" } }] });
  await gotoApp(page, "/home");
  await page.locator(".homeMaintenance summary").click();
  await button(page, "View update").click();
  await expect(page.getByRole("tabpanel")).toContainText("v1.0");
  await expect(page.getByRole("tabpanel")).toContainText("v1.1");
  await expect(page.getByRole("tabpanel")).toContainText("Ask a host operator");
  await gotoApp(page, "/apps");
  await page.getByText("Deployment and advanced tools").click();
  await expect(page.locator(".appCatalogTools a")).toHaveText(["History"]);
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.locator(".workspaceSubnav a")).toHaveText(["History"]);
  await gotoApp(page, "/catalog");
  await expect(page.getByText(/Your viewer role/)).toBeVisible();
});

test("host onboarding waits for the inventory and offers one action", async ({ page }) => {
  const gate = deferred();
  await mockApi(page, { hosts: [], hostsReady: gate.ready });
  await gotoApp(page, "/hosts");
  await expect(page.getByLabel("Loading inventory")).toBeVisible();
  await expect(button(page, "Add host")).toHaveCount(0);
  gate.release();
  await expect(button(page, "Add host")).toHaveCount(1);
  await button(page, "Add host").click();
  await expect(page.getByPlaceholder("Hostname or IP")).toHaveCount(1);
});

test("recovery and administration fit narrow screens with keyboard-accessible row actions", async ({ page }) => {
  await mockApi(page);
  for (const route of ["/recovery", "/recovery-backups", "/jobs", "/audit", "/deploy"]) {
    await gotoApp(page, route);
    await expect(page.locator(".contentGrid").first()).toBeVisible();
    await expect(page.locator(".skeletonPanel")).toHaveCount(0);
    for (const width of [320, 390, 1400]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    if (route === "/jobs") {
      await page.setViewportSize({ width: 320, height: 844 });
      const table = page.getByRole("region", { name: /Scrollable table · Operation jobs/ });
      await table.focus();
      const last = table.locator("tbody tr").last().getByRole("button", { name: "Cancel", exact: true });
      for (let i = 0; i < 12 && !await last.evaluate((element) => element === document.activeElement); i++) await page.keyboard.press("Tab");
      await expect(last).toBeFocused();
      await expect(last).toBeInViewport();
    }
  }
});
