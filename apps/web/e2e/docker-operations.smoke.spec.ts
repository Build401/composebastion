import { expect, test } from "@playwright/test";
import {
  app, backup, composeStack, composeVersion, containerResource, deploymentAnalysis,
  deploymentSource, fileHost, gotoApp, host, imageResource, managedUser, migrationPlanRun,
  fixtureNow, fixtureNowMs, mockApi, networkResource, packageJson, recoveryPoint, recoveryReadiness, recoveryProfile,
  registry, s3RecoveryTarget, smbRecoveryTarget, user, volumeResource
} from "./fixtures/dashboard.js";

test("network and volume controls submit explicit create, backup, remove, and prune contracts", async ({ page }) => {
  const mock = await mockApi(page, {
    resources: [containerResource, volumeResource, networkResource]
  });
  const actionKey = `POST /api/hosts/${host.id}/actions`;
  const actionBodies = () => (mock.requestBodies[actionKey] ?? []) as Array<{ type?: string; payload?: unknown }>;
  const actionBody = (type: string) => actionBodies().find((body) => body.type === type);

  await gotoApp(page, "/networks");
  await page.getByPlaceholder("Network name").fill("qualification-net");
  await page.locator("form.stack").filter({ has: page.getByPlaceholder("Network name") }).locator("select").selectOption("overlay");
  await page.getByPlaceholder("Subnet, optional").fill("10.44.0.0/24");
  await page.getByRole("button", { name: "Create" }).click();
  await expect.poll(() => actionBody("network.create")).toEqual({
    type: "network.create",
    payload: {
      name: "qualification-net",
      driver: "overlay",
      subnet: "10.44.0.0/24",
      labels: {}
    }
  });

  await page.getByTitle("Remove network").click();
  await page.getByRole("alertdialog", { name: "Remove network" }).getByRole("button", { name: "Remove network" }).click();
  await expect.poll(() => actionBody("network.remove")).toEqual({
    type: "network.remove",
    payload: { networkId: networkResource.externalId }
  });

  await page.getByRole("button", { name: "Prune Unused" }).click();
  await page.getByRole("alertdialog", { name: "Prune networks" }).getByRole("button", { name: "Prune" }).click();
  await expect.poll(() => actionBody("network.prune")).toEqual({ type: "network.prune", payload: {} });

  await gotoApp(page, "/volumes");
  await page.getByPlaceholder("Volume name").fill("qualification-volume");
  await page.getByRole("button", { name: "Create" }).click();
  await expect.poll(() => actionBody("volume.create")).toEqual({
    type: "volume.create",
    payload: { name: "qualification-volume", labels: {} }
  });

  await page.getByTitle("Back up volume").click();
  await expect.poll(() => mock.requestBodies["POST /api/backups"]?.at(-1)).toEqual({
    hostId: host.id,
    volumeName: volumeResource.name
  });

  await page.getByTitle("Remove volume").click();
  let dialog = page.getByRole("alertdialog", { name: "Permanently remove volume" });
  await dialog.getByRole("textbox").fill(volumeResource.name);
  await dialog.getByRole("button", { name: "Remove volume" }).click();
  await expect.poll(() => actionBody("volume.remove")).toEqual({
    type: "volume.remove",
    payload: { volumeName: volumeResource.name, force: false }
  });

  await page.getByRole("button", { name: "Prune", exact: true }).click();
  dialog = page.getByRole("alertdialog", { name: "Prune volumes" });
  await dialog.getByRole("textbox").fill(host.name);
  await dialog.getByRole("button", { name: "Prune" }).click();
  await expect.poll(() => actionBody("volume.prune")).toEqual({ type: "volume.prune", payload: {} });
});

