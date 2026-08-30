import path from "node:path";
import { defineConfig } from "@playwright/test";

const previewPort = process.env.PLAYWRIGHT_PORT ?? "4175";
const previewUrl = `http://127.0.0.1:${previewPort}`;
const screenshotDirectory = process.env.DOCS_SCREENSHOT_DIR
  ? path.resolve(process.env.DOCS_SCREENSHOT_DIR)
  : path.resolve(import.meta.dirname, "../../docs/assets/screenshots");

export default defineConfig({
  testDir: "./e2e",
  grep: /@docs-screenshot/,
  timeout: 120_000,
  expect: { timeout: 8_000 },
  outputDir: "../../test-results/docs-screenshots",
  snapshotPathTemplate: path.join(screenshotDirectory, "{arg}{ext}"),
  use: {
    baseURL: previewUrl,
    viewport: { width: 1440, height: 1040 },
    colorScheme: "light",
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
    trace: "retain-on-failure"
  },
  webServer: {
    command: `npm run build --workspace @composebastion/web && npm run preview --workspace @composebastion/web -- --host 127.0.0.1 --port ${previewPort}`,
    url: previewUrl,
    reuseExistingServer: false,
    timeout: 90_000
  },
  projects: [{ name: "chromium-docs", use: { browserName: "chromium" } }]
});
