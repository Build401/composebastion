import { describe, expect, it } from "vitest";
import { appAccessInputSchema, appUrlSchema, browserAddressSchema, containerEndpoints, containerConnection, logicalAppKey, parsePortBindings, resolveAppConnection } from "./appAccess.js";

const endpoints = (ports: string, hostname = "192.168.1.20") => containerEndpoints({ hostname }, { externalId: "id", name: "web", data: { Ports: ports } });
describe("app connection addresses", () => {
  it("keeps host-local addresses copy-only, including saved browser preferences", () => {
    for (const preferredUrl of ["http://localhost:8080", "https://127.0.0.1", "http://[::1]"]) {
      expect(appAccessInputSchema.safeParse({ preferredUrl }).success).toBe(false);
      expect(resolveAppConnection([], { preferredUrl, endpointId: null, protocol: null }).primary).toBeNull();
    }
    const local = endpoints("127.0.0.1:8080->80/tcp");
    expect(resolveAppConnection(local, { endpointId: local[0]!.id, protocol: "https", preferredUrl: null }).primary).toBeNull();
  });
  it("parses published, internal, IPv6 and UDP bindings", () => {
    expect(parsePortBindings("0.0.0.0:8080->80/tcp, [::]:9443->443/tcp, 53/udp")).toEqual([
      { bindAddress: "0.0.0.0", hostPort: 8080, containerPort: 80, transport: "tcp" },
      { bindAddress: "::", hostPort: 9443, containerPort: 443, transport: "tcp" },
      { bindAddress: null, hostPort: null, containerPort: 53, transport: "udp" }
    ]);
  });
  it("deduplicates wildcard families and suggests the internal web protocol", () => {
    const rows = endpoints("0.0.0.0:9443->443/tcp, [::]:9443->443/tcp");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ category: "internal", address: "web:443", url: null, source: "internal" });
    expect(rows[0]?.url).toBe("https://192.168.1.20:9443");
    expect(rows[0]?.verified).toBe(false);
  });
  it("uses a separate browser host and brackets IPv6", () => {
    expect(containerEndpoints({ hostname: "ssh", browserAddress: "2001:db8::10" }, { externalId: "id", name: "web", data: { Ports: "8080->80/tcp" } })[0]?.url).toBe("http://[2001:db8::10]:8080");
  });
  it("does not open loopback, internal, database, or unknown protocols automatically", () => {
    for (const ports of ["127.0.0.1:8080->80/tcp", "[::1]:8080->80/tcp", "[0:0:0:0:0:0:0:1]:8080->80/tcp", "[::ffff:127.0.0.1]:8080->80/tcp", "80/tcp", "5432->5432/tcp", "9000->9000/tcp", "7777->7777/tcp", "53->53/udp"]) {
      expect(resolveAppConnection(endpoints(ports)).primary).toBeNull();
    }
  });
  it("supports explicit protocol choice, preferred URLs, and LAN priority", () => {
    const rows = endpoints("7777->7777/tcp, 8080->80/tcp");
    expect(resolveAppConnection(rows).primary?.url).toBe("http://192.168.1.20:8080");
    expect(resolveAppConnection(rows, { preferredUrl: null, endpointId: rows[0]!.id, protocol: "https" }).primary?.url).toBe("https://192.168.1.20:7777");
    expect(resolveAppConnection(rows, { preferredUrl: "https://custom.test/a?view=1", endpointId: null, protocol: null }).primary?.url).toBe("https://custom.test/a?view=1");
  });
  it("validates URLs without losing paths or queries and rejects credentialed/non-web URLs", () => {
    expect(appUrlSchema.parse("https://app.test/path?view=1")).toBe("https://app.test/path?view=1");
    for (const url of ["javascript:alert(1)", "https://user:pass@app.test", "/relative", "file:///tmp/a", "https:/app.test", "http:app.test"]) expect(appUrlSchema.safeParse(url).success).toBe(false);
    expect(browserAddressSchema.safeParse("192.168.1.20").success).toBe(true);
    expect(browserAddressSchema.safeParse("2001:db8::10").success).toBe(true);
    for (const host of ["http://host", "host:8080", "host/path", "user@host"]) expect(browserAddressSchema.safeParse(host).success).toBe(false);
  });
  it("does not give a database container the web address of another Compose service", () => {
    const web = { externalId: "web-id", name: "web", data: { Ports: "8080->80/tcp" } };
    const db = { externalId: "db-id", name: "db", data: { Ports: "5432->5432/tcp" } };
    const host = { hostname: "192.168.1.20" };
    const connection = resolveAppConnection([...containerEndpoints(host, web), ...containerEndpoints(host, db)], { preferredUrl: "https://app.test", endpointId: null, protocol: null });
    const app = { containerIds: ["web-id", "db-id"], connection };
    expect(containerConnection(host, db, app).primary).toBeNull();
    expect(containerConnection(host, web, app).primary?.url).toBe("http://192.168.1.20:8080");
    expect(containerConnection(host, web, { ...app, containerIds: ["web-id"] }).primary?.url).toBe("https://app.test");
  });
  it("keeps logical identities independent of container IDs and separates projects", () => {
    expect(logicalAppKey("photos", "photos-web-1")).toBe("compose:photos");
    expect(logicalAppKey(null, "/web")).toBe("container:web");
    expect(logicalAppKey("photos", "web", "host-one")).not.toBe(logicalAppKey("photos", "web", "host-two"));
  });
  it("uses managed routes when LAN access is unavailable and preserves route paths", () => {
    const lan = endpoints("8080->80/tcp");
    const route = { ...lan[0]!, id: "route", address: "https://app.test/path", url: "https://app.test/path", source: "managed" as const, category: "managed_domain" as const, protocol: "https" as const };
    expect(resolveAppConnection([route, ...lan]).primary?.source).toBe("published");
    expect(resolveAppConnection([route]).primary?.url).toBe("https://app.test/path");
    expect(resolveAppConnection([route], { preferredUrl: null, endpointId: "route", protocol: "http" }).primary?.url).toBe("http://app.test/path");
  });
});
