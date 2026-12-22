// The release workflows pass small JSON observations as job outputs. Only the final jobs
// may turn them into a manifest, attest it and add its proof to the checked release.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isMain } from "../is-main.mjs";
import { checkSource, sourceName } from "./aac-source.mjs";
import { measurePackages, releaseManifest } from "./release-manifest.mjs";
import { releaseJobProblem } from "./version.mjs";

const output = (env, key, value) => appendFile(env.GITHUB_OUTPUT, `${key}=${value}\n`);

async function observe(job, dir, env) {
  const build = env.BUILD === undefined ? undefined : JSON.parse(env.BUILD);
  if (!build && (env.BUILD !== undefined || (job !== "primary" && job !== "mac")))
    throw new Error("Missing build observation");
  let tag = env.TAG;
  let run;
  if (!tag) {
    // Both dry smoke jobs receive the entire primary artifact. A numbered version from
    // staging must match the current run and can never pass releaseManifest.
    run = env.GITHUB_RUN_NUMBER;
    if (!run) throw new Error("Expected a dry run number");
    tag = build
      ? build.tag
      : `v${JSON.parse(await readFile(join(dir, "../app/package.json"), "utf8")).version}`;
  }
  const commit = env.COMMIT;
  const report = await measurePackages(dir, { tag, commit }, job, run);
  if (
    build &&
    (build.tag !== tag ||
      build.commit !== commit ||
      report.packages.some((p) => !build.packages.some((b) => isDeepStrictEqual(p, b))))
  )
    throw new Error("Downloaded package does not match the build");
  // Matrix jobs must set distinct outputs, regardless of their completion order.
  await output(env, job.replaceAll(/[-.]/g, ""), JSON.stringify(report));
}

