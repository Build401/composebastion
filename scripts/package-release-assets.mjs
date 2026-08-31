import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destination = path.resolve(process.argv[2] ?? path.join(root, "dist", "release-assets"));
const version = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).version;
if (version.includes("-")) throw new Error("Stable release assets require a stable SemVer version.");

const assets = [
  ["install.sh", "composebastion-install.sh"],
  ["docker-compose.image.yml", "docker-compose.image.yml"],
  [".env.example", "composebastion.env.example"],
  ["install-agent.sh", "composebastion-agent-install.sh"],
  ["agent-compose.image.example.yml", "agent-compose.image.yml"],
  ["agent-compose.outbound.image.example.yml", "agent-compose.outbound.image.yml"]
];

await mkdir(destination, { recursive: true, mode: 0o700 });
const checksumLines = [];
for (const [sourceName, assetName] of assets) {
  const source = path.join(root, sourceName);
  const target = path.join(destination, assetName);
  const contents = await readFile(source);
  await copyFile(source, target);
  checksumLines.push(`${createHash("sha256").update(contents).digest("hex")}  ${assetName}`);
}
await writeFile(path.join(destination, "SHA256SUMS"), `${checksumLines.join("\n")}\n`, { mode: 0o600 });
console.log(`Packaged ComposeBastion ${version} release assets in ${destination}`);
