// Run the workflow entry point with local package bytes and an in-memory GitHub release.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import * as evidence from "../package/release-evidence.mjs";

type Env = Record<string, string>;
const run = evidence.run as (
  args: string[],
  env: Env,
  gh: (...args: string[]) => string,
  checkArchive?: (file: string) => void,
) => Promise<void>;
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const asset = (name: string, data: Buffer | string) => ({
  name,
  size: data.length,
  digest: `sha256:${sha(data)}`,
  state: "uploaded",
});
const commit = "a".repeat(40);
const tag = "v1.2.3";
const win = "Kinetic-1.2.3-windows-x64-setup.exe";
const linux = ["Kinetic-1.2.3-linux-x64.AppImage", "kinetic_1.2.3_amd64.deb"];
const dmg = "Kinetic-1.2.3-mac-arm64.dmg";
const source = "Kinetic-1.2.3-aac-encoder-source.tar.gz";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(build = "primary", afterUpload?: (files: ReturnType<typeof asset>[]) => void) {
  const mac = build === "mac";
  const dir = mkdtempSync(join(tmpdir(), "kinetic-proof-"));
  dirs.push(dir);
  const env: Env = {
    TAG: tag,
    COMMIT: commit,
    GH_REPO: "owner/repo",
    RUNNER_TEMP: dir,
    GITHUB_OUTPUT: join(dir, "outputs"),
    GITHUB_ACTIONS: "true",
    GITHUB_WORKFLOW_REF: `owner/repo/.github/workflows/${mac ? "release-mac" : "release"}.yml@refs/heads/main`,
    GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: mac ? "workflow_dispatch" : "workflow_run",
    GITHUB_RUN_NUMBER: "37",
    BUNDLE: join(dir, "bundle"),
  };
  const release = {
    id: 27,
    draft: !mac,
    prerelease: false,
    tag_name: tag,
    target_commitish: commit,
    assets: [win, ...linux, "latest.yml", "latest-linux.yml", source].map((name) =>
      asset(name, name),
    ),
  };
  if (!mac) env.RELEASE_ID = String(release.id);
  const ref = { ref: `refs/tags/${tag}`, object: { type: "commit", sha: commit } };
  const refs = mac ? [ref] : [];
  // the release's commit has the script that makes the sound encoder's source
  const scripts = [{ name: "aac-source.mjs" }];
  const uploads: string[] = [];
  const gh = (...args: string[]) => {
    if (args[0] === "api") {
      switch (args[1]) {
        case `repos/owner/repo/git/matching-refs/tags/${tag}`:
          return JSON.stringify(refs);
        case `repos/owner/repo/contents/scripts/package?ref=${commit}`:
          return JSON.stringify(scripts);
        case "repos/owner/repo/releases/27":
          return JSON.stringify(release);
        case `repos/owner/repo/releases/tags/${tag}`:
          if (mac) return JSON.stringify(release);
      }
    }
    if (args.join(" ") === `release download ${tag} --dir ${dir} --pattern ${source}`) {
      writeFileSync(join(dir, source), source);
      return "";
    }
    if (args[0] === "release" && args[1] === "upload" && args[2] === tag) {
      for (const file of args.slice(3)) {
        uploads.push(basename(file));
        release.assets.push(asset(basename(file), readFileSync(file)));
      }
      afterUpload?.(release.assets);
      return "";
    }
    throw new Error(`Unexpected gh arguments ${args.join(" ")}`);
  };
  const folder = (name: string, files: string[]) => {
    const path = join(dir, name);
    mkdirSync(path);
    for (const file of files) writeFileSync(join(path, file), file);
    return path;
  };
  const output = (key: string) => {
    const line = readFileSync(join(dir, "outputs"), "utf8")
      .split("\n")
      .find((l) => l.startsWith(`${key}=`));
    if (!line) throw new Error(`Missing output ${key}`);
    return line.slice(key.length + 1);
  };
  const observe = async (job: string, path: string) => {
    await run(["observe", job, path], env, () => {
      throw new Error("Observation called GitHub");
    });
    return output(job.replaceAll(/[-.]/g, ""));
  };
  const measure = async () => {
    const built = folder("out", mac ? [dmg] : [win, ...linux]);
    env.BUILD = await observe(build, built);
    if (mac) {
      env.MACOS = await observe("macos", built);
      folder("pkg", [dmg]);
    } else {
      env.WINDOWS = await observe("windows", folder("windows", [win]));
      for (const job of ["ubuntu-22.04", "ubuntu-24.04"])
        env[job.replaceAll(/[-.]/g, "").toUpperCase()] = await observe(job, folder(job, linux));
    }
  };
  // the archive's own check: aac-source.test.ts
  const checkArchive = vi.fn((file: string) => {
    if (readFileSync(file, "utf8") !== source) throw new Error("not the source");
  });
  const stage = (step: string) => {
    if (step === "prepare") rmSync(join(dir, source), { force: true });
    return run([step, build], env, gh, checkArchive);
  };
  const bundle = () => {
    const manifest = output("manifest");
    const subject = [{ name: basename(manifest), digest: { sha256: sha(readFileSync(manifest)) } }];
    const payload = Buffer.from(JSON.stringify({ subject })).toString("base64");
    writeFileSync(join(dir, "bundle"), JSON.stringify({ dsseEnvelope: { payload } }));
    return manifest;
  };
  return {
    dir,
    env,
    release,
    refs,
    ref,
    scripts,
    uploads,
    folder,
    observe,
    measure,
    stage,
    bundle,
    output,
    checkArchive,
  };
}