function file(name, data) {
  return { name, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

function matches(assets, expected) {
  const found = assets.filter((a) => a.name === expected.name);
  if (!found.length) return false;
  const [asset] = found;
  if (
    found.length !== 1 ||
    asset.state !== "uploaded" ||
    asset.size !== expected.bytes ||
    asset.digest !== `sha256:${expected.sha256}`
  )
    throw new Error(`Unexpected release asset: ${expected.name}`);
  return true;
}

// GitHub creates the primary tag when the draft is published. A tag already there could
// override the draft's target. The Mac build must still resolve to that published commit.
function checkedRelease(gh, env, manifest, mac, claim) {
  const base = `repos/${env.GH_REPO}`;
  const { tag, commit, packages } = manifest;
  if (!claim && !/^[1-9]\d*$/.test(env.RELEASE_ID)) throw new Error("Missing release ID");
  const id = claim ? `tags/${tag}` : env.RELEASE_ID;
  const release = JSON.parse(gh("api", `${base}/releases/${id}`));
  if (
    !Number.isSafeInteger(release.id) ||
    release.id <= 0 ||
    (!claim && String(release.id) !== env.RELEASE_ID) ||
    release.tag_name !== tag ||
    release.target_commitish !== commit ||
    release.draft !== !mac ||
    release.prerelease !== false
  )
    throw new Error("Release does not match the tested commit and tag");
  const refs = JSON.parse(gh("api", `${base}/git/matching-refs/tags/${tag}`)).filter(
    (r) => r.ref === `refs/tags/${tag}`,
  );
  if (
    mac
      ? refs.length !== 1 || refs[0].object.type !== "commit" || refs[0].object.sha !== commit
      : refs.length
  )
    throw new Error("Unexpected release tag");
  for (const p of packages) {
    if (!matches(release.assets, p) && !claim) throw new Error(`Missing asset: ${p.name}`);
  }
  return release;
}

// The action emits a Sigstore bundle. Check its subject before pairing files. Consumers
// still need to verify the signature, issuer and workflow with their own trust roots.
function checkBundle(data, manifest) {
  const { payload } = JSON.parse(data).dsseEnvelope;
  const { subject } = JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
  if (!isDeepStrictEqual(subject, [{ name: manifest.name, digest: { sha256: manifest.sha256 } }]))
    throw new Error("Attestation does not describe this manifest");
}

/** `checkArchive` replaces the check of the sound encoder's source (tests only). */
export async function run([step, job, dir], env, gh, checkArchive = checkSource) {
  if (step === "observe") return observe(job, dir, env);
  const mac = job === "mac";
  const claim = step === "claim" && mac;
  const workflow = mac ? "release-mac" : "release";
  if (
    (!mac && job !== "primary") ||
    (!claim && step !== "prepare" && step !== "finish") ||
    releaseJobProblem(env) ||
    env.GITHUB_WORKFLOW_REF !== `${env.GH_REPO}/.github/workflows/${workflow}.yml@refs/heads/main`
  )
    throw new Error("Expected a real release workflow on main");

  const smoke = mac ? [env.MACOS] : [env.WINDOWS, env.UBUNTU2204, env.UBUNTU2404];
  const reports = [env.BUILD, ...smoke].map((value) => JSON.parse(value));
  const identity = { tag: env.TAG, commit: env.COMMIT };
  const manifest = releaseManifest(identity, job, reports);
  const stem = mac ? "Kinetic-mac" : "Kinetic-release";
  const data = Buffer.from(`${JSON.stringify(manifest)}\n`);
  const record = file(`${stem}.json`, data);
  const bundleName = `${stem}.sigstore.json`;
  const path = join(env.RUNNER_TEMP, record.name);
  const release = checkedRelease(gh, env, manifest, mac, claim);
  const { assets } = release;
  // The source of the sound encoder in every package: the draft must hold it (aac-source.mjs).
  const source = sourceName(manifest.tag.slice(1));
  const sourcePath = join(env.RUNNER_TEMP, source);
  const checkedSource = async (found) => {
    if (!matches(found, file(source, await readFile(sourcePath))))
      throw new Error(`Missing asset: ${source}`);
  };
  const allowed = [
    ...manifest.packages.map((p) => p.name),
    source,
    "latest.yml",
    "latest-linux.yml",
    record.name,
  ];
  if (assets.some((a) => (mac ? a.name === bundleName : !allowed.includes(a.name))))
    throw new Error("Unexpected asset or existing proof on this release");
  const hasRecord = matches(assets, record);
  if (claim) {
    // Its Mac app has the encoder too. A release from before it has no script that makes a source.
    const at = `contents/scripts/package?ref=${manifest.commit}`;
    const scripts = JSON.parse(gh("api", `repos/${env.GH_REPO}/${at}`));
    if (scripts.some((s) => s.name === "aac-source.mjs") && !assets.some((a) => a.name === source))
      throw new Error(`Missing asset: ${source}`);
    // The tagged checkout never runs here. Re-read only the expected DMG from the artifact.
    const downloaded = await measurePackages(join(env.RUNNER_TEMP, "pkg"), identity, "mac");
    if (!isDeepStrictEqual(downloaded, reports[0])) throw new Error("Changed Mac artifact");
    await output(env, "release", release.id);
    await output(env, "upload", !matches(assets, manifest.packages[0]));
    return;
  }
  if (step === "prepare") {
    if (!mac) {
      if (!assets.some((a) => a.name === source)) throw new Error(`Missing asset: ${source}`);
      gh("release", "download", manifest.tag, "--dir", env.RUNNER_TEMP, "--pattern", source);
      await checkedSource(assets);
      checkArchive(sourcePath);
    }
    await writeFile(path, data, { flag: "wx" });
    await output(env, "manifest", path);
    return;
  }

  if (!mac) await checkedSource(assets);
  if (!data.equals(await readFile(path))) throw new Error("Manifest changed during attestation");
  const bundle = await readFile(env.BUNDLE);
  checkBundle(bundle, record);
  const bundlePath = join(env.RUNNER_TEMP, bundleName);
  await writeFile(bundlePath, bundle, { flag: "wx" });
  // No replacement. If an earlier attempt uploaded the identical manifest, finish its pair.
  if (!hasRecord) gh("release", "upload", manifest.tag, path);
  gh("release", "upload", manifest.tag, bundlePath);
  const final = checkedRelease(gh, env, manifest, mac, false);
  if (!mac) await checkedSource(final.assets);
  if (
    (!mac && final.assets.some((a) => a.name !== bundleName && !allowed.includes(a.name))) ||
    !matches(final.assets, record) ||
    !matches(final.assets, file(bundleName, bundle))
  )
    throw new Error("Incomplete release proof");
}

if (isMain(import.meta.url)) {
  await run(process.argv.slice(2), process.env, (...args) =>
    execFileSync("gh", args, { encoding: "utf8" }),
  );
}
