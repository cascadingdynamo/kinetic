import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILTIN_SETS, type ZoneSet } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import {
  listSafeZoneSets,
  SAFE_ZONES_FILE_MAX,
  SAFE_ZONES_FILES_MAX,
  safeZonesDir,
} from "../../src/main/library.js";
import {
  exportSafeZoneSet,
  importSafeZoneSet,
  openSafeZoneSet,
  saveSafeZoneSet,
} from "../../src/main/safe-zone-files.js";

let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kinetic-zone-files-"));
  dir = safeZonesDir(root);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const set: ZoneSet = {
  id: "draft",
  name: "Studio",
  fit: "contain",
  screens: ["pixel-9"],
  devices: [
    {
      id: "pixel-9",
      name: "Monitor",
      w: 1280,
      h: 720,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      src: "estimate",
    },
  ],
  basis: "estimate",
  summary: "",
  regions: [
    {
      id: "lower",
      label: "Lower third",
      h: null,
      v: { edge: "bottom", near: 0, far: 120 },
      sometimes: true,
      src: "estimate",
    },
  ],
};
const { id: _id, ...fields } = set;
const data = { kineticSafeZones: 1, ...fields };
const text = JSON.stringify(data);
const put = (file: string, bytes = text) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), bytes);
};

it("saves copies under fresh names and never stores a registry id", async () => {
  const builtin = BUILTIN_SETS[0] as ZoneSet;
  const a = await saveSafeZoneSet(dir, builtin, null);
  const b = await saveSafeZoneSet(dir, builtin, null);
  if (!a.ok || !b.ok) throw new Error("Both copies should save");
  expect(a.file).not.toBe(b.file);
  const { id: _id, ...rest } = builtin;
  expect(await listSafeZoneSets(dir)).toEqual(
    [a.file, b.file].sort().map((file) => ({ file, json: { kineticSafeZones: 1, ...rest } })),
  );
});

it("opens an import as a draft and only writes to the library on Save", async () => {
  const path = join(root, "monitor.JSON");
  writeFileSync(path, `\ufeff${text}`);
  const draft = await importSafeZoneSet(path);
  if (!draft.ok) throw new Error(draft.reason);
  expect(draft.set).toMatchObject(fields);
  expect(draft).not.toHaveProperty("source");
  expect(existsSync(dir)).toBe(false);
  const saved = await saveSafeZoneSet(dir, draft.set, null);
  if (!saved.ok) throw new Error(saved.reason);
  expect(await listSafeZoneSets(dir)).toEqual([{ file: saved.file, json: data }]);
  expect(readFileSync(path, "utf8")).toBe(`\ufeff${text}`);
});

it("edits only the opened file, even when the display name changes", async () => {
  const file = "Studio 2.JSON";
  put(file);
  put("other.json");
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  const changed = { ...opened.set, name: "New name" };
  expect(await saveSafeZoneSet(dir, changed, opened.source)).toEqual({ ok: true, file });
  expect(JSON.parse(readFileSync(join(dir, file), "utf8"))).toEqual({
    ...data,
    name: changed.name,
  });
  expect(readFileSync(join(dir, "other.json"), "utf8")).toBe(text);
  expect(readdirSync(dir)).toHaveLength(2);
});

it("exports a single shareable file without replacing an existing one", async () => {
  const path = join(root, "my-zones.json");
  expect(await exportSafeZoneSet(dir, path, set)).toEqual({ ok: true });
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(data);
  expect(await exportSafeZoneSet(dir, path, { ...set, name: "Other" })).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/already|another name/i),
  });
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(data);
  expect(readdirSync(root)).toEqual(["my-zones.json"]);
});

const noLinks = () => Object.assign(new Error("no hard links"), { code: "ENOTSUP" });

