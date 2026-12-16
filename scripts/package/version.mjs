// The one place that chooses a package's version (docs/VERSIONING.md "Build versions"):
// - a release (the release workflow's `package` job, and the Mac workflow for the release it
//   adds a file to) is the plain computed next version, X.Y.Z;
// - every other build is <next>-<N>, N a plain integer: the GitHub run number in the dry run,
//   0 for a local `npm run package`.
// "next" is what `npm run version:next` prints (scripts/next-version.sh), so it is greater than
// the latest tag. Versions never carry words ("dev", "test", "pre", ...).
import { execFileSync } from "node:child_process";

const NUM = "(0|[1-9]\\d*)";
const CORE = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}$`);
const BUILD_SUFFIX = new RegExp(`^-${NUM}$`);

/** [major, minor, patch] of a plain X.Y.Z, or null. */
function core(v) {
  const m = CORE.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function greater(a, b) {
  const x = core(a);
  const y = core(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The X.Y.Z a build carries: the next version, or with nothing releasable the next patch. */
function base(next, latest) {
  if (next !== "none") {
    if (!core(next)) throw new Error(`"${next}" from version:next is not a version (x.y.z)`);
    return next;
  }
  if (latest === null) return "0.1.0";
  const [a, b, c] = core(latest);
  return `${a}.${b}.${c + 1}`;
}

/** Splits a version into X.Y.Z and the rest, or explains why it is not a version. */
function split(v, what) {
  const m = /^(\d+\.\d+\.\d+)(.*)$/.exec(v);
  if (!m || !core(m[1])) return { error: `"${v}" is not a ${what} version` };
  if (/[A-Za-z]/.test(m[2])) return { error: `"${v}": versions carry no words, only numbers` };
  return { core: m[1], rest: m[2] };
}

/**
 * Why `version` does not fit `kind` ("release" or "build") given the computed `next` and the
 * `latest` tag (without "v", null without tags), or null when it fits.
 */
export function checkVersion(version, { kind, next, latest }) {
  if (kind !== "release" && kind !== "build") return `unknown kind "${kind}" (release or build)`;
  if (kind === "release" && next === "none") return "nothing to release (version:next is none)";
  const want = kind === "release" ? next : base(next, latest);
  if (latest !== null && !greater(want, latest)) {
    return `${want} is not greater than the latest tag v${latest}`;
  }
  const s = split(version, kind === "release" ? "release" : "build");
  if (s.error) return s.error;
  if (kind === "release") {
    return s.rest === "" && s.core === want ? null : `"${version}": a release must be ${want}`;
  }
  if (s.rest !== "" && !BUILD_SUFFIX.test(s.rest)) return `"${version}" is not a build version`;
  if (s.rest === "" || s.core !== want) return `"${version}": a build must be ${want}-<number>`;
  return null;
}

/**
 * The version to package. `given` (from --version) is checked against the rule; without it a
 * release is `next` and a build is `<next>-<run>` (run defaults to 0).
 */
export function buildVersion({ kind, next, latest, run, given }) {
  if (kind !== "release" && kind !== "build") {
    throw new Error(`unknown kind "${kind}" (release or build)`);
  }
  let version = given;
  if (version === undefined) {
    if (kind === "release") version = next;
    else {
      const n = run ?? "0";
      if (!new RegExp(`^${NUM}$`).test(n)) throw new Error(`"${n}" is not a run number`);
      version = `${base(next, latest)}-${n}`;
    }
  }
  const problem = checkVersion(version, { kind, next, latest });
  if (problem) throw new Error(problem);
  return version;
}

/**
 * Why this environment is not a job that builds a release, or null when it is: the release
 * workflow's `package` job (CI passed on main, then .github/workflows/release.yml ran on
 * workflow_run), or release-mac.yml, started for a published release (workflow_dispatch). Anyone
 * can set these variables, so this only stops an accidental `--release`, the way the commit hooks
 * guard versioning.
 */
export function releaseJobProblem(env) {
  const missing = [];
  if (env.GITHUB_ACTIONS !== "true") missing.push("GITHUB_ACTIONS is not true");
  // GITHUB_WORKFLOW_REF is <owner>/<repo>/<workflow path>@<ref>.
  const workflow = /^[^/]+\/[^/]+\/\.github\/workflows\/(release|release-mac)\.yml@/.exec(
    env.GITHUB_WORKFLOW_REF ?? "",
  )?.[1];
  // The release workflow runs when CI completes on main (workflow_run), never on the push itself.
  const mac = workflow === "release-mac";
  const event = mac ? "workflow_dispatch" : "workflow_run";
  if (env.GITHUB_EVENT_NAME !== event) missing.push(`GITHUB_EVENT_NAME is not ${event}`);
  if (env.GITHUB_REF !== "refs/heads/main") missing.push("GITHUB_REF is not refs/heads/main");
  if (!workflow) {
    missing.push(
      "GITHUB_WORKFLOW_REF does not name .github/workflows/release.yml or release-mac.yml",
    );
  }
  if (missing.length === 0) return null;
  const job = mac
    ? "the Mac workflow's build job (release-mac.yml, started on main for a release)"
    : "the release workflow's package job (after CI passed on main)";
  return (
    `--release is for only ${job}, and here ` +
    `${missing.join(", ")}. A local build gets X.Y.Z-0: run npm run package without --release.`
  );
}

/**
 * The flags of `npm run package` that choose the version: --release, --run <N>, --version <v>.
 * `--release` is refused outside the release workflow's package job (`env`, see
 * releaseJobProblem). `--run` and `--version` both choose the number, so only one is taken.
 */
export function packageArgs(args, env = process.env) {
  const value = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    const v = args[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    return v;
  };
  const out = { kind: args.includes("--release") ? "release" : "build" };
  const run = value("--run");
  const given = value("--version");
  if (run !== undefined) {
    if (out.kind === "release") throw new Error("--run is for builds; a release has no number");
    if (given !== undefined) {
      throw new Error(
        "--run and --version both choose the build number: give one, not both " +
          "(--version 0.6.0-7 already carries its number)",
      );
    }
    out.run = run;
  }
  if (out.kind === "release") {
    const problem = releaseJobProblem(env);
    if (problem) throw new Error(problem);
  }
  if (given !== undefined) out.given = given;
  return out;
}

/**
 * Windows file versions are four numbers: X.Y.Z-N becomes X.Y.Z.N, a release X.Y.Z.0. Each is
 * 16-bit, and makensis wraps a larger one silently (65536 becomes 0), so that is refused.
 */
export function windowsFileVersion(version) {
  const [c, n] = version.split("-");
  const parts = [...c.split("."), n ?? "0"];
  for (const p of parts) {
    if (Number(p) > 65535) {
      throw new Error(`"${version}": a Windows file version has no part above 65535 (${p})`);
    }
  }
  return parts.join(".");
}

/** `next` (as version:next prints it) and the latest tag without "v" (null without tags). */
export function gitVersions(repo) {
  const opts = { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] };
  const next = execFileSync("bash", ["scripts/next-version.sh"], opts).trim();
  let latest = null;
  try {
    const tag = execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
      ...opts,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    latest = tag.replace(/^v/, "");
  } catch {
    latest = null;
  }
  if (latest !== null && !core(latest)) throw new Error(`the latest tag v${latest} is not x.y.z`);
  return { next, latest };
}
