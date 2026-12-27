import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import {
  applyManagedIngressLabels,
  declaredServicePorts,
  removeManagedIngressLabels
} from "../src/services/proxySnippets.js";
import {
  buildManagedTraefikCompose,
  existingTraefikUsesNetwork,
  findPublishedPortConflicts,
  validateIngressDns
} from "../src/services/ingress.js";

describe("managed Traefik ingress", () => {
  it("generates a gateway without exposing the raw Docker socket to Traefik", () => {
    const composeYaml = buildManagedTraefikCompose({
      networkName: "composebastion-ingress",
      httpPort: 80,
      httpsPort: 443,
      acmeEmail: "ops@example.test"
    });
    const document = parseYaml(composeYaml) as any;
    const traefik = document.services.traefik;
    const socketProxy = document.services.docker_socket_proxy;
    const filter = document.services.docker_api_filter;

    expect(traefik.image).toBe("traefik:v3.7");
    expect(traefik.volumes).toEqual(["letsencrypt:/letsencrypt"]);
    expect(traefik.command).toContain("--providers.docker.exposedbydefault=false");
    expect(traefik.command).toContain("--providers.docker.endpoint=http://docker_api_filter:2375");
    expect(traefik.command).toContain("--certificatesresolvers.letsencrypt.acme.httpchallenge=true");
    expect(socketProxy.environment.POST).toBe(0);
    expect(socketProxy.volumes).toContain("/var/run/docker.sock:/var/run/docker.sock:ro");
    expect(socketProxy.networks).toEqual(["docker_api_backend"]);
    expect(filter.networks).toEqual(["docker_api_backend", "docker_api_frontend"]);
    expect(traefik.networks).not.toContain("docker_api_backend");
    expect(document.networks.docker_api_backend.internal).toBe(true);
    expect(document.networks.docker_api_frontend.internal).toBe(true);

    const filterConfig = document.configs.docker_api_filter.content as string;
    expect(filterConfig).toContain("containers/json");
    expect(filterConfig).toContain("containers/[^/]+/json");
    expect(filterConfig).toContain("location / { return 403; }");
    expect(filterConfig).not.toContain("archive");
    expect(filterConfig).not.toContain("export");
    expect(filterConfig).not.toContain("/logs");
    expect(filterConfig).not.toContain("/top");
  });

  it("only applies managed labels to declared service objects", () => {
    const input = {
      composeYaml: "services:\n  web:\n    image: nginx\n",
      networkName: "ingress",
      labels: { owner: "local" }
    };
    expect(() => applyManagedIngressLabels({ ...input, serviceName: "constructor" })).toThrow(/not found/);
    const { composeYaml } = applyManagedIngressLabels({ ...input, serviceName: "web" });
    expect(parseYaml(composeYaml).services.web.labels).toEqual(input.labels);
  });

  it("preserves user labels and blocks ownership collisions", () => {
    const source = `services:\n  web:\n    image: nginx:1.29\n    expose: [80]\n    labels:\n      owner.label: keep\n`;
    const applied = applyManagedIngressLabels({
      composeYaml: source,
      serviceName: "web",
      networkName: "composebastion-ingress",
      labels: { "traefik.enable": "true", "traefik.http.routers.cb.rule": "Host(`app.example.test`)" }
    });
    const parsed = parseYaml(applied.composeYaml) as any;
    expect(parsed.services.web.labels["owner.label"]).toBe("keep");
    expect(parsed.services.web.labels["traefik.enable"]).toBe("true");
    expect(parsed.services.web.networks).toHaveProperty("composebastion-ingress");
    expect(parsed.networks["composebastion-ingress"]).toEqual({ external: true, name: "composebastion-ingress" });

    expect(() => applyManagedIngressLabels({
      composeYaml: `services:\n  web:\n    image: nginx\n    labels:\n      traefik.enable: \"false\"\n`,
      serviceName: "web",
      networkName: "composebastion-ingress",
      labels: { "traefik.enable": "true" }
    })).toThrow(/will not overwrite user-owned/i);
  });

  it("removes only recorded managed labels and understands target ports", () => {
    const source = `services:\n  web:\n    image: nginx\n    expose: [80]\n    ports:\n      - \"127.0.0.1:8080:8080/tcp\"\n      - target: 8443\n        published: 9443\n    labels:\n      owner.label: keep\n      traefik.enable: \"true\"\n`;
    expect(declaredServicePorts(source, "web")).toEqual([80, 8080, 8443]);
    const removed = parseYaml(removeManagedIngressLabels({
      composeYaml: source,
      serviceName: "web",
      managedLabelKeys: ["traefik.enable"]
    })) as any;
    expect(removed.services.web.labels).toEqual({ "owner.label": "keep" });
  });

  it("detects published host-port conflicts from persisted Docker inventory", () => {
    expect(findPublishedPortConflicts([
      { Ports: [{ PrivatePort: 80, PublicPort: 8080 }] },
      { NetworkSettings: { Ports: { "443/tcp": [{ HostPort: "443" }] } } }
    ], [80, 443, 8080])).toEqual([443, 8080]);
  });

  it("requires an inventory-proven Traefik attachment for existing gateways", () => {
    expect(existingTraefikUsesNetwork([{
      name: "edge-traefik-1",
      data: { Image: "traefik:v3.7", NetworkSettings: { Networks: { "composebastion-ingress": {} } } }
    }], "composebastion-ingress")).toBe(true);
    expect(existingTraefikUsesNetwork([{
      name: "edge-traefik-1",
      data: { Image: "traefik:v3.7", NetworkSettings: { Networks: { bridge: {} } } }
    }], "composebastion-ingress")).toBe(false);
  });

  it("keeps DNS mismatch non-blocking and records address evidence", async () => {
    const result = await validateIngressDns("app.example.test", "docker.example.test", async (hostname) => (
      hostname.startsWith("app") ? [{ address: "203.0.113.10" }] : [{ address: "203.0.113.11" }]
    ));
    expect(result.warnings).toEqual(["DNS for app.example.test does not currently point to the selected Docker host."]);
    expect(result.domainAddresses).toEqual(["203.0.113.10"]);
  });
});