it("lets only one of two exports claim the same file without hard links", async () => {
  const path = join(root, "both.json");
  vi.spyOn(REAL_IO, "link").mockRejectedValue(noLinks());
  // Hold the first rename until both writers have seen the name free.
  const both = Promise.withResolvers<void>();
  const rename = REAL_IO.rename;
  let arrivals = 0;
  vi.spyOn(REAL_IO, "rename").mockImplementation(async (from, to) => {
    if (++arrivals === 2) both.resolve();
    await both.promise;
    await rename(from, to);
  });
  const names = ["First", "Second"];
  const results = await Promise.all(
    names.map((name) => exportSafeZoneSet(dir, path, { ...set, name })),
  );
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(JSON.parse(readFileSync(path, "utf8")).name).toBe(names[results.findIndex((r) => r.ok)]);
  expect(readdirSync(root)).toEqual(["both.json"]);
});

it("keeps another writer's new library file when it wins the name without hard links", async () => {
  const claim = (path: string) => writeFileSync(path, "theirs", { flag: "wx" });
  const io = ioOf({
    link: async () => {
      throw noLinks();
    },
    rename: async (from, to) => {
      claim(to);
      await REAL_IO.rename(from, to);
    },
    writeNew: async (path, bytes) => {
      if (path.endsWith(".json")) claim(path);
      await REAL_IO.writeNew(path, bytes);
    },
  });
  expect((await saveSafeZoneSet(dir, set, null, io)).ok).toBe(false);
  const files = readdirSync(dir);
  expect(files).toHaveLength(1);
  expect(readFileSync(join(dir, files[0] as string), "utf8")).toBe("theirs");
});

it.each(["EACCES", "EPERM", "ENOSPC"])(
  "reports %s on publication and allows retry",
  async (code) => {
    const path = join(root, "retry.json");
    vi.spyOn(REAL_IO, "link").mockRejectedValueOnce(Object.assign(new Error(code), { code }));
    expect((await exportSafeZoneSet(dir, path, set)).ok).toBe(false);
    expect(readdirSync(root)).toEqual([]);
    expect(await exportSafeZoneSet(dir, path, set)).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(data);
  },
);

it("cleans up only its staged copy after an exclusive creation failure", async () => {
  const path = join(root, "copy.json");
  vi.spyOn(REAL_IO, "link").mockRejectedValue(noLinks());
  const write = REAL_IO.writeNew;
  vi.spyOn(REAL_IO, "writeNew").mockImplementation(async (file, bytes) => {
    if (file.endsWith(".json")) {
      writeFileSync(file, "theirs", { flag: "wx" });
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    }
    await write(file, bytes);
  });
  expect(await exportSafeZoneSet(dir, path, set)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/space/i),
  });
  expect(readFileSync(path, "utf8")).toBe("theirs");
  expect(readdirSync(root)).toEqual(["copy.json"]);
});

it("directs exports into the library to Save and only writes JSON", async () => {
  mkdirSync(dir, { recursive: true });
  expect(await exportSafeZoneSet(dir, join(dir, "inside.json"), set)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/save/i),
  });
  expect((await exportSafeZoneSet(dir, join(root, "notes.txt"), set)).ok).toBe(false);
  expect(readdirSync(dir)).toEqual([]);
  expect(readdirSync(root)).toEqual(["library"]);
});

it("uses strict file validation on import, save and export before creating anything", async () => {
  const path = join(root, "from.json");
  writeFileSync(path, JSON.stringify({ ...data, kineticSafeZones: 2 }));
  expect(await importSafeZoneSet(path)).toMatchObject({
    ok: false,
    reason: expect.stringContaining("newer"),
  });
  const bad = { ...set, screens: ["missing"] };
  for (const r of [
    await saveSafeZoneSet(dir, bad, null),
    await exportSafeZoneSet(dir, join(root, "out.json"), bad),
  ]) {
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining("missing") });
  }
  expect(readdirSync(root)).toEqual(["from.json"]);
});