it("publishes only the measured primary manifest and the action's matching bundle", async () => {
  const f = fixture();
  await f.measure();
  await f.stage("prepare");
  expect(f.uploads).toEqual([]);
  const manifest = f.bundle();
  expect(JSON.parse(readFileSync(manifest, "utf8"))).toMatchObject({
    tag,
    commit,
    packages: [win, ...linux].map((name) => ({ name, bytes: name.length, sha256: sha(name) })),
  });
  await f.stage("finish");
  expect(f.uploads).toEqual(["Kinetic-release.json", "Kinetic-release.sigstore.json"]);
});

it("publishes nothing without the sound encoder's source, or with another", async () => {
  const f = fixture();
  await f.measure();
  const at = f.release.assets.findIndex((a) => a.name === source);
  const [real] = f.release.assets.splice(at, 1);
  await expect(f.stage("prepare")).rejects.toThrow(`Missing asset: ${source}`);
  // GitHub holds other bytes than those checked
  f.release.assets.push(asset(source, "another"));
  await expect(f.stage("prepare")).rejects.toThrow("Unexpected release asset");
  f.release.assets.splice(-1, 1, real as ReturnType<typeof asset>);
  f.checkArchive.mockImplementationOnce(() => {
    throw new Error("not the source");
  });
  await expect(f.stage("prepare")).rejects.toThrow("not the source");
  expect(() => f.output("manifest")).toThrow();
  await f.stage("prepare");
  f.bundle();
  // gone or replaced after the check
  f.release.assets.pop();
  await expect(f.stage("finish")).rejects.toThrow(`Missing asset: ${source}`);
  f.release.assets.push(asset(source, "another"));
  await expect(f.stage("finish")).rejects.toThrow("Unexpected release asset");
  expect(f.uploads).toEqual([]);
});

it("refuses a different download before smoke, including numbered dry builds", async () => {
  for (const dry of [false, true]) {
    const f = fixture();
    const files = [win, ...linux].map((file) => (dry ? file.replace("1.2.3", "1.2.3-37") : file));
    if (dry) {
      f.env.TAG = "";
      f.env.GITHUB_EVENT_NAME = "workflow_dispatch";
      writeFileSync(join(f.folder("app", []), "package.json"), '{"version":"1.2.3-37"}');
    }
    f.env.BUILD = await f.observe("primary", f.folder("out", files));
    const downloaded = f.folder("pkg", dry ? files : [win]);
    const job = dry ? "primary" : "windows";
    await f.observe(job, downloaded);
    writeFileSync(join(downloaded, files[0] ?? ""), "x".repeat(files[0]?.length ?? 0));
    await expect(f.observe(job, downloaded)).rejects.toThrow();
    if (dry) await expect(f.stage("prepare")).rejects.toThrow();
    expect(f.uploads).toEqual([]);
  }
});

it("stops before smoking a package when the build observation is unavailable", async () => {
  const f = fixture();
  const dir = f.folder("windows", [win]);
  for (const value of ["", "null", "false"]) {
    f.env.BUILD = value;
    await expect(f.observe("windows", dir)).rejects.toThrow();
  }
});

it("measures both sides of a dry Mac smoke without allowing release evidence", async () => {
  const f = fixture("mac");
  const name = dmg.replace("1.2.3", "1.2.3-37");
  const dir = f.folder("out", [name]);
  writeFileSync(join(f.folder("app", []), "package.json"), '{"version":"1.2.3-37"}');
  f.env.TAG = "";
  f.env.GITHUB_RUN_NUMBER = "38";
  await expect(f.observe("mac", dir)).rejects.toThrow();
  f.env.GITHUB_RUN_NUMBER = "37";
  f.env.BUILD = await f.observe("mac", dir);
  f.env.MACOS = await f.observe("macos", dir);
  f.env.TAG = "v1.2.3-37";
  await expect(f.stage("claim")).rejects.toThrow();
  f.env.TAG = "";
  writeFileSync(join(dir, name), "changed");
  await expect(f.observe("macos", dir)).rejects.toThrow();
  expect(f.uploads).toEqual([]);
});

it("checks the final uploaded files before the workflow can publish", async () => {
  for (const name of [
    win,
    source,
    "Kinetic-release.json",
    "Kinetic-release.sigstore.json",
    "extra.exe",
  ]) {
    const f = fixture("primary", (files) => {
      if (!files.some((a) => a.name === "Kinetic-release.sigstore.json")) return;
      const replaced = files.find((a) => a.name === name);
      if (replaced) replaced.digest = "";
      else files.push(asset(name, "extra"));
    });
    await f.measure();
    await f.stage("prepare");
    f.bundle();
    await expect(f.stage("finish"), name).rejects.toThrow();
  }
});

