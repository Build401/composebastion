import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { guardedRegistryRequest, resolveRegistryRequestTarget } from "../src/services/registryHttp.js";

const servers: Array<ReturnType<typeof createServer>> = [];

async function listen(handler: Parameters<typeof createServer>[0]) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected TCP test server");
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

describe("registry request target validation", () => {
  it("rejects private and mixed DNS answers before a connection is opened", async () => {
    const mixed = async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 }
    ];
    await expect(resolveRegistryRequestTarget(new URL("https://registry.example.test"), {}, mixed))
      .rejects.toMatchObject({ code: "PRIVATE_REGISTRY_ADDRESS" });
  });

  it("allows a private address only for the exact operator-saved origin", async () => {
    const resolve = async () => [{ address: "10.0.0.8", family: 4 }];
    await expect(resolveRegistryRequestTarget(
      new URL("https://registry.internal:5443/v2/"),
      { trustedOrigins: ["https://registry.internal:5443"] },
      resolve
    )).resolves.toEqual({ address: "10.0.0.8", family: 4 });
    await expect(resolveRegistryRequestTarget(
      new URL("https://auth.registry.internal:5443/token"),
      { trustedOrigins: ["https://registry.internal:5443"] },
      resolve
    )).rejects.toMatchObject({ code: "PRIVATE_REGISTRY_ADDRESS" });
  });
});