it("honors the reader's byte limit in both directions, counting UTF-8 bytes", async () => {
  const path = join(root, "edge.json");
  writeFileSync(path, text.padEnd(SAFE_ZONES_FILE_MAX));
  expect((await importSafeZoneSet(path)).ok).toBe(true);
  writeFileSync(path, text.padEnd(SAFE_ZONES_FILE_MAX + 1));
  expect(await importSafeZoneSet(path)).toMatchObject({
    ok: false,
    reason: expect.stringContaining("256"),
  });
  // A hand-edited file can fit only without indentation. Adding one byte puts it over.
  const sources = Array.from({ length: 23 }, () => ({ src: set.basis, note: "幅".repeat(3750) }));
  const summary = "x".repeat(
    SAFE_ZONES_FILE_MAX - Buffer.byteLength(JSON.stringify({ ...data, sources })),
  );
  const exact = { ...set, sources, summary };
  const big = { ...exact, summary: `${summary}x` };
  expect(await saveSafeZoneSet(dir, big, null)).toMatchObject({
    ok: false,
    reason: expect.stringContaining("256"),
  });
  expect((await exportSafeZoneSet(dir, join(root, "big.json"), big)).ok).toBe(false);
  expect(readdirSync(root)).toEqual(["edge.json"]);
  const saved = await saveSafeZoneSet(dir, exact, null);
  if (!saved.ok) throw new Error(saved.reason);
  expect(readFileSync(join(dir, saved.file))).toHaveLength(SAFE_ZONES_FILE_MAX);
  expect((await openSafeZoneSet(dir, saved.file)).ok).toBe(true);
});

it("counts only listed files and serializes saves competing for the last slot", async () => {
  put(".draft.json");
  put("notes.txt");
  for (let i = 1; i < SAFE_ZONES_FILES_MAX; i++) put(`${i}.JSON`, "{}");
  const results = await Promise.all([
    saveSafeZoneSet(dir, set, null),
    saveSafeZoneSet(dir, set, null),
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)?.reason).toContain(String(SAFE_ZONES_FILES_MAX));
  expect(readdirSync(dir)).toHaveLength(SAFE_ZONES_FILES_MAX + 2);
});

it("rechecks the folder limit after writing a copy and before publishing it", async () => {
  for (let i = 1; i < SAFE_ZONES_FILES_MAX; i++) put(`${i}.json`, "{}");
  const io = ioOf({
    writeNew: async (path, bytes) => {
      await REAL_IO.writeNew(path, bytes);
      put("arrived.json");
    },
  });
  expect((await saveSafeZoneSet(dir, set, null, io)).ok).toBe(false);
  expect(readdirSync(dir)).toHaveLength(SAFE_ZONES_FILES_MAX);
  expect(readFileSync(join(dir, "arrived.json"), "utf8")).toBe(text);
});

it("checks the last slot again when a hard link is unavailable", async () => {
  for (let i = 1; i < SAFE_ZONES_FILES_MAX; i++) put(`${i}.json`, "{}");
  const io = ioOf({
    link: async () => {
      put("arrived.json");
      throw noLinks();
    },
  });
  expect((await saveSafeZoneSet(dir, set, null, io)).ok).toBe(false);
  expect(readdirSync(dir)).toHaveLength(SAFE_ZONES_FILES_MAX);
  expect(readFileSync(join(dir, "arrived.json"), "utf8")).toBe(text);
});

it("rejects an invalid target, a revision for another file and a removed source", async () => {
  const file = "first.json";
  put(file);
  put("same.json");
  put("notes.txt");
  put(".hidden.json");
  writeFileSync(join(root, "outside.json"), text);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  const edit = { ...set, name: "Changed" };
  for (const target of [
    "../../outside.json",
    "..\\..\\outside.json",
    ".hidden.json",
    "notes.txt",
  ]) {
    expect((await openSafeZoneSet(dir, target)).ok).toBe(false);
    expect((await saveSafeZoneSet(dir, edit, { ...opened.source, file: target })).ok).toBe(false);
  }
  const other = { ...opened.source, file: "same.json" };
  expect((await saveSafeZoneSet(dir, edit, other)).ok).toBe(false);
  expect(readFileSync(join(dir, other.file), "utf8")).toBe(text);
  unlinkSync(join(dir, file));
  expect((await saveSafeZoneSet(dir, edit, opened.source)).ok).toBe(false);
  expect(existsSync(join(dir, file))).toBe(false);
  expect(readFileSync(join(root, "outside.json"), "utf8")).toBe(text);
});