it("checks both the draft identity and its actual assets before and after attesting", async () => {
  for (const when of ["prepare", "finish"]) {
    const f = fixture();
    await f.measure();
    if (when === "finish") {
      await f.stage("prepare");
      f.bundle();
    }
    const { release, env, refs } = f;
    const snapshot = structuredClone(release);
    const restore = { ...env };
    for (const change of [
      () => {
        release.id++;
      },
      () => {
        release.target_commitish = "b".repeat(40);
      },
      () => {
        release.tag_name = "v1.2.4";
      },
      () => {
        release.draft = false;
      },
      () => {
        release.prerelease = true;
      },
      () => refs.push(f.ref),
      () => release.assets.shift(),
      () => release.assets.push(asset(win, win)),
      () => release.assets.push(asset("different.exe", "x")),
      () => Object.assign(release.assets[0] ?? {}, { digest: `sha256:${sha("x")}` }),
      () => Object.assign(release.assets[0] ?? {}, { size: 9 }),
      () => Object.assign(release.assets[0] ?? {}, { state: "starter" }),
      () => {
        env.GITHUB_REF = "refs/heads/other";
      },
      () => {
        env.GITHUB_EVENT_NAME = "pull_request";
      },
      () => {
        env.UBUNTU2204 = env.UBUNTU2404 ?? "";
      },
    ]) {
      change();
      await expect(f.stage(when), String(change)).rejects.toThrow();
      expect(f.uploads).toEqual([]);
      Object.assign(release, structuredClone(snapshot));
      Object.assign(env, restore);
      refs.length = 0;
    }
  }
});

it("rejects a changed manifest and an unrelated action bundle before uploading", async () => {
  for (const changed of ["manifest", "bundle"]) {
    const f = fixture();
    await f.measure();
    await f.stage("prepare");
    const manifest = f.bundle();
    writeFileSync(changed === "manifest" ? manifest : join(f.dir, "bundle"), "{}");
    await expect(f.stage("finish")).rejects.toThrow();
    expect(f.uploads).toEqual([]);
  }
});

it("binds a delayed Mac build to the published commit and checks the DMG before signing", async () => {
  const f = fixture("mac");
  await f.measure();
  await f.stage("claim");
  expect(f.output("upload")).toBe("true");
  f.env.RELEASE_ID = f.output("release");
  await expect(f.stage("prepare")).rejects.toThrow();
  f.release.assets.push(asset(dmg, dmg));
  await f.stage("prepare");
  f.bundle();
  f.ref.object.sha = "b".repeat(40);
  await expect(f.stage("finish")).rejects.toThrow();
  expect(f.uploads).toEqual([]);
  f.ref.object.sha = commit;
  await f.stage("finish");
  expect(f.uploads).toEqual(["Kinetic-mac.json", "Kinetic-mac.sigstore.json"]);
});

it("adds no Mac app to a release that lacks the sound encoder's source, unless it is older", async () => {
  const f = fixture("mac");
  await f.measure();
  f.release.assets = f.release.assets.filter((a) => a.name !== source);
  await expect(f.stage("claim")).rejects.toThrow(`Missing asset: ${source}`);
  expect(() => f.output("upload")).toThrow();
  // a release from before the encoder never had one
  f.scripts.length = 0;
  await f.stage("claim");
  expect(f.output("upload")).toBe("true");
});

it("never replaces an existing Mac download or pairs it with another build's proof", async () => {
  for (const changed of ["local", "remote", "proof", "none"]) {
    const f = fixture("mac");
    await f.measure();
    f.release.assets.push(asset(dmg, changed === "remote" ? "another" : dmg));
    if (changed === "local") writeFileSync(join(f.dir, "pkg", dmg), "another");
    if (changed === "proof") f.release.assets.push(asset("Kinetic-mac.sigstore.json", "another"));
    if (changed === "none") {
      await f.stage("claim");
      expect(f.output("upload")).toBe("false");
    } else await expect(f.stage("claim")).rejects.toThrow();
    expect(f.uploads).toEqual([]);
  }
});

it("can finish a Mac upload interrupted between the manifest and its bundle", async () => {
  const f = fixture("mac");
  await f.measure();
  const { packages } = JSON.parse(f.env.BUILD ?? "");
  const data = Buffer.from(`${JSON.stringify({ tag, commit, packages })}\n`);
  f.release.assets.push(asset(dmg, dmg), asset("Kinetic-mac.json", data));
  await f.stage("claim");
  expect(f.output("upload")).toBe("false");
  f.env.RELEASE_ID = f.output("release");
  await f.stage("prepare");
  f.bundle();
  await f.stage("finish");
  expect(f.uploads).toEqual(["Kinetic-mac.sigstore.json"]);
});
