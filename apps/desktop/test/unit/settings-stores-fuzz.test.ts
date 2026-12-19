/**
 * Break-it #78, the settings stores: seeded damage to settings.json, machine.json and state.json
 * (and their backups), then a load and one write to each. Load never throws or hangs (a FIFO or
 * a huge file in a file's place is unreadable, never read), no value or damaged byte is lost, a
 * read-only file is never written over, and every damage is told (a notice or a failed save) —
 * also a damaged file the v0.7 upgrade set aside. `KINETIC_FUZZ=large` runs 2000 seeds; one seed:
 * `KINETIC_FUZZ_SEED=<n>`.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_SETTINGS_FILE_BYTES, whenBackupsWritten } from "../../src/main/keyed-file.js";
import { SettingsStores } from "../../src/main/settings.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const ONE = process.env.KINETIC_FUZZ_SEED;
const SEEDS =
  ONE !== undefined
    ? [Number(ONE)]
    : Array.from({ length: process.env.KINETIC_FUZZ === "large" ? 2000 : 60 }, (_, i) => i + 1);
/** chmod means nothing to root; Windows has no FIFOs and no folder modes. */
const POSIX = process.platform !== "win32" && process.getuid?.() !== 0;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const FILES = ["settings.json", "machine.json", "state.json"] as const;
const DAMAGES = [
  "missing",
  "valid",
  "newer",
  "corrupt",
  "empty",
  "bom",
  "truncated",
  "dir",
  "symlink",
  "dangling",
  "noread",
  "readonly",
  "v1",
  "array",
  "fifo",
  "huge",
] as const;
type Damage = (typeof DAMAGES)[number];
const POSIX_ONLY: Damage[] = ["noread", "readonly", "fifo"];
/** Read as they are. */
const KEPT: Damage[] = ["valid", "newer", "bom", "symlink", "readonly"];
const BROKEN: Damage[] = ["corrupt", "empty", "truncated", "array"];

function validFor(name: string, version = 2): Record<string, unknown> {
  if (name === "state.json")
    return { version: 1, lastProject: "/p/keep", recent: ["/p/a", "/p/b"] };
  const values =
    name === "settings.json"
      ? { "kinetic.appearance.uiScale": 1.25, "acme.x.keep": "user-keep" }
      : { "acme.y.keep": "machine-keep" };
  return { version, values, ...(version > 2 ? { futureTop: true } : {}) };
}

const text = (v: unknown) => Buffer.from(`${JSON.stringify(v, null, 2)}\n`);

function make(dir: string, name: string, d: Damage, r: () => number): Buffer | undefined {
  const p = join(dir, name);
  let bytes: Buffer;
  switch (d) {
    case "missing":
      return undefined;
    case "valid":
    case "readonly":
      bytes = text(validFor(name));
      break;
    case "newer":
      bytes = text(validFor(name, name === "state.json" ? 1 : 99));
      break;
    case "corrupt":
      bytes = Buffer.from(
        Array.from({ length: 1 + Math.floor(r() * 64) }, () => Math.floor(r() * 256)),
      );
      break;
    case "empty":
      bytes = Buffer.alloc(0);
      break;
    case "bom":
      bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text(validFor(name))]);
      break;
    case "truncated": {
      const b = text(validFor(name));
      bytes = b.subarray(0, 1 + Math.floor(r() * (b.length - 2)));
      break;
    }
    case "array":
      bytes = Buffer.from("[1,2,3]");
      break;
    case "v1":
      // a v1 file whose every value is valid: only the set-aside file can raise a notice
      bytes = text({ uiScale: 1.5, recent: ["/v1/a"] });
      break;
    case "dir":
      mkdirSync(p);
      writeFileSync(join(p, "inside"), "x");
      return undefined;
    case "symlink":
      mkdirSync(join(dir, "dotfiles"), { recursive: true });
      bytes = text(validFor(name));
      writeFileSync(join(dir, "dotfiles", name), bytes);
      symlinkSync(join(dir, "dotfiles", name), p);
      return bytes;
    case "dangling":
      symlinkSync(join(dir, "nowhere", name), p);
      return undefined;
    case "noread":
      bytes = text(validFor(name));
      writeFileSync(p, bytes);
      chmodSync(p, 0o000);
      return bytes;
    case "fifo":
      execFileSync("mkfifo", [p]);
      return undefined;
    case "huge":
      // sparse: over the read limit without taking the disk
      writeFileSync(p, "{");
      truncateSync(p, MAX_SETTINGS_FILE_BYTES + 1);
      return undefined;
  }
  writeFileSync(p, bytes);
  if (d === "readonly") chmodSync(p, 0o444);
  return bytes;
}

