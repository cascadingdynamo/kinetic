// Compare package bytes across a release build and its independent smoke tests.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import config from "../../apps/desktop/electron-builder.config.cjs";
import { PACKAGES } from "./verify.mjs";
import { buildVersion, checkVersion, windowsFileVersion } from "./version.mjs";

const releases = [
  {
    build: "primary",
    smoke: { windows: "win32", "ubuntu-22.04": "linux", "ubuntu-24.04": "linux" },
    packages: PACKAGES.map(({ name, target }) => ({
      name,
      platform: target === "win" ? "win32" : target,
      arch: "x64",
    })),
  },
  {
    build: "mac",
    smoke: { macos: "darwin" },
    packages: [
      {
        name: config.dmg.artifactName
          .replace(/\$\{version\}/, "<v>")
          .replace(/\$\{arch\}/, "arm64"),
        platform: "darwin",
        arch: "arm64",
      },
    ],
  },
];

function expectedPackages({ tag, commit }, job, run) {
  const version = typeof tag === "string" && tag.startsWith("v") ? tag.slice(1) : "";
  if (run !== undefined) {
    const [next] = version.split("-");
    if (!next || !run || buildVersion({ kind: "build", next, latest: null, run }) !== version)
      throw new Error("Expected a numbered build for this run");
  } else if (!version || checkVersion(version, { kind: "release", next: version, latest: null })) {
    throw new Error("Expected a stable release tag");
  }
  windowsFileVersion(version);
  if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit) || /^0+$/.test(commit))
    throw new Error("Expected the full tested commit");
  const release =
    typeof job === "string" && releases.find((r) => r.build === job || Object.hasOwn(r.smoke, job));
  if (!release) throw new Error("Unknown release job");
  return release.packages
    .filter((p) => job === release.build || p.platform === release.smoke[job])
    .map((p) => ({ ...p, name: p.name.replace("<v>", version) }));
}

async function measure(dir, asset) {
  const file = await open(join(dir, asset.name), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (!before.isFile() || !before.size) throw new Error(`Expected a package in ${asset.name}`);
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, end: before.size - 1 })) {
      hash.update(chunk);
      bytes += chunk.length;
    }
    const after = await file.stat();
    if (bytes !== before.size || bytes !== after.size || before.ctimeMs !== after.ctimeMs)
      throw new Error(`${asset.name} changed while reading it`);
    return { ...asset, bytes, sha256: hash.digest("hex") };
  } finally {
    await file.close();
  }
}

/** A run number measures dry builds only. releaseManifest always requires a stable tag. */
export async function measurePackages(dir, { tag, commit }, job, run) {
  const expected = expectedPackages({ tag, commit }, job, run);
  // Ignore electron-builder's metadata and unpacked trees. Never open a name from a report.
  const entries = (await readdir(dir, { withFileTypes: true })).filter(
    (e) => !e.isDirectory() && !/\.(ya?ml|blockmap)$/.test(e.name),
  );
  if (
    entries.length !== expected.length ||
    entries.some((e) => !e.isFile() || !expected.some((p) => p.name === e.name))
  )
    throw new Error(`Missing or unexpected package for ${job}`);
  const packages = [];
  for (const asset of expected) packages.push(await measure(dir, asset));
  return { job, tag, commit, packages };
}

/** Return an unsigned record only if every job saw the exact packages it was meant to test. */
export function releaseManifest({ tag, commit }, build, observations) {
  const release = releases.find((r) => r.build === build);
  if (
    !release ||
    !Array.isArray(observations) ||
    observations.length !== 1 + Object.keys(release.smoke).length
  )
    throw new Error("Expected one build and one observation for every smoke test");
  const built = observations.find((o) => o?.job === build);
  const packages = expectedPackages({ tag, commit }, build).map((asset, i) => {
    const { bytes, sha256 } = built?.packages?.[i] ?? {};
    if (
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      typeof sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(sha256)
    )
      throw new Error(`Missing or invalid build measurement for ${asset.name}`);
    return { ...asset, bytes, sha256 };
  });
  const check = (job, assets) => {
    const observed = observations.find((o) => o?.job === job);
    if (!isDeepStrictEqual(observed, { job, tag, commit, packages: assets }))
      throw new Error(`Missing or inconsistent package evidence for ${job}`);
  };
  check(build, packages);
  for (const [job, platform] of Object.entries(release.smoke))
    check(
      job,
      packages.filter((p) => p.platform === platform),
    );
  return { tag, commit, packages };
}
