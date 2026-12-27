import { describe, expect, it } from "vitest";
import { validateAgentFilePath } from "../src/paths.js";

describe("validateAgentFilePath", () => {
  it("allows paths under the agent stack root", () => {
    expect(validateAgentFilePath("/tmp/composebastion/stack-1/compose.yml")).toBe(
      "/tmp/composebastion/stack-1/compose.yml"
    );
  });

  it("requires an absolute child of the stack root with unambiguous components", () => {
    for (const file of [
      "/tmp/composebastion/", "/tmp/composebastion-other/file", "stack/compose.yml",
      "/tmp/composebastion/stack/../other/file", "/tmp/composebastion/stack\\file"
    ]) expect(() => validateAgentFilePath(file)).toThrow(/limited/);
    expect(validateAgentFilePath("/tmp/composebastion/team a//.env")).toBe("/tmp/composebastion/team a/.env");
  });

  it("rejects paths outside the agent stack root", () => {
    expect(() => validateAgentFilePath("/etc/passwd")).toThrow(/limited to \/tmp\/composebastion/);
  });
});
