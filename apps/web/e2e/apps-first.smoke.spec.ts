import { expect, test } from "@playwright/test";
import { app, containerResource, fileHost, gotoApp, host, mockApi } from "./fixtures/dashboard.js";

const secondContainer = { ...containerResource, id: "98765432-1111-4111-8111-123456789abc", externalId: "photos-id", hostId: fileHost.id, name: "photos", data: { ...containerResource.data, Names: "photos", Ports: "0.0.0.0:2283->2283/tcp" } };
const secondApp = { ...app, id: "container:98765432-1111-4111-8111-123456789abc", hostId: fileHost.id, hostName: fileHost.name, hostHostname: fileHost.hostname, name: "Photos", stackId: null, repositoryId: null, projectName: null, source: "image", containerIds: ["photos-id"], primaryContainerId: "photos-id" };

test("@critical apps-first Home exposes full URLs and account preferences", async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/");
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("heading", { name: "Your apps" })).toBeVisible();
  const card = page.locator(".appCatalogItem").first();
  await expect(card.getByRole("link", { name: "Open", exact: true })).toHaveAttribute("href", "http://prod-01.local:8080");
  await expect(card.locator("code")).toHaveText("http://prod-01.local:8080");
  await card.getByRole("button", { name: "Pin Web", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pinned", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "List", exact: true }).click();
  await gotoApp(page, "/home");
  await expect(page.locator(".appCatalog-list")).toBeVisible();
  await expect(page.getByRole("button", { name: "Unpin Web", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(mock.requests).toContain("PUT /api/me/ui-preferences");
});

test("@critical scope and URL search include apps and containers on both hosts", async ({ page }) => {
  await mockApi(page, { hosts: [host, fileHost], resources: [containerResource, secondContainer], apps: [app, secondApp] });
  await gotoApp(page, "/containers");
  await expect(page.locator(".desktopContainers, .mobileContainers").filter({ visible: true }).getByText("photos", { exact: true })).toBeVisible();
  const search = page.getByPlaceholder("Search apps, addresses, and hosts (⌘K)");
  await search.fill("files-02.local:2283");
  await page.getByRole("option", { name: /Photos/ }).click();
  await expect(page.getByRole("heading", { name: "Photos", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Connections", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Address for photos", exact: true })).toHaveValue("http://files-02.local:2283");
});

test("@critical connections save preferred URLs, preserve query strings and open logs directly", async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/home");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("Edit connection settings", { exact: true }).click();
  await page.getByRole("textbox", { name: "Preferred app URL" }).fill("https://web.example.test/path?view=1");
  // Saving queues a second inventory request after the summary refresh.
  // Wait for it to settle before navigating away, including on WebKit.
  const inventory = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/fleet/resources" && response.ok());
  await page.getByRole("button", { name: "Save connection", exact: true }).click();
  await expect(page.getByText("Connection settings saved.")).toBeVisible();
  await inventory;
  await expect(page.locator('button[aria-label="Reload inventory"]')).toBeEnabled();
  await gotoApp(page, "/home");
  await expect(page.locator(".appCatalogItem").getByRole("link", { name: "Open", exact: true })).toHaveAttribute("href", "https://web.example.test/path?view=1");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Logs", exact: true }).click();
  await expect(page.locator(".containerDetailDrawer").getByRole("tab", { name: "Logs", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(mock.requests).toContain(`PUT /api/apps/${app.id}/access`);
});

test("@critical viewer connection details preserve read-only permissions", async ({ page }) => {
  await mockApi(page, { role: "viewer" });
  await gotoApp(page, `/apps?app=${encodeURIComponent(app.id)}&section=connections`);
  await expect(page.getByRole("textbox", { name: "Address for web", exact: true })).toBeVisible();
  await expect(page.getByText("Edit connection settings", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run command", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Host terminal", exact: true })).toHaveCount(0);
});

test("@critical old overview URLs reach Home and technical metrics remain accessible", async ({ page }) => {
  await mockApi(page);
  const problems = page.waitForResponse((response) => response.url().includes("/api/fleet/problems") && response.ok());
  await gotoApp(page, "/overview?host=" + host.id);
  await expect(page).toHaveURL(/\/home\?host=/);
  await expect(page.getByRole("heading", { name: "Your apps" })).toBeVisible();
  await problems;
  await gotoApp(page, "/hosts?view=metrics");
  await expect(page.getByRole("heading", { name: "Fleet metrics", exact: true })).toBeVisible();
});

for (const width of [1280, 390, 320]) {
  for (const theme of ["light", "dark"]) {
    test(`@critical app layouts retain addresses at ${width}px in ${theme} mode`, async ({ page }, testInfo) => {
      await mockApi(page, { hosts: [host, fileHost], resources: [containerResource, secondContainer], apps: [app, secondApp] });
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript((theme) => localStorage.setItem("composebastion.theme", theme), theme);
      await gotoApp(page, "/home");
      await expect(page.locator(".appCatalogItem").first().getByRole("link", { name: "Open", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole("button", { name: "List", exact: true }).click();
      await expect(page.locator(".appCatalog-list")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole("button", { name: "Cards", exact: true }).click();
      if (theme === "dark" && testInfo.project.name === "chromium") await page.screenshot({ path: testInfo.outputPath(`composebastion-home-dark-${width}.png`) });
      await page.locator(".appCatalogItem").filter({ has: page.getByRole("button", { name: "Web", exact: true }) }).getByRole("button", { name: "Connect", exact: true }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByRole("textbox", { name: "Address for web", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await gotoApp(page, "/containers");
      await expect(page.locator(width <= 700 ? ".mobileContainer" : ".desktopContainers").getByText("http://files-02.local:2283", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

test("@critical Open launches the URL with one action and records use", async ({ page, context }) => {
  const mock = await mockApi(page);
  await context.route("http://prod-01.local:8080/**", (route) => route.fulfill({ contentType: "text/html", body: "Opened app" }));
  await gotoApp(page, "/home");
  const popupPromise = page.waitForEvent("popup");
  await page.locator(".appCatalogItem").getByRole("link", { name: "Open", exact: true }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL("http://prod-01.local:8080/");
  await expect.poll(() => mock.requestBodies[`PUT /api/me/app-preferences/${app.id}`]?.at(-1)).toEqual({ opened: true });
  await popup.close();
});

test("@critical copying URLs has success feedback and selectable text after clipboard failure", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { (window as any).copiedAddress = value; } } }));
  await mockApi(page);
  await gotoApp(page, "/home");
  await page.getByRole("button", { name: "Copy URL for Web" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).copiedAddress)).toBe("http://prod-01.local:8080");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("Denied"); } } }));
  await page.getByRole("button", { name: "Copy http://prod-01.local:8080", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Select the address");
  const address = page.getByRole("textbox", { name: "Address for web", exact: true });
  await address.focus();
  expect(await address.evaluate((input: HTMLInputElement) => input.selectionEnd! - input.selectionStart!)).toBe("http://prod-01.local:8080".length);
});

test("@critical keyboard search, connection tabs, and Back restore focus", async ({ page }) => {
  await mockApi(page);
  await gotoApp(page, "/home");
  const connect = page.getByRole("button", { name: "Connect", exact: true });
  await connect.focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Connections", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Containers", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Back to apps" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(connect).toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("searchbox", { name: "Search apps, addresses, and hosts" });
  await expect(search).toBeFocused(); await search.fill("Web");
  await expect(page.getByRole("option", { name: /Web/ }).first()).toBeVisible();
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Web", exact: true })).toBeVisible();
});

test("@critical connection save errors stay visible and custom scopes agree across lists and search", async ({ page }) => {
  await mockApi(page, { hosts: [host, fileHost], resources: [containerResource, secondContainer], apps: [app, secondApp], failures: { [`PUT /api/apps/${app.id}/access`]: { status: 503, error: "Connection settings could not be saved" } } });
  await gotoApp(page, "/apps");
  await expect(page.locator(".appCatalogItem")).toHaveCount(2);
  await page.getByLabel("Management scope").selectOption("custom");
  await page.getByText("Edit hosts", { exact: true }).click();
  await page.locator(".hostScopeList").getByRole("checkbox", { name: new RegExp(fileHost.name) }).check();
  await expect(page.locator(".appCatalogItem")).toHaveCount(1);
  await expect(page.locator(".appCatalogItem")).toContainText("Photos");
  await page.getByText("Edit hosts", { exact: true }).click();
  const customSearch = page.getByRole("searchbox", { name: "Search apps, addresses, and hosts" });
  await customSearch.fill("Photos");
  await expect(page.getByRole("option", { name: /Photos/ })).toBeVisible();
  await customSearch.fill("");
  await page.getByLabel("Management scope").selectOption("selected");
  await expect(page.locator(".appCatalogItem")).toHaveCount(1);
  const search = page.getByRole("searchbox", { name: "Search apps, addresses, and hosts" });
  await search.fill("Photos"); await expect(page.getByRole("option", { name: /Photos/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("Edit connection settings", { exact: true }).click();
  await page.getByRole("textbox", { name: "Preferred app URL" }).fill("https://web.test");
  await page.getByRole("button", { name: "Save connection", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Connection settings could not be saved");
});
