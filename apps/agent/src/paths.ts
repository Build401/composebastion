import path from "node:path";

export const AGENT_STACK_ROOT = "/tmp/composebastion";

export function validateAgentFilePath(input: string, mode: "file" | "stat" = "file") {
  if (!input.startsWith(AGENT_STACK_ROOT + "/") || /[\\\x00-\x1f\x7f]/.test(input)) {
    throw new Error("Agent file access is limited to /tmp/composebastion");
  }
  const components = input.slice(AGENT_STACK_ROOT.length + 1).split("/");
  if (mode === "stat" && components.length > 1 && components.at(-1) === "") components.pop();
  if (components.some((part) => part === "." || part === ".." || !part)) {
    throw new Error("Agent file access is limited to /tmp/composebastion");
  }
  const normalized = path.resolve(AGENT_STACK_ROOT, ...components.map((part) => path.basename(part)));
  if (!normalized.startsWith(AGENT_STACK_ROOT + path.sep)) {
    throw new Error("Agent file access is limited to /tmp/composebastion");
  }
  return normalized;
}
