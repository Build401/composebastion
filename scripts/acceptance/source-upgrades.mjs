import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { acceptanceUpgradeBaselines, acceptanceUpgradeBridge } from "./upgrade-baselines.mjs";
import { digestGitBuildContext, materializeGitBuildContext } from "../materialize-git-context.mjs";

// Public release history is immutable even if a registry stops serving the images.
export const upgradeSources = Object.freeze({
  "1.0.6": {
    commitSha: "398b6a22a4e8b9d1881bca6f75b1c876534626ad",
    treeSha: "ea6b2c863fb0f835c167974da1542f80e66991e1",
    contextDigest: "sha256:f323c4c74a16d08b8c366ea34794b399cd66aff8d1a5507619098bb30bd8ab18"
  },
  "1.1.2": {
    commitSha: "6127ddb16cbfc9cf13a3241bd80c96001e2df29f",
    treeSha: "d776f3c3601618af711451d4c54f933dc577cc17",
    contextDigest: "sha256:a7599048e8e60b2b69dd059bbb79259d0251bc0d4415c5afca6511ea61e73fe7"
  },
  "1.1.6": {
    commitSha: "3f679ee96ffcdf3bd88470b8dd91eed052f4e173",
    treeSha: "418bff38e65676923b18ec6fd7916177fdf71470",
    contextDigest: "sha256:bb94e48ff2800a15b2ab5037ed33acfa8868b960575ccbe541cdec78903fdf74"
  }
});

export const legacyNodeBase = "node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0";
export const sourceUpgradeReason = "Prerelease upgrades use pinned Git source fixtures. This prerelease report cannot qualify a stable release.";
// The 1.1.6 updater checks this original label on both services before handoff and on rollback.
const historicalImageSource = "https://github.com/composebastion-admin/composebastion";

export function isPrerelease(version) {
  return typeof version === "string" && /^\d+\.\d+\.\d+-[0-9A-Za-z.-]+$/.test(version);
}

// Only 1.3.0 may qualify against rebuilt fixtures after the old GHCR images disappeared.
export function qualifiesWithPinnedSources(version) {
  const versions = [...acceptanceUpgradeBaselines, acceptanceUpgradeBridge].map((image) => image.version).sort();
  return version === "1.3.0" && versions.join(",") === "1.0.6,1.1.2,1.1.6";
}

function matchesSource(source, version) {
  const expected = upgradeSources[version];
  return expected && source?.strategy === "git-tree-objects"
    && Object.entries(expected).every(([key, value]) => source[key] === value);
}

export function validSourceImage(image, version, portBase, app, worker) {
  const repository = `127.0.0.1:${portBase + 50}/composebastion-app`;
  return matchesSource(image?.source, version) && image.version === version
    && image.imageSource === historicalImageSource
    && image.releaseTag === `v${version}`
    && image.reference === `${repository}:${version}`
    && image.repoDigest?.startsWith(`${repository}@`)
    && /^sha256:[a-f0-9]{64}$/.test(image.repoDigest.slice(repository.length + 1))
    && /^sha256:[a-f0-9]{64}$/.test(image.id)
    && app?.id === image.id && worker?.id === image.id
    && app.revision === image.source.commitSha && worker.revision === image.source.commitSha;
}

export async function buildUpgradeFixture({ version, root, runtimeDir, reference, run }) {
  const releaseTag = `v${version}`;
  const destination = path.join(runtimeDir, `source-${version}`);
  const source = materializeGitBuildContext({ repositoryRoot: root, revision: releaseTag, destination });
  if (!matchesSource(source, version)) throw new Error(`Unexpected Git source for ${releaseTag}`);
  const manifest = JSON.parse(await readFile(path.join(destination, "package.json"), "utf8"));
  if (manifest.version !== version) throw new Error(`Unexpected application version for ${releaseTag}`);

  // Reuse the tag's dependency and application build stages, including its lockfile,
  // migrations and updater. The test-only runtime needs no obsolete packaged tools.
  const original = await readFile(path.join(destination, "Dockerfile"), "utf8");
  if (!original.includes(`org.opencontainers.image.source="${historicalImageSource}"`)) {
    throw new Error(`Unexpected image source for ${releaseTag}`);
  }
  const end = "RUN npm prune --omit=dev";
  if (!original.includes(end)) throw new Error(`Missing application build for ${releaseTag}`);
  const stages = original.slice(0, original.indexOf(end) + end.length)
    .replace("FROM node:20-bookworm-slim AS deps", `FROM ${legacyNodeBase} AS deps`);
  const recipe = path.join(runtimeDir, `upgrade-${version}.Dockerfile`);
  const iid = path.join(runtimeDir, `upgrade-${version}.iid`);
  await writeFile(recipe, `${stages}

FROM build AS fixture
ENV NODE_ENV=production COMPOSEBASTION_VERSION=${version} COMPOSEBASTION_REVISION=${source.commitSha}
LABEL org.opencontainers.image.title="ComposeBastion" org.opencontainers.image.version="${version}" org.opencontainers.image.revision="${source.commitSha}"
LABEL org.opencontainers.image.source="${historicalImageSource}"
RUN mkdir -p /data/backups
CMD ["node", "apps/api/dist/server.js"]
`, { mode: 0o600 });
  await run("docker", ["build", "--provenance=false", "--file", recipe, "--iidfile", iid, destination], { inherit: true });
  if (digestGitBuildContext(destination).digest !== source.contextDigest) throw new Error(`Source changed during ${releaseTag} build`);
  const id = (await readFile(iid, "utf8")).trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error(`Invalid fixture image ID for ${releaseTag}`);
  return { source, version, releaseTag, id, reference };
}

export async function verifyUpgradeFixture(image, run) {
  const { stdout } = await run("docker", ["image", "inspect", image.reference, "--format", "{{json .}}"]);
  const details = JSON.parse(stdout);
  const labels = details.Config?.Labels ?? {};
  const repository = image.reference.slice(0, image.reference.lastIndexOf(":"));
  image.repoDigest = details.RepoDigests?.find((value) => value.startsWith(`${repository}@sha256:`));
  if (!image.repoDigest || details.Id !== image.id || labels["org.opencontainers.image.title"] !== "ComposeBastion"
      || labels["org.opencontainers.image.source"] !== historicalImageSource
      || labels["org.opencontainers.image.version"] !== image.version
      || labels["org.opencontainers.image.revision"] !== image.source.commitSha) {
    throw new Error(`Local registry image does not match ${image.releaseTag} source evidence`);
  }
  image.imageSource = labels["org.opencontainers.image.source"];
}