/** Every small regular file's bytes under `dir`, modes opened first. */
function allBytes(dir: string): Buffer[] {
  const out: Buffer[] = [];
  for (const f of readdirSync(dir, { recursive: true }) as string[]) {
    const p = join(dir, f);
    const s = lstatSync(p);
    if (!s.isFile() || s.size > 1024 * 1024) continue;
    chmodSync(p, 0o600);
    out.push(readFileSync(p));
  }
  return out;
}

function openModes(dir: string): void {
  chmodSync(dir, 0o755);
  for (const f of readdirSync(dir, { recursive: true }) as string[]) {
    const s = lstatSync(join(dir, f));
    if (!s.isSymbolicLink()) chmodSync(join(dir, f), s.isDirectory() ? 0o755 : 0o644);
  }
}

/** Loading starts background backups. Even a failed test must let them finish before cleanup. */
async function removeProfile(dir: string, prepare?: (dir: string) => void): Promise<void> {
  await whenBackupsWritten();
  prepare?.(dir);
  rmSync(dir, { recursive: true, force: true });
}

/** One seed: what went wrong, as plain lines (empty when every rule held). */
async function runSeed(seed: number): Promise<string[]> {
  const r = rng(seed);
  const dir = realTempDir("kinetic-stores-fuzz-");
  const odd: string[] = [];
  try {
    const plan: Record<string, { d: Damage; bytes?: Buffer; backup?: boolean }> = {};
    for (const name of FILES) {
      let d = DAMAGES[Math.floor(r() * DAMAGES.length)] as Damage;
      if (!POSIX && POSIX_ONLY.includes(d)) d = "valid";
      if (d === "v1" && name !== "settings.json") d = "corrupt";
      const bytes = make(dir, name, d, r);
      const b = r();
      if (b < 0.3) writeFileSync(join(dir, `${name}.backup`), text(validFor(name)));
      else if (b < 0.4) writeFileSync(join(dir, `${name}.backup`), "{");
      plan[name] = { d, ...(bytes ? { bytes } : {}), backup: b < 0.3 };
    }
    const desc = FILES.map((n) => `${n}=${plan[n]?.d}${plan[n]?.backup ? "+backup" : ""}`).join(
      " ",
    );
    const loaded = await Promise.race([
      SettingsStores.load(dir),
      new Promise<"hang">((res) => setTimeout(() => res("hang"), 5000)),
    ]);
    if (loaded === "hang") return [`seed ${seed}: load still running after 5 s: ${desc}`];
    const failed: string[] = [];
    await Promise.allSettled([
      loaded.user.set("kinetic.appearance.uiScale", 1.5).catch(() => failed.push("user")),
      loaded.machine
        .set("kinetic.editing.editorCommand", "code")
        .catch(() => failed.push("machine")),
      loaded.state.update({ lastProject: "/p/new" }).catch(() => failed.push("state")),
    ]);
    await Promise.allSettled([loaded.user.whenWritten(), loaded.machine.whenWritten()]);
    await whenBackupsWritten();
    const saveFailed = [loaded.user, loaded.machine].some((f) => f.failedWrites() > 0);
    for (const f of [loaded.user, loaded.machine]) f.stop();
    const has = (n: string) => KEPT.includes(plan[n]?.d as Damage);
    if (has("settings.json") && loaded.user.values()["acme.x.keep"] !== "user-keep")
      odd.push(`user value lost: ${desc}`);
    if (has("machine.json") && loaded.machine.values()["acme.y.keep"] !== "machine-keep")
      odd.push(`machine value lost: ${desc}`);
    const told = loaded.notices.length > 0 || failed.length > 0 || saveFailed;
    const damaged = FILES.some(
      (n) => !["missing", "valid", "newer", "bom", "symlink", "v1"].includes(plan[n]?.d as Damage),
    );
    if (damaged && !told) odd.push(`damage without a notice: ${desc}`);
    openModes(dir);
    const now = allBytes(dir);
    for (const n of FILES) {
      const { d, bytes } = plan[n] as { d: Damage; bytes?: Buffer };
      const p = join(dir, n);
      if (bytes && [...BROKEN, "noread"].includes(d) && !now.some((b) => b.equals(bytes)))
        odd.push(`bytes of a ${d} ${n} lost: ${desc}`);
      if (d === "readonly" && !readFileSync(p).equals(bytes as Buffer))
        odd.push(`read-only ${n} written over: ${desc}`);
      if (d === "symlink" && !lstatSync(p).isSymbolicLink())
        odd.push(`link ${n} replaced: ${desc}`);
      if (d === "fifo" && !lstatSync(p).isFIFO()) odd.push(`FIFO ${n} replaced: ${desc}`);
      if (d === "huge" && statSync(p).size !== MAX_SETTINGS_FILE_BYTES + 1)
        odd.push(`huge ${n} changed: ${desc}`);
      if (
        d === "dir" &&
        !(
          existsSync(join(p, "inside")) ||
          readdirSync(dir).some((f) => f.startsWith(`${n}.unreadable`))
        )
      )
        odd.push(`folder ${n} lost: ${desc}`);
    }
    return odd.map((o) => `seed ${seed}: ${o}`);
  } finally {
    await removeProfile(dir, openModes);
  }
}