test("image controls wire scan, pull, favorite, run, cleanup, prune, and confirmed removal", async ({ page }) => {
  const favoriteImage = {
    id: "30303030-3030-4030-8030-303030303030",
    image: "nginx:latest",
    name: "Nginx",
    notes: "Qualification fixture",
    createdAt: fixtureNow
  };
  const mock = await mockApi(page, {
    resources: [containerResource, imageResource, networkResource],
    favoriteImages: [favoriteImage]
  });
  const actionKey = `POST /api/hosts/${host.id}/actions`;
  const actionBodies = () => (mock.requestBodies[actionKey] ?? []) as Array<{ type?: string; payload?: unknown }>;
  const actionBody = (type: string) => actionBodies().find((body) => body.type === type);
  await gotoApp(page, "/images");

  const imageRow = page.locator(".imagesTable tbody tr", { hasText: "nginx" });
  await imageRow.getByTitle("Scan image").click();
  await expect.poll(() => mock.requestBodies["POST /api/image-scans"]?.at(-1)).toEqual({
    hostId: host.id,
    imageReference: "nginx:latest"
  });

  await imageRow.getByTitle("Pull latest").click();
  await expect.poll(() => actionBody("image.pull")).toEqual({
    type: "image.pull",
    payload: { image: "nginx:latest" }
  });

  await imageRow.getByTitle("Add to favorites").click();
  await expect.poll(() => mock.requestBodies["POST /api/favorite-images"]?.at(-1)).toEqual({ image: "nginx:latest" });

  await imageRow.getByTitle("Run image").click();
  const runDrawer = page.locator(".compactDrawer", { hasText: "Run image" });
  await expect(runDrawer.getByPlaceholder("Image, e.g. nginx:alpine")).toHaveValue("nginx:latest");
  await runDrawer.getByPlaceholder("Container name").fill("qualification-nginx");
  await runDrawer.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => actionBody("container.run")).toMatchObject({
    type: "container.run",
    payload: {
      image: "nginx:latest",
      name: "qualification-nginx",
      restartPolicy: "unless-stopped",
      ports: [],
      env: [],
      volumes: []
    }
  });

  await page.getByRole("button", { name: "Clean unused" }).click();
  await expect(page.getByLabel("Select nginx:old")).toBeChecked();
  await page.getByRole("button", { name: "Delete selected" }).click();
  await page.getByRole("alertdialog", { name: "Clean unused images" }).getByRole("button", { name: "Delete selected" }).click();
  await expect.poll(() => actionBody("image.cleanup")).toEqual({
    type: "image.cleanup",
    payload: {
      targets: [{ imageId: "sha256:unused", reference: "nginx:old" }]
    }
  });

  await page.getByRole("button", { name: "Prune dangling" }).click();
  await page.getByRole("alertdialog", { name: "Prune dangling layers" }).getByRole("button", { name: "Prune" }).click();
  await expect.poll(() => actionBody("image.prune")).toEqual({
    type: "image.prune",
    payload: { all: false }
  });

  await imageRow.getByTitle("Remove image").click();
  const removeDialog = page.getByRole("alertdialog", { name: "Remove image" });
  await expect(removeDialog).toContainText("nginx:latest");
  await removeDialog.getByRole("button", { name: "Remove image" }).click();
  await expect.poll(() => actionBody("image.remove")).toEqual({
    type: "image.remove",
    payload: { imageId: imageResource.externalId, force: false }
  });

  await page.getByRole("button", { name: "Saved images" }).click();
  await page.getByTitle("Remove favorite").click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/favorite-images/${favoriteImage.id}`);
});

test("image favorite add and delete failures remain contained and visible", async ({ page }) => {
  const favoriteImage = {
    id: "30303030-3030-4030-8030-303030303030",
    image: "nginx:latest",
    name: "Nginx",
    notes: "",
    createdAt: fixtureNow
  };
  await mockApi(page, {
    resources: [imageResource],
    favoriteImages: [favoriteImage],
    failures: {
      "POST /api/favorite-images": { status: 503, error: "Favorite storage is unavailable" },
      [`DELETE /api/favorite-images/${favoriteImage.id}`]: { status: 409, error: "Favorite is in use" }
    }
  });
  await gotoApp(page, "/images");

  const imageRow = page.locator(".imagesTable tbody tr", { hasText: "nginx" });
  await imageRow.getByTitle("Add to favorites").click();
  await expect(page.locator(".toast-error", { hasText: "Favorite storage is unavailable" })).toBeVisible();

  await page.getByRole("button", { name: "Saved images" }).click();
  await page.getByTitle("Remove favorite").click();
  await expect(page.locator(".toast-error", { hasText: "Favorite is in use" })).toBeVisible();
});

test("container run and every bulk lifecycle control submit job-backed action bodies", async ({ page }) => {
  const mock = await mockApi(page, {
    resources: [containerResource, imageResource, networkResource]
  });
  const actionKey = `POST /api/hosts/${host.id}/actions`;
  const actionBodies = () => (mock.requestBodies[actionKey] ?? []) as Array<{ type?: string; payload?: unknown }>;

  await gotoApp(page, "/containers");
  if ((page.viewportSize()?.width ?? 1440) <= 700) await page.getByText("Filters and actions", { exact: true }).click();
  await page.getByRole("button", { name: /Run container/ }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Create Container" }).click();
  await page.getByPlaceholder("Image, e.g. nginx:alpine").fill("alpine:3.21");
  await page.getByPlaceholder("Container name").fill("qualification-alpine");
  await page.getByPlaceholder("Ports, one per line: 8080:80/tcp").fill("18080:80/tcp");
  await page.getByPlaceholder("Environment, one per line: KEY=value").fill("MODE=test");
  await page.locator("form.composeForm").filter({ has: page.getByPlaceholder("Container name") }).getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => actionBodies().find((body) => body.type === "container.run")).toMatchObject({
    type: "container.run",
    payload: {
      image: "alpine:3.21",
      name: "qualification-alpine",
      ports: [{ hostPort: 18080, containerPort: 80, protocol: "tcp" }],
      env: [{ key: "MODE", value: "test" }]
    }
  });

  for (const item of [
    { title: "Start selected", dialog: "Start selected containers", confirm: "Start", type: "container.start" },
    { title: "Stop selected", dialog: "Stop selected containers", confirm: "Stop", type: "container.stop" },
    { title: "Restart selected", dialog: "Restart selected containers", confirm: "Restart", type: "container.restart" }
  ]) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Containers" })).toBeVisible();
    const prior = actionBodies().filter((body) => body.type === item.type).length;
    await page.getByRole("checkbox", { name: (page.viewportSize()?.width ?? 1440) <= 700 ? "Select web" : "Select row", exact: true }).click();
    await page.getByTitle(item.title, { exact: true }).click();
    await page.getByRole("alertdialog", { name: item.dialog }).getByRole("button", { name: item.confirm }).click();
    await expect.poll(() => actionBodies().filter((body) => body.type === item.type).length).toBe(prior + 1);
    expect(actionBodies().filter((body) => body.type === item.type).at(-1)).toEqual({
      type: item.type,
      payload: { containerId: containerResource.externalId }
    });
  }

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Containers" })).toBeVisible();
  await page.getByRole("checkbox", { name: (page.viewportSize()?.width ?? 1440) <= 700 ? "Select web" : "Select row", exact: true }).click();
  await page.getByTitle("Delete selected").click();
  await page.getByRole("alertdialog", { name: "Delete multiple containers" }).getByRole("button", { name: "Delete All" }).click();
  await expect.poll(() => actionBodies().find((body) => body.type === "container.remove")).toEqual({
    type: "container.remove",
    payload: { containerId: containerResource.externalId, force: true, removeVolumes: false }
  });
});

test("Compose service settings wire update, deploy, stop, rollback, remove, and forget contracts", async ({ page }) => {
  const secondVersion = {
    ...composeVersion,
    id: "31313131-3131-4131-8131-313131313131",
    versionNumber: 2,
    composeYaml: composeStack.composeYaml,
    note: "Current"
  };
  const mock = await mockApi(page, {
    resources: [containerResource],
    composeStacks: [{ ...composeStack, currentVersionNumber: 2 }],
    composeVersions: [secondVersion, composeVersion]
  });
  await gotoApp(page, "/services");
  await page.getByTitle("Advanced deployment settings").click();
  let drawer = page.getByLabel(`Advanced deployment settings for ${composeStack.name}`);

  await drawer.getByLabel("Display name").fill(composeStack.name);
  await drawer.getByLabel("Environment").fill("QUALIFIED=true");
  await drawer.getByRole("button", { name: "Save deployment settings" }).click();
  await expect.poll(() => mock.requestBodies[`PUT /api/compose/${composeStack.id}`]?.at(-1)).toEqual({
    name: composeStack.name,
    projectName: composeStack.projectName,
    composeYaml: composeStack.composeYaml,
    env: "QUALIFIED=true"
  });

  await drawer.getByRole("button", { name: "Redeploy" }).click();
  await expect.poll(() => mock.requestBodies[`POST /api/compose/${composeStack.id}/deploy`]?.at(-1)).toEqual({});
  await drawer.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => mock.requestBodies[`POST /api/compose/${composeStack.id}/stop`]?.at(-1)).toEqual({});

  const versions = drawer.locator(".subPanel", { hasText: `Versions for ${composeStack.name}` });
  await versions.locator("tbody tr", { hasText: "v1" }).locator("button.danger").click();
  await page.getByRole("alertdialog", { name: "Rollback stack" }).getByRole("button", { name: "Rollback" }).click();
  await expect.poll(() => mock.requestBodies[`POST /api/compose/${composeStack.id}/rollback`]?.at(-1)).toEqual({
    versionId: composeVersion.id
  });

  await drawer.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Remove service from Docker" }).getByRole("button", { name: "Compose down" }).click();
  await expect.poll(() => mock.requestBodies[`POST /api/compose/${composeStack.id}/remove`]?.at(-1)).toEqual({
    removeVolumes: false
  });

  await expect(drawer).toHaveCount(0);
  await page.getByTitle("Advanced deployment settings").click();
  drawer = page.getByLabel(`Advanced deployment settings for ${composeStack.name}`);
  await drawer.getByRole("button", { name: "Forget only" }).click();
  await page.getByRole("alertdialog", { name: "Forget service record" }).getByRole("button", { name: "Forget only" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/compose/${composeStack.id}`);
});

