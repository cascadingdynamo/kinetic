// Who is using apps/desktop/dist: an integration run claims it for the whole run, so a rebuild
// (build.mjs) refuses while the run's launches read it, and the run fails loudly if dist changes
// anyway. Why (issue #26): on 2026-12-03 every launch of a full check failed for two minutes with
// "the shell never mounted" while something else rebuilt the same dist.
// Guide: docs/guide/parallel-work.md (Heavy jobs take turns).
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

/** build.mjs's exit code when a run's claim refuses it (as heavy-lock's GAVE_UP: try again later). */
export const IN_USE_EXIT = 75;

const CLAIM = /^\.in-use-(\d+)\.json$/;
const claimPath = (desktopDir, pid) => join(desktopDir, "dist", `.in-use-${pid}.json`);

/** Is process `pid` running? */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/** Claims dist for the run `pid` (default: this process); `token` lets that run's own build in. */
export function claimDist(desktopDir, token, pid = process.pid) {
  const claim = {
    pid,
    token,
    checkout: resolve(desktopDir, "..", ".."),
    since: new Date().toISOString(),
  };
  mkdirSync(join(desktopDir, "dist"), { recursive: true });
  writeFileSync(claimPath(desktopDir, pid), `${JSON.stringify(claim)}\n`);
}

export function releaseDist(desktopDir, pid = process.pid) {
  rmSync(claimPath(desktopDir, pid), { force: true });
}

/** A claim this old is stale whatever holds its pid: no integration run takes 6 hours. */
const MAX_CLAIM_MS = 6 * 3600_000;

/**
 * When process `pid` started (ms since the epoch), from /proc (Linux); null where that can't be
 * read. /proc/stat's btime has whole seconds, so it can be up to a second late.
 */
export function procStartMs(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
    const btime = Number(/^btime (\d+)$/m.exec(readFileSync("/proc/stat", "utf8"))?.[1]);
    if (!Number.isFinite(ticks) || !Number.isFinite(btime)) return null;
    // USER_HZ is 100 on every Linux Kinetic runs on
    return btime * 1000 + ticks * 10;
  } catch {
    return null;
  }
}

/**
 * The live claims on dist. A claim is stale, and removed, when its process is gone, when its pid
 * now belongs to a process started after the claim was written (the pid was reused), or when it
 * is older than 6 hours.
 */
export function distUsers(desktopDir, alive = pidAlive, startedAt = procStartMs, now = Date.now()) {
  const dir = join(desktopDir, "dist");
  if (!existsSync(dir)) return [];
  const users = [];
  for (const name of readdirSync(dir)) {
    const m = CLAIM.exec(name);
    if (!m) continue;
    const file = join(dir, name);
    let claim;
    try {
      claim = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    const pid = Number(m[1]);
    const since = Date.parse(claim.since);
    const started = alive(pid) ? startedAt(pid) : undefined;
    const live =
      started !== undefined &&
      !(started !== null && Number.isFinite(since) && started > since + 2000) &&
      !(Number.isFinite(since) && now - since > MAX_CLAIM_MS);
    if (live) users.push({ ...claim, file });
    else rmSync(file, { force: true });
  }
  return users;
}

/**
 * Why a build must not run now (null: it may): another integration run is using this dist. The
 * run's own build carries its token in KINETIC_DIST_TOKEN.
 */
export function buildRefusal(desktopDir, env = process.env, alive = pidAlive) {
  const others = distUsers(desktopDir, alive).filter((u) => u.token !== env.KINETIC_DIST_TOKEN);
  if (others.length === 0) return null;
  const who = others.map((u) => `pid ${u.pid}, since ${u.since}, claim ${u.file}`).join("; ");
  return (
    `not rebuilding ${join(desktopDir, "dist")}: an integration run is using it (${who}). ` +
    "A rebuild now would break that run's app launches. Wait for the run to end, then build " +
    "again. If no test run is going, the claim is left over: delete that file."
  );
}

/**
 * A hash of the built app: every file directly in dist (dot files, such as claims and tsc's
 * build info, and subfolders, tsc's output, are left out).
 */
export function distFingerprint(desktopDir) {
  const dir = join(desktopDir, "dist");
  const h = createHash("sha256");
  if (!existsSync(dir)) return "none";
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith(".")) continue;
    const p = join(dir, name);
    if (!statSync(p).isFile()) continue;
    h.update(`${name}\0`);
    h.update(readFileSync(p));
    h.update("\0");
  }
  return h.digest("hex");
}

/**
 * For a failed launch's message: a note when dist no longer matches the fingerprint the run took
 * after its build (KINETIC_DIST_FINGERPRINT), else "".
 */
export function distChangedNote(desktopDir, env = process.env) {
  const want = env.KINETIC_DIST_FINGERPRINT;
  if (!want || distFingerprint(desktopDir) === want) return "";
  return (
    `\n(apps/desktop/dist changed during the run: something rebuilt it while tests launched it; ` +
    "see docs/guide/parallel-work.md)"
  );
}
