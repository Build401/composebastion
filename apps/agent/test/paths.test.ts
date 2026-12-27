import { describe, expect, it } from "vitest";
import { validateAgentFilePath } from "../src/paths.js";

describe("validateAgentFilePath", () => {
  it("allows paths under the agent stack root", () => {
    expect(validateAgentFilePath("/tmp/composebastion/stack-1/compose.yml")).toBe(
      "/tmp/composebastion/stack-1/compose.yml"
    );
  });

  it.each(["", ".", "demo/../file", "one//file", "demo/./file", "demo\\file", "demo\0file"])(
    "rejects ambiguous stack path %j",
    (component) => {
      expect(() => validateAgentFilePath("/tmp/composebastion/" + component)).toThrow(/limited/);
    }
  );

  it("rejects paths outside the agent stack root", () => {
    expect(() => validateAgentFilePath("/etc/passwd")).toThrow(/limited to \/tmp\/composebastion/);
  });
});
