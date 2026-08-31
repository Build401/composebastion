import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const markdownFiles = tracked.filter((file) => file.endsWith(".md") && existsSync(file));
const failures = [];
const referencedScreenshots = new Set();
const releaseVersion = JSON.parse(readFileSync("package.json", "utf8")).version;
const releaseMetadata = JSON.parse(readFileSync("release-metadata.json", "utf8"));
const installerVersion = releaseMetadata.channel === "stable"
  ? releaseVersion
  : releaseMetadata.stableVersion;

for (const file of markdownFiles) {
  const contents = readFileSync(file, "utf8");
  for (const match of contents.matchAll(/!?\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+[^)]*)?\)/g)) {
    let target = match[1];
    if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
    if (/^(?:https?:|mailto:|#)/.test(target)) continue;
    target = decodeURIComponent(target.split("#", 1)[0]);
    if (!target) continue;
    const resolved = path.resolve(path.dirname(file), target);
    if (!existsSync(resolved)) failures.push(`${file}: missing local link target ${target}`);
    const relative = path.relative(process.cwd(), resolved).split(path.sep).join("/");
    if (relative.startsWith("docs/assets/screenshots/") && relative.endsWith(".png")) referencedScreenshots.add(relative);
  }
}

function pngDimensions(file) {
  const data = readFileSync(file);
  if (data.length < 24 || data.toString("hex", 0, 8) !== "89504e470d0a1a0a") throw new Error(`${file} is not a PNG`);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

const screenshots = readdirSync("docs/assets/screenshots")
  .filter((file) => file.endsWith(".png"))
  .map((file) => `docs/assets/screenshots/${file}`)
  .sort();
if (screenshots.length !== 31) failures.push(`expected 31 documentation screenshots, found ${screenshots.length}`);
for (const screenshot of screenshots) {
  const dimensions = pngDimensions(screenshot);
  if (dimensions.width !== 1440 || dimensions.height !== 1040) failures.push(`${screenshot}: expected 1440x1040, got ${dimensions.width}x${dimensions.height}`);
  if (!referencedScreenshots.has(screenshot)) failures.push(`${screenshot}: screenshot is not referenced by Markdown`);
}

for (const [file, width, height] of [
  ["apps/web/public/apple-touch-icon.png", 180, 180],
  ["apps/web/public/icon-192.png", 192, 192],
  ["apps/web/public/icon-512.png", 512, 512],
  ["apps/web/public/icon-maskable-512.png", 512, 512]
]) {
  if (!existsSync(file)) failures.push(`${file}: required application icon is missing`);
  else {
    const dimensions = pngDimensions(file);
    if (dimensions.width !== width || dimensions.height !== height) failures.push(`${file}: expected ${width}x${height}, got ${dimensions.width}x${dimensions.height}`);
  }
}

const manifest = JSON.parse(readFileSync("apps/web/public/manifest.webmanifest", "utf8"));
const expectedManifestIcons = [
  { src: "/favicon.svg", type: "image/svg+xml", sizes: "any" },
  { src: "/icon-192.png", type: "image/png", sizes: "192x192" },
  { src: "/icon-512.png", type: "image/png", sizes: "512x512" },
  { src: "/icon-maskable-512.png", type: "image/png", sizes: "512x512", purpose: "maskable" }
];
if (JSON.stringify(manifest.icons) !== JSON.stringify(expectedManifestIcons)) {
  failures.push("apps/web/public/manifest.webmanifest: PWA icon definitions do not match the reviewed asset set");
}
for (const icon of manifest.icons ?? []) {
  const target = path.join("apps/web/public", String(icon.src).replace(/^\//, ""));
  if (!existsSync(target)) failures.push(`apps/web/public/manifest.webmanifest: missing icon ${icon.src}`);
}

for (const [file, viewBox] of [
  ["apps/web/public/favicon.svg", "0 0 48 48"],
  ["apps/web/public/icon-maskable.svg", "0 0 48 48"],
  ["apps/web/public/brand/composebastion-lockup.svg", "0 0 460 120"]
]) {
  if (!existsSync(file)) {
    failures.push(`${file}: required brand asset is missing`);
    continue;
  }
  const svg = readFileSync(file, "utf8");
  if (!svg.startsWith("<svg ") || !svg.trimEnd().endsWith("</svg>")) failures.push(`${file}: malformed SVG root`);
  if (!svg.includes(`viewBox="${viewBox}"`)) failures.push(`${file}: expected viewBox ${viewBox}`);
  if (!svg.includes('role="img"') || !svg.includes('aria-label="ComposeBastion')) failures.push(`${file}: accessible ComposeBastion label is missing`);
}

const appIndex = readFileSync("apps/web/index.html", "utf8");
for (const reference of ["/favicon.svg", "/apple-touch-icon.png", "/manifest.webmanifest"]) {
  if (!appIndex.includes(`href="${reference}"`)) failures.push(`apps/web/index.html: missing ${reference} reference`);
}
if (!readFileSync("README.md", "utf8").includes("apps/web/public/brand/composebastion-lockup.svg")) {
  failures.push("README.md: public brand lockup is not referenced");
}
for (const file of ["README.md", "docs/installation.md", "docs/connect-hosts.md"]) {
  const contents = readFileSync(file, "utf8");
  if (!contents.includes(`releases/download/v${installerVersion}/`)) {
    failures.push(`${file}: immutable installer URL does not match published stable v${installerVersion}`);
  }
}
for (const [file, checksumCommand] of [
  ["README.md", "grep ' composebastion-install.sh$' SHA256SUMS | sha256sum --check"],
  ["docs/installation.md", "grep ' composebastion-install.sh$' SHA256SUMS | sha256sum --check"],
  ["docs/connect-hosts.md", "grep ' composebastion-agent-install.sh$' SHA256SUMS | sha256sum --check"]
]) {
  if (!readFileSync(file, "utf8").includes(checksumCommand)) {
    failures.push(`${file}: checksum-verified installer procedure is missing`);
  }
}

if (failures.length) throw new Error(`Documentation and image integrity failed:\n${failures.join("\n")}`);
console.log(`Documentation integrity passed for ${markdownFiles.length} Markdown files, ${screenshots.length} screenshots, four PWA icons, and three SVG brand assets.`);
