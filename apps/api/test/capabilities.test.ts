import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
const listCapabilities = vi.hoisted(() => vi.fn());
const requireRole = vi.hoisted(() => vi.fn(() => async () => undefined));

vi.mock("../src/db/pool.js", () => ({ query }));
vi.mock("../src/services/auth.js", () => ({ requireRole }));
vi.mock("../src/services/capabilities.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/services/capabilities.js")>();
  return { ...original, listCapabilities };
});

describe("capabilities", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns all enabled beta capabilities with local counts", async () => {
    query.mockResolvedValue({
      rows: [{
        safe_deploy: "2",
        git_automation: "3",
        outbound_agent: "4",
        fleet: "5",
        oidc: "1",
        notifications: "6",
        managed_ingress: "7"
      }]
    });
    const { listCapabilities: loadCapabilities } = await import("../src/services/capabilities.js");
    // Exercise the real implementation via the preserved original export.
    const original = await vi.importActual<typeof import("../src/services/capabilities.js")>("../src/services/capabilities.js");
    const capabilities = await original.listCapabilities();
    expect(capabilities.map((item) => [item.key, item.usageCount])).toEqual([
      ["safe_deploy", 2],
      ["git_automation", 3],
      ["outbound_agent", 4],
      ["fleet", 5],
      ["oidc", 1],
      ["notifications", 6],
      ["managed_ingress", 7]
    ]);
    expect(loadCapabilities).toBe(listCapabilities);
  });

  it("serves the capability contract to viewer-level sessions", async () => {
    const capabilities = [{
      key: "safe_deploy",
      enabled: true,
      maturity: "beta",
      usageCount: 2,
      usageTrackedLocally: true
    }];
    listCapabilities.mockResolvedValue(capabilities);
    const { registerCapabilityRoutes } = await import("../src/routes/capabilities.js");
    const app = Fastify();
    await registerCapabilityRoutes(app);
    const response = await app.inject({ method: "GET", url: "/api/capabilities" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ capabilities, telemetryEnabled: false });
    expect(requireRole).toHaveBeenCalledWith(["owner", "admin", "operator", "viewer"]);
    await app.close();
  });
});