describe("Compose download policy", () => {
  const url = new URL("https://files.internal:8443/compose.yaml");
  const policy = { privateComposeOrigins: [url.origin] };
  const resolve = async () => [{ address: "10.0.21.40", family: 4 }];

  it("defaults to public destinations and scopes LAN access by scheme, host and port", async () => {
    const publicOnly = { privateComposeOrigins: [] };
    await expect(resolveRegistryRequestTarget(url, publicOnly, async () => [{ address: "8.8.8.8", family: 4 }]))
      .resolves.toEqual({ address: "8.8.8.8", family: 4 });
    await expect(resolveRegistryRequestTarget(url, publicOnly, resolve))
      .rejects.toMatchObject({ code: "UNSAFE_COMPOSE_ADDRESS" });
    await expect(resolveRegistryRequestTarget(url, policy, resolve))
      .resolves.toEqual({ address: "10.0.21.40", family: 4 });
    await expect(resolveRegistryRequestTarget(url, policy, async () => [{ address: "fd00::9", family: 6 }]))
      .resolves.toEqual({ address: "fd00::9", family: 6 });
    for (const origin of ["http://files.internal:8443", "https://other.internal:8443", "https://files.internal"]) {
      await expect(resolveRegistryRequestTarget(new URL(origin), policy, resolve))
        .rejects.toMatchObject({ code: "UNSAFE_COMPOSE_ADDRESS" });
    }
  });

  it("applies the LAN exception only to listed origins across address families", async () => {
    for (const address of ["172.16.0.1", "172.31.255.254", "192.168.1.1", "::ffff:10.0.0.1", "fc00::1", "fdff::1"]) {
      const answer = { address, family: address.includes(":") ? 6 : 4 };
      await expect(resolveRegistryRequestTarget(url, policy, async () => [answer])).resolves.toEqual(answer);
      await expect(resolveRegistryRequestTarget(url, { privateComposeOrigins: [] }, async () => [answer]))
        .rejects.toMatchObject({ code: "UNSAFE_COMPOSE_ADDRESS" });
    }
  });

  it("keeps local and special addresses blocked even for listed origins with mixed answers", async () => {
    for (const address of ["127.0.0.1", "169.254.169.254", "100.64.0.1", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::10.0.0.1", "fe80::1"]) {
      await expect(resolveRegistryRequestTarget(url, policy, async () => [
        ...(await resolve()), { address, family: address.includes(":") ? 6 : 4 }
      ])).rejects.toMatchObject({ code: "UNSAFE_COMPOSE_ADDRESS" });
    }
  });

  it("rejects query strings and fragments on each Compose target", async () => {
    for (const suffix of ["?key=value", "#fragment"]) {
      await expect(resolveRegistryRequestTarget(new URL(url.href + suffix), policy, resolve))
        .rejects.toThrow("query parameters");
    }
  });
});

describe("guarded registry HTTP transport", () => {
  it("checks the next destination before following a redirect from a trusted origin", async () => {
    const source = await listen((_request, response) => {
      response.writeHead(302, { Location: "https://unlisted.internal/next" });
      response.end();
    });
    await expect(guardedRegistryRequest(source, {
      policy: { trustedOrigins: [source] },
      resolve: async (host) => [{ address: host === "127.0.0.1" ? host : "10.0.0.1", family: 4 }]
    })).rejects.toMatchObject({ code: "PRIVATE_REGISTRY_ADDRESS" });
  });

  it("strips authorization on cross-origin redirects", async () => {
    let forwardedAuthorization: string | undefined;
    const destination = await listen((request, response) => {
      forwardedAuthorization = request.headers.authorization;
      response.end("ok");
    });
    const source = await listen((_request, response) => {
      response.writeHead(302, { Location: `${destination}/target` });
      response.end();
    });

    const response = await guardedRegistryRequest(`${source}/start`, {
      headers: { Authorization: "Bearer must-not-leak" },
      policy: { trustedOrigins: [source, destination], allowInsecureCredentials: true }
    });
    expect(response.status).toBe(200);
    expect(forwardedAuthorization).toBeUndefined();
  });

  it("pins the socket to the validated address and preserves the original request authority", async () => {
    let received: { host?: string; path?: string } | undefined;
    const loopbackOrigin = new URL(await listen((request, response) => {
      received = { host: request.headers.host, path: request.url };
      response.end("pinned");
    }));
    const savedOrigin = `http://saved.registry.test:${loopbackOrigin.port}`;

    const response = await guardedRegistryRequest(`${savedOrigin}/v2/?page=1`, {
      headers: { host: "wrong.example.test" },
      policy: { trustedOrigins: [savedOrigin] },
      resolve: async () => [{ address: "127.0.0.1", family: 4 }]
    });

    expect(response.status).toBe(200);
    expect(response.body.toString("utf8")).toBe("pinned");
    expect(received).toEqual({
      host: `saved.registry.test:${loopbackOrigin.port}`, path: "/v2/?page=1"
    });
  });

  it("rejects credential-bearing cleartext requests unless the exact saved registry is insecure", async () => {
    await expect(guardedRegistryRequest("http://127.0.0.1:9/v2/", {
      headers: { Authorization: "Basic secret" },
      policy: { trustedOrigins: ["http://127.0.0.1:9"] }
    })).rejects.toMatchObject({ code: "INSECURE_REGISTRY_CREDENTIALS" });
  });

  it("enforces response size limits", async () => {
    const origin = await listen((_request, response) => response.end("too-large"));
    await expect(guardedRegistryRequest(origin, {
      maxBytes: 3,
      policy: { trustedOrigins: [origin] }
    })).rejects.toMatchObject({ code: "REGISTRY_RESPONSE_TOO_LARGE" });
  });

  it("enforces one absolute deadline across redirects and body trickle", async () => {
    const destination = await listen((_request, response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      const interval = setInterval(() => response.write("."), 5);
      response.on("close", () => clearInterval(interval));
    });
    const source = await listen((_request, response) => {
      setTimeout(() => {
        response.writeHead(302, { Location: destination });
        response.end();
      }, 20);
    });

    const startedAt = Date.now();
    await expect(guardedRegistryRequest(source, {
      timeoutMs: 50,
      policy: { trustedOrigins: [source, destination] }
    })).rejects.toMatchObject({ code: "REGISTRY_REQUEST_TIMEOUT" });
    expect(Date.now() - startedAt).toBeLessThan(500);
  });
});
