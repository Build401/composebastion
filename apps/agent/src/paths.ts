import path from "node:path";

export const AGENT_STACK_ROOT = "/tmp/composebastion";

export function validateAgentFilePath(input: string) {
  if (!path.isAbsolute(input) || input.includes("\0") || input.includes("\\") || input.split("/").includes("..")) {
    throw new Error("Agent file access is limited to /tmp/composebastion");
  }
  const normalized = path.resolve(input);
  if (!normalized.startsWith(AGENT_STACK_ROOT + path.sep)) {
    throw new Error("Agent file access is limited to /tmp/composebastion");
  }
  return normalized;
}