it("recognizes outside changes down to the bytes and keeps the newer edit", async () => {
  const file = "studio.json";
  put(file);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  put(file, `${text}\n`);
  const result = await saveSafeZoneSet(dir, { ...set, name: "Changed" }, opened.source);
  expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/changed|reopen/i) });
  expect(readFileSync(join(dir, file), "utf8")).toBe(`${text}\n`);
});

it("rechecks inside the atomic write, removes the temp file and preserves an outside edit", async () => {
  const file = "studio.json";
  put(file);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  const io = ioOf({
    chmod: async (path, mode) => {
      await REAL_IO.chmod(path, mode);
      put(file, `${text}\n`);
    },
  });
  expect((await saveSafeZoneSet(dir, { ...set, name: "Changed" }, opened.source, io)).ok).toBe(
    false,
  );
  expect(readFileSync(join(dir, file), "utf8")).toBe(`${text}\n`);
  expect(readdirSync(dir)).toEqual([file]);
});

it("leaves the original intact after a disk failure and can retry", async () => {
  const file = "studio.json";
  put(file);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  const io = ioOf({
    rename: async () => {
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    },
  });
  const next = { ...set, name: "Changed" };
  expect(await saveSafeZoneSet(dir, next, opened.source, io)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/space|disk full/i),
  });
  expect(readFileSync(join(dir, file), "utf8")).toBe(text);
  expect(readdirSync(dir)).toEqual([file]);
  expect((await saveSafeZoneSet(dir, next, opened.source)).ok).toBe(true);
});

it("claims an edit's temporary file exclusively and leaves an occupied name alone", async () => {
  put("studio.json");
  const opened = await openSafeZoneSet(dir, "studio.json");
  if (!opened.ok) throw new Error(opened.reason);
  const io = ioOf({
    writeNew: async (path, bytes) => {
      writeFileSync(path, "occupied");
      await REAL_IO.writeNew(path, bytes);
    },
  });
  const result = await saveSafeZoneSet(dir, { ...set, name: "Changed" }, opened.source, io);
  expect(result.ok).toBe(false);
  expect(readFileSync(join(dir, "studio.json"), "utf8")).toBe(text);
  const tmp = readdirSync(dir).find((name) => name.endsWith(".tmp"));
  expect(tmp && readFileSync(join(dir, tmp), "utf8")).toBe("occupied");
});

it("allows only one concurrent save from an opened version", async () => {
  put("studio.json");
  const opened = await openSafeZoneSet(dir, "studio.json");
  if (!opened.ok) throw new Error(opened.reason);
  const attempts = ["First", "Second"].map((name) =>
    saveSafeZoneSet(dir, { ...set, name }, opened.source),
  );
  expect((await Promise.all(attempts)).filter((r) => r.ok)).toHaveLength(1);
});

it("never replaces links, including a library file swapped for a link with identical bytes", async () => {
  const file = "studio.json";
  const path = join(dir, file);
  const other = join(root, "other.json");
  put(file);
  writeFileSync(other, text);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  unlinkSync(path);
  symlinkSync(other, path);
  const edit = { ...set, name: "Changed" };
  expect((await saveSafeZoneSet(dir, edit, opened.source)).ok).toBe(false);
  expect((await openSafeZoneSet(dir, file)).ok).toBe(false);
  const link = join(root, "link.json");
  symlinkSync(other, link);
  expect((await exportSafeZoneSet(dir, link, edit)).ok).toBe(false);
  expect(readFileSync(path, "utf8")).toBe(text);
  expect(readFileSync(other, "utf8")).toBe(text);
});

it.each(["library", "safe-zones"])("never creates through a linked %s folder", async (part) => {
  const other = join(root, "other");
  mkdirSync(other);
  if (part === "safe-zones") mkdirSync(join(root, "library"));
  symlinkSync(other, part === "library" ? join(root, "library") : dir, "dir");
  expect(await saveSafeZoneSet(dir, set, null)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/link/i),
  });
  expect(readdirSync(other)).toEqual([]);
});
