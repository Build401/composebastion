import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { buildComposeImageLock } from "../src/services/composeImageLock.js";

describe("managed Compose image locks", () => {
  it("serializes only deterministic service image overrides", () => {
    const yaml = buildComposeImageLock({
      worker: `registry.example.test/app:1.4.3@sha256:${"b".repeat(64)}`,
      api: `registry.example.test/app:1.4.3@sha256:${"a".repeat(64)}`
    });

    expect(parse(yaml)).toEqual({
      services: {
        api: { image: `registry.example.test/app:1.4.3@sha256:${"a".repeat(64)}` },
        worker: { image: `registry.example.test/app:1.4.3@sha256:${"b".repeat(64)}` }
      }
    });
    expect(yaml.indexOf("api:")).toBeLessThan(yaml.indexOf("worker:"));
  });
});