test("host controls wire check, sync, secret-preserving edit, and confirmed delete", async ({ page }) => {
  const mock = await mockApi(page);
  const actionKey = `POST /api/hosts/${host.id}/actions`;
  await gotoApp(page, "/hosts");
  const hostRow = page.getByRole("row", { name: /prod-01/ });

  await hostRow.getByTitle("Check host").click();
  await hostRow.getByTitle("Refresh inventory").click();
  await expect.poll(() => mock.requestBodies[actionKey]).toEqual(expect.arrayContaining([
    { type: "host.check", payload: {} },
    { type: "host.sync", payload: {} }
  ]));

  await hostRow.getByTitle("Host settings").click();
  await page.getByText(`Selected host settings: ${host.name}`, { exact: true }).click();
  const settings = page.locator(".panel", { has: page.getByRole("heading", { name: "Host Settings" }) });
  const form = settings.locator("form.composeForm");
  await form.locator("input").nth(0).fill("prod-qualified");
  await form.getByPlaceholder("Tags, comma separated").fill("production, client-a");
  await form.getByRole("button", { name: "Save Host" }).click();
  await expect.poll(() => mock.requestBodies[`PUT /api/hosts/${host.id}`]?.at(-1)).toEqual({
    name: "prod-qualified",
    hostname: host.hostname,
    browserAddress: null,
    port: host.port,
    username: host.username,
    connectionMode: "ssh",
    sshAuthType: "key",
    dockerSocketPath: host.dockerSocketPath,
    tags: ["production", "client-a"]
  });

  await form.getByRole("button", { name: "Delete Host" }).click();
  await page.getByRole("alertdialog", { name: "Delete host" }).getByRole("button", { name: "Delete host" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/hosts/${host.id}`);
});

test("registry and user positive CRUD preserve exact credentials, roles, and self invariants", async ({ page }) => {
  const mock = await mockApi(page, {
    registries: [registry],
    users: [user, managedUser]
  });
  await gotoApp(page, "/registries");
  await expect(page.getByRole("row", { name: /Private registry/ })).toBeVisible();

  await page.getByLabel("Registry name").fill("Qualification registry");
  await page.getByLabel("Registry URL").fill("http://registry.internal:5000");
  await page.getByLabel("Registry username").fill("qualification-bot");
  await page.getByLabel("Registry password or token").fill("registry-secret");
  await page.getByRole("checkbox", { name: "Insecure registry" }).check();
  const registryForm = page.locator("form.composeForm").filter({ has: page.getByLabel("Registry name") });
  expect(await registryForm.locator(":invalid").evaluateAll((elements) => elements.map((element) => ({
    label: element.getAttribute("aria-label"),
    message: (element as HTMLInputElement).validationMessage
  })))).toEqual([]);
  const saveRegistryButton = registryForm.getByRole("button", { name: "Save Registry" });
  await expect(saveRegistryButton).toBeEnabled();
  await saveRegistryButton.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => mock.requestBodies["POST /api/registries"]?.at(-1)).toEqual({
    name: "Qualification registry",
    url: "http://registry.internal:5000",
    username: "qualification-bot",
    password: "registry-secret",
    insecure: true
  });

  const registryRow = page.getByRole("row", { name: /Private registry/ });
  await registryRow.getByRole("button", { name: "Login" }).click();
  await expect.poll(() => mock.requestBodies[`POST /api/hosts/${host.id}/registries/${registry.id}/login`]?.at(-1)).toEqual({});
  await registryRow.getByTitle(`Delete ${registry.name}`).click();
  await page.getByRole("alertdialog", { name: "Delete registry" }).getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/registries/${registry.id}`);

  await gotoApp(page, "/users");
  await page.getByLabel("User name").fill("Qualification Viewer");
  await page.getByLabel("Username").fill("qualification-viewer");
  await page.getByLabel("User email").fill("viewer@example.com");
  await page.getByLabel("Temporary password").fill("temporary-password");
  await page.getByLabel("New user role").selectOption("viewer");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => mock.requestBodies["POST /api/users"]?.at(-1)).toEqual({
    name: "Qualification Viewer",
    username: "qualification-viewer",
    email: "viewer@example.com",
    password: "temporary-password",
    role: "viewer"
  });

  const selfRow = page.getByRole("row", { name: /Admin User/ });
  await expect(selfRow.getByLabel(`Role for ${user.email}`)).toBeDisabled();
  await expect(selfRow.getByRole("button", { name: "Disable" })).toBeDisabled();
  await expect(selfRow.getByLabel(`Delete ${user.email}`)).toBeDisabled();

  const managedRow = page.getByRole("row", { name: /Managed Operator/ });
  await managedRow.getByLabel(`Role for ${managedUser.email}`).selectOption("admin");
  await expect.poll(() => mock.requestBodies[`PUT /api/users/${managedUser.id}`]?.at(-1)).toEqual({ role: "admin" });
  await managedRow.getByRole("button", { name: "Disable" }).click();
  await page.getByRole("alertdialog", { name: "Disable user" }).getByRole("button", { name: "Disable" }).click();
  await expect.poll(() => mock.requestBodies[`PUT /api/users/${managedUser.id}`]?.at(-1)).toEqual({ isActive: false });
  await managedRow.getByLabel(`Delete ${managedUser.email}`).click();
  await page.getByRole("alertdialog", { name: "Delete user" }).getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/users/${managedUser.id}`);
});

test("alert rule, channel, and silence CRUD submit metric and maintenance-window contracts", async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/alerts");

  const ruleForm = page.locator("form.stack").filter({ hasText: "Alert Rule" });
  await ruleForm.getByPlaceholder("Rule name").fill("Sustained memory");
  await ruleForm.locator("select").nth(0).selectOption("host.memory");
  await ruleForm.getByPlaceholder("Threshold").fill("90");
  await ruleForm.getByPlaceholder("Duration").fill("10");
  await ruleForm.locator("select").last().selectOption("77777777-7777-4777-8777-777777777777");
  await ruleForm.getByRole("button", { name: "Save Rule" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/alerts/rules"]?.at(-1)).toEqual({
    name: "Sustained memory",
    condition: "host.memory",
    hostId: host.id,
    channelId: "77777777-7777-4777-8777-777777777777",
    enabled: true,
    params: {
      comparator: "gte",
      threshold: 90,
      durationSeconds: 600
    }
  });

  const silenceForm = page.locator("form.inlineForm").filter({ hasText: "Maintenance window" });
  const expectedEndsAt = await page.evaluate(() => new Date("2099-01-01T00:00").toISOString());
  await silenceForm.getByPlaceholder("Name").fill("Qualification maintenance");
  await silenceForm.locator('input[type="datetime-local"]').fill("2099-01-01T00:00");
  await silenceForm.getByPlaceholder("Reason, optional").fill("production qualification");
  await silenceForm.getByRole("button", { name: "Silence" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/alerts/silences"]?.at(-1)).toEqual({
    name: "Qualification maintenance",
    endsAt: expectedEndsAt,
    reason: "production qualification",
    hostId: host.id
  });

  const ruleRow = page.getByRole("row", { name: /CPU sustained/ });
  await ruleRow.locator("button.danger").click();
  await page.getByRole("alertdialog", { name: "Delete alert rule" }).getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain("DELETE /api/alerts/rules/88888888-8888-4888-8888-888888888888");

  const channelRow = page.getByRole("row", { name: /Ops email/ });
  await channelRow.locator("button.danger").click();
  await page.getByRole("alertdialog", { name: "Delete alert channel" }).getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain("DELETE /api/alerts/channels/77777777-7777-4777-8777-777777777777");

  const silenceRow = page.getByRole("row", { name: /Maintenance/ });
  await silenceRow.locator("button.danger").click();
  await page.getByRole("alertdialog", { name: "Delete alert silence" }).getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain("DELETE /api/alerts/silences/99999999-9999-4999-8999-999999999999");
});

test("recovery target and schedule CRUD preserve secrets and submit retention contracts", async ({ page }) => {
  const mock = await mockApi(page, {
    recoveryTargets: [s3RecoveryTarget, smbRecoveryTarget]
  });
  await gotoApp(page, "/recovery-targets");
  const storageForm = page.locator("form.inlineForm").filter({ hasText: "Add storage" });
  await storageForm.getByPlaceholder("Name").fill("Manager local");
  await storageForm.getByRole("button", { name: "Add storage" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/recovery/targets"]?.at(-1)).toEqual({
    name: "Manager local",
    type: "local",
    enabled: true
  });

  const s3Row = page.getByRole("row", { name: /Client object storage/ });
  await s3Row.getByTitle("Edit target").click();
  await page.getByPlaceholder("Prefix").fill("client-b");
  await page.getByRole("button", { name: "Save storage" }).click();
  await expect.poll(() => mock.requestBodies[`PATCH /api/recovery/targets/${s3RecoveryTarget.id}`]?.at(-1)).toEqual({
    name: s3RecoveryTarget.name,
    type: "s3",
    enabled: true,
    localCachePolicy: "keep",
    endpoint: s3RecoveryTarget.endpoint,
    bucket: s3RecoveryTarget.bucket,
    region: s3RecoveryTarget.region,
    prefix: "client-b",
    forcePathStyle: true,
    accessKeyId: s3RecoveryTarget.accessKeyId
  });

  await s3Row.getByTitle("Delete target").click();
  const targetDialog = page.getByRole("alertdialog", { name: "Delete backup target" });
  await expect(targetDialog).toContainText(s3RecoveryTarget.name);
  await targetDialog.getByRole("button", { name: "Delete target" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/recovery/targets/${s3RecoveryTarget.id}`);

  await gotoApp(page, "/recovery-schedules");
  await expect(page.getByTitle("Refresh recovery data")).toBeEnabled();
  const scheduleForm = page.locator("form.inlineForm").filter({ hasText: "Create schedule" });
  await expect(scheduleForm.locator("select").nth(0)).toHaveValue(host.id);
  await expect(scheduleForm.locator("select").nth(1)).toHaveValue(app.id);
  await scheduleForm.getByPlaceholder("Schedule name").fill("Six-hour qualification");
  await scheduleForm.locator("select").nth(2).selectOption(s3RecoveryTarget.id);
  await scheduleForm.locator("select").nth(3).selectOption("6");
  await scheduleForm.getByTitle("Retention count").fill("14");
  await scheduleForm.getByRole("radio", { name: "Stop-first" }).check();
  const enabledCheckbox = scheduleForm.getByRole("checkbox", { name: "Enabled" });
  await enabledCheckbox.focus();
  await page.keyboard.press("Space");
  await expect(enabledCheckbox).not.toBeChecked();
  expect(await scheduleForm.evaluate((form: HTMLFormElement) => ({
    valid: form.checkValidity(),
    invalid: Array.from(form.elements)
      .filter((element): element is HTMLInputElement | HTMLSelectElement => element instanceof HTMLInputElement || element instanceof HTMLSelectElement)
      .filter((element) => !element.validity.valid)
      .map((element) => ({ value: element.value, validationMessage: element.validationMessage }))
  }))).toEqual({ valid: true, invalid: [] });
  await scheduleForm.getByRole("button", { name: "Add schedule" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => mock.requestBodies["POST /api/recovery/schedules"]?.at(-1)).toEqual({
    hostId: host.id,
    name: "Six-hour qualification",
    appIdentity: {
      kind: "stack",
      stackId: app.stackId,
      projectName: app.projectName,
      label: app.name
    },
    backupTargetId: s3RecoveryTarget.id,
    intervalMs: 6 * 60 * 60 * 1000,
    retentionCount: 14,
    captureMode: "stop_first",
    enabled: false
  });

  await page.getByRole("row", { name: /Nightly Web/ }).locator("button.danger").click();
  await page.getByRole("alertdialog", { name: "Delete schedule" }).getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain("DELETE /api/recovery/schedules/cccccccc-cccc-4ccc-8ccc-cccccccccccc");
});