describe("settings stores against seeded damage", () => {
  it(`${SEEDS.length} seeds: every rule holds`, async () => {
    const odd: string[] = [];
    for (const seed of SEEDS) odd.push(...(await runSeed(seed)));
    expect(odd).toEqual([]);
  }, 600_000);

  for (const name of ["machine.json", "state.json"]) {
    it(`the v0.7 upgrade tells a damaged ${name} it set aside`, async () => {
      const dir = realTempDir("kinetic-stores-v1-");
      try {
        writeFileSync(join(dir, "settings.json"), JSON.stringify({ uiScale: 1, recent: ["/a"] }));
        writeFileSync(join(dir, name), "{ broken");
        const { notices } = await SettingsStores.load(dir);
        expect(notices).toContainEqual({
          key: "settings.notice.reset",
          file: name,
          kept: `${name}.corrupt`,
        });
      } finally {
        await removeProfile(dir);
      }
    });
  }

  it.skipIf(!POSIX)(
    "a FIFO or a device in a settings file's place is unreadable at once",
    async () => {
      const { storedUserSettings } = await import("../../src/main/agent-access.js");
      for (const kind of ["fifo", "device"]) {
        const dir = realTempDir("kinetic-stores-fifo-");
        try {
          const p = join(dir, "settings.json");
          if (kind === "fifo") execFileSync("mkfifo", [p]);
          else symlinkSync("/dev/zero", p);
          const loaded = await SettingsStores.load(dir);
          expect(loaded.notices).toContainEqual(
            expect.objectContaining({ key: "settings.notice.unreadable" }),
          );
          // the agents' access check refuses instead of waiting
          await expect(storedUserSettings(dir)).resolves.toBeDefined();
          loaded.user.stop();
          loaded.machine.stop();
        } finally {
          await removeProfile(dir);
        }
      }
    },
  );
});
