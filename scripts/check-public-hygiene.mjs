import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const tracked = spawnSync("git", ["ls-files", "-z"], {
  encoding: "buffer",
  maxBuffer: 32 * 1024 * 1024,
  stdio: ["ignore", "pipe", "pipe"]
});
if (tracked.error) throw tracked.error;
if (tracked.status !== 0) throw new Error(`git ls-files failed: ${String(tracked.stderr).trim()}`);

const allowedGhcrOwners = new Set([
  "build401",
  "composebastion-admin",
  "composebastion-tests",
  "example",
  // Digest-pinned upstream release and security tooling.
  "anchore",
  "aquasecurity",
  "gitleaks",
  // Reviewed upstream images used by the built-in application catalog.
  "home-assistant",
  "open-webui"
]);
// Only the versioned socket proxy used by managed ingress is approved for this owner.
const managedIngressProxy = "tecnativa/docker-socket-proxy:v0.5.0";
const failures = [];
for (const file of tracked.stdout.toString("utf8").split("\0").filter(Boolean)) {
  // A release-policy change can remove a tracked file before the replacement
  // commit is created. Only inspect files that still exist in the worktree.
  if (!existsSync(file)) continue;
  // These files are preserved verbatim from third-party modules. Their owner
  // names, contacts, paths, and registry references are legal evidence rather
  // than ComposeBastion fixtures or project metadata.
  if (file.startsWith("LICENSES/go-modules/texts/")) continue;
  const bytes = readFileSync(file);
  if (bytes.includes(0)) continue;
  const contents = bytes.toString("utf8");

  for (const match of contents.matchAll(/ghcr\.io\/([a-z0-9_.-]+)/gi)) {
    const owner = match[1].toLowerCase();
    const isManagedIngressProxy = file === "apps/api/src/services/ingress.ts"
      && contents.startsWith(`"ghcr.io/${managedIngressProxy}"`, match.index - 1);
    if (!allowedGhcrOwners.has(owner) && !isManagedIngressProxy) {
      failures.push(`${file}: unapproved GHCR fixture or image owner ${match[1]}`);
    }
  }

  if (/\/Users\/(?!<)[^/\s]+\//.test(contents) || /[A-Za-z]:\\Users\\(?!<)[^\\\s]+\\/.test(contents)) {
    failures.push(`${file}: committed absolute developer home path`);
  }

  for (const match of contents.matchAll(/\bsupport@[a-z0-9.-]+\.[a-z]{2,}\b/gi)) {
    if (match[0].toLowerCase() !== "support@composebastion.com") {
      failures.push(`${file}: project support contact must use support@composebastion.com`);
    }
  }

  const publicSurface = file === "README.md"
    || file === "CHANGELOG.md"
    || file.startsWith("docs/")
    || (file.startsWith("apps/web/src/") && /\.tsx?$/.test(file) && !file.includes(".test."))
    || (file.startsWith("apps/api/src/") && /\.tsx?$/.test(file) && !file.includes("/test/") && !file.includes(".test."))
    || /(?:^|\/)(?:docker-compose|agent-compose|\.env).*example/.test(file);
  if (publicSurface) {
    const privateIpv4 = /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/;
    if (privateIpv4.test(contents)) failures.push(`${file}: public guidance contains an RFC1918 address; use an RFC 5737 example address`);
    if (/\b(?:kobuslabs|linuxclitogui|Docker Prod 1)\b/i.test(contents)) {
      failures.push(`${file}: public guidance contains a private or maintainer-specific fixture`);
    }
  }
}

const labelContract = new Map([
  [".github/ISSUE_TEMPLATE/bug_report.yml", ['labels: ["type: bug", "status: needs info"]']],
  [".github/ISSUE_TEMPLATE/feature_request.yml", ['labels: ["type: feature", "status: needs info"]']],
  [".github/ISSUE_TEMPLATE/deployment_help.yml", ['labels: ["type: support", "area: docker", "status: needs info"]']],
  [".github/ISSUE_TEMPLATE/security_report.yml", ['labels: ["type: security", "area: security", "status: needs info"]']]
]);
const documentedLabels = readFileSync(".github/labels.md", "utf8");
for (const [file, expectedLabels] of labelContract) {
  const contents = readFileSync(file, "utf8");
  for (const expected of expectedLabels) {
    if (!contents.includes(expected)) failures.push(`${file}: missing intended label contract ${expected}`);
    for (const label of expected.matchAll(/"([^"]+)"/g)) {
      if (!documentedLabels.includes(`\`${label[1]}\``)) failures.push(`.github/labels.md: missing referenced label ${label[1]}`);
    }
  }
}

if (existsSync(".github/dependabot.yml")) {
  failures.push(".github/dependabot.yml: automated dependency PR creation must remain disabled");
}
const releaseProcess = readFileSync(".github/RELEASE_PROCESS.md", "utf8");
for (const required of [
  "Automated dependency pull requests are disabled",
  "Keep vulnerability alerts, CodeQL, secret scanning",
  "batch approved updates through a short-lived `codex/*` pull request"
]) {
  if (!releaseProcess.includes(required)) {
    failures.push(`.github/RELEASE_PROCESS.md: missing dependency governance contract ${required}`);
  }
}

if (failures.length > 0) throw new Error(`Public repository hygiene failed:\n${failures.join("\n")}`);
console.log("Public repository fixtures, paths, image namespaces, and support contacts are clean.");