test("recovery profile, capture, verify, and clone restore controls submit durable contracts", async ({ page }) => {
  const mock = await mockApi(page);
  await gotoApp(page, "/recovery");
  await page.getByRole("button", { name: "Create recovery point", exact: true }).click();
  await page.getByRole("button", { name: "Analyze" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/recovery/analyze"]?.at(-1)).toMatchObject({
    hostId: host.id
  });

  await page.getByRole("button", { name: "Save profile" }).click();
  await expect.poll(() => mock.requestBodies["PUT /api/recovery/profiles"]?.at(-1)).toEqual({
    hostId: host.id,
    appIdentity: {
      kind: "stack",
      stackId: app.stackId,
      projectName: app.projectName,
      label: app.name
    },
    name: `${app.name} recovery`,
    includePaths: [],
    excludePatterns: [],
    captureMode: "hot",
    restorePaths: {},
    preCaptureCommand: null,
    postCaptureCommand: null
  });

  await page.getByRole("button", { name: "Delete profile" }).click();
  await page.getByRole("alertdialog", { name: "Delete recovery profile" }).getByRole("button", { name: "Delete profile" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/recovery/profiles/${recoveryProfile.id}`);

  await page.getByRole("button", { name: "Capture" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/recovery/points"]?.at(-1)).toEqual({
    hostId: host.id,
    appIdentity: {
      kind: "stack",
      stackId: app.stackId,
      projectName: app.projectName,
      label: app.name
    },
    extraIncludePaths: [],
    captureMode: "hot",
    stopFirst: false,
    triggerKind: "manual"
  });

  await page.getByTitle("Verify artifacts").click();
  await expect.poll(() => mock.requestBodies[`POST /api/recovery/points/${recoveryPoint.id}/verify`]?.at(-1)).toEqual({});
  await page.getByTitle("Restore clone").click();
  await page.getByRole("alertdialog", { name: "Restore clone" }).getByRole("button", { name: "Restore clone" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/recovery/restore"]?.at(-1)).toEqual({
    recoveryPointId: recoveryPoint.id,
    targetHostId: host.id,
    options: { mode: "clone", remapPorts: true }
  });
});

test("volume backup, restore, verify, drill, delete, and direct clone controls submit exact bodies", async ({ page }) => {
  const mock = await mockApi(page, {
    hosts: [host, fileHost],
    resources: [containerResource, volumeResource],
    backups: [backup]
  });
  await gotoApp(page, "/recovery-backups");
  const createBackupForm = page.locator("form.recoveryTaskCard").filter({ hasText: "Create backup" });
  await createBackupForm.getByPlaceholder("Volume name").fill("web-data");
  await createBackupForm.getByRole("button", { name: "Create" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/backups"]?.at(-1)).toEqual({
    hostId: host.id,
    volumeName: "web-data",
    encryption: "none"
  });

  const backupRow = page.getByRole("row", { name: /web-data/ }).filter({ has: page.getByTitle("Restore", { exact: true }) });
  await backupRow.getByPlaceholder("Target volume").fill("web-data-restored");
  await backupRow.getByTitle("Restore", { exact: true }).click();
  await page.getByRole("alertdialog", { name: "Restore backup" }).getByRole("button", { name: "Restore" }).click();
  await expect.poll(() => mock.requestBodies[`POST /api/backups/${backup.id}/restore`]?.at(-1)).toEqual({
    targetHostId: host.id,
    targetVolumeName: "web-data-restored",
    overwrite: false
  });

  await backupRow.getByTitle("Verify checksum and remote copy").click();
  await expect.poll(() => mock.requestBodies[`POST /api/backups/${backup.id}/verify`]?.at(-1)).toEqual({ testArchive: false });
  await backupRow.getByTitle("Deep verify archive").click();
  await expect.poll(() => mock.requestBodies[`POST /api/backups/${backup.id}/verify`]?.at(-1)).toEqual({ testArchive: true });
  await backupRow.getByTitle("Test restore").click();
  await expect.poll(() => mock.requestBodies[`POST /api/backups/${backup.id}/drill`]?.at(-1)).toEqual({});
  await backupRow.getByTitle("Delete backup").click();
  await page.getByRole("alertdialog", { name: "Delete backup" }).getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => mock.requests).toContain(`DELETE /api/backups/${backup.id}`);

  await gotoApp(page, "/migrate");
  await page.getByText("Advanced direct clone tools").click();
  const volumeClone = page.locator("form.recoveryTaskCard").filter({ hasText: "Clone volume data" });
  await volumeClone.getByLabel("Target host").selectOption(fileHost.id);
  await volumeClone.getByLabel("Source volume").selectOption(volumeResource.name);
  await volumeClone.getByPlaceholder("Target volume").fill("web-data-clone");
  await volumeClone.getByRole("button", { name: "Clone volume" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/migrations/volume-clone"]?.at(-1)).toEqual({
    sourceHostId: host.id,
    targetHostId: fileHost.id,
    sourceVolumeName: volumeResource.name,
    targetVolumeName: "web-data-clone",
    overwrite: false
  });

  const containerClone = page.locator("form.recoveryTaskCard").filter({ hasText: "Clone container definition" });
  await containerClone.getByLabel("Target host").selectOption(fileHost.id);
  await containerClone.getByLabel("Source container").selectOption(containerResource.externalId);
  await containerClone.getByPlaceholder("Target name").fill("web-clone");
  await containerClone.getByRole("button", { name: "Clone container" }).click();
  await expect.poll(() => mock.requestBodies["POST /api/migrations/container-clone"]?.at(-1)).toEqual({
    sourceHostId: host.id,
    targetHostId: fileHost.id,
    containerId: containerResource.externalId,
    targetName: "web-clone",
    start: false
  });
});
