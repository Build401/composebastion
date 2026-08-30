import { readFile, writeFile } from "node:fs/promises";

const version = process.argv[2];
const output = process.argv[3];
if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version ?? "")) {
  throw new Error("Usage: node scripts/extract-release-notes.mjs X.Y.Z [output-file]");
}

const changelog = await readFile("CHANGELOG.md", "utf8");
const heading = `## [v${version}]`;
const start = changelog.indexOf(heading);
if (start < 0) throw new Error(`CHANGELOG.md has no ${heading} section.`);
const contentStart = changelog.indexOf("\n", start) + 1;
const next = changelog.indexOf("\n## [", contentStart);
const notes = changelog.slice(contentStart, next < 0 ? undefined : next).trim();
if (!notes) throw new Error(`CHANGELOG.md ${heading} section is empty.`);
if (output) await writeFile(output, `${notes}\n`);
else process.stdout.write(`${notes}\n`);
