// The one place that chooses a package's version (docs/VERSIONING.md "Build versions"):
// - a release (the release workflow's `package` job) is the plain computed next version, X.Y.Z;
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

/** The flags of `npm run package` that choose the version: --release, --run <N>, --version <v>. */
export function packageArgs(args) {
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
    out.run = run;
  }
  if (given !== undefined) out.given = given;
  return out;
}

/** Windows file versions are four numbers: X.Y.Z-N becomes X.Y.Z.N, a release X.Y.Z.0. */
export function windowsFileVersion(version) {
  const [c, n] = version.split("-");
  return `${c}.${n ?? "0"}`;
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
