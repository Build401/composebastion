import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { buildProxySnippets, mergeTraefikLabelsIntoCompose, removeManagedIngressLabels } from "../src/services/proxySnippets.js";

describe("buildProxySnippets", () => {
  it("generates traefik and caddy snippets with warnings when domain missing", () => {
    const result = buildProxySnippets({
      domains: [],
      exposedService: null,
      exposedPort: null,
      tlsDesired: true,
      projectName: "demo"
    });
    expect(result.traefikLabels.length).toBeGreaterThan(0);
    expect(result.caddySnippet).toContain("reverse_proxy");
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("only updates declared services and keeps YAML aliases independent", () => {
    const source = "services:\n  web: &web\n    image: nginx\n    labels: [owner=team]\n  other: *web\n";
    for (const name of ["constructor", "toString", "__proto__"]) {
      expect(() => mergeTraefikLabelsIntoCompose(source, name, ["traefik.enable=true"])).toThrow(/not found/);
      expect(() => removeManagedIngressLabels({ composeYaml: source, serviceName: name, managedLabelKeys: ["owner"] }))
        .toThrow(/not found/);
    }
    const updated = parseYaml(mergeTraefikLabelsIntoCompose(source, "web", ["traefik.enable=true"]));
    expect(updated.services.web.labels).toEqual({ owner: "team", "traefik.enable": "true" });
    expect(updated.services.other).toEqual({ image: "nginx", labels: ["owner=team"] });
  });

  it("merges traefik labels into a compose service", () => {
    const yaml = `services:
  app:
    image: nginx:latest
`;
    const merged = mergeTraefikLabelsIntoCompose(yaml, "app", ["traefik.enable=true", "traefik.http.routers.app.rule=Host(`demo.local`)"]);
    const parsed = parseYaml(merged) as any;
    expect(parsed.services.app.labels["traefik.enable"]).toBe("true");
    expect(parsed.services.app.labels["traefik.http.routers.app.rule"]).toBe("Host(`demo.local`)");
    expect(parsed.services.app.networks).toHaveProperty("composebastion-ingress");
  });

  it("escapes labels before writing YAML double-quoted strings", () => {
    const yaml = `services:
  app:
    image: nginx:latest
`;
    const merged = mergeTraefikLabelsIntoCompose(yaml, "app", ["traefik.http.middlewares.demo.headers.customrequestheaders.X-Test=quoted \"and\" slash \\"]);
    const parsed = parseYaml(merged) as any;
    expect(parsed.services.app.labels["traefik.http.middlewares.demo.headers.customrequestheaders.X-Test"]).toBe('quoted "and" slash \\');
  });
});
