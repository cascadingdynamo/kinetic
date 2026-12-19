import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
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

it("keeps the last slot for a file that arrives during the staged read", async () => {
  for (let i = 1; i < SAFE_ZONES_FILES_MAX; i++) put(`${i}.json`, "{}");
  const io = ioOf({
    readFile: async (path, limit) => {
      const bytes = await REAL_IO.readFile(path, limit);
      if (path.endsWith(".tmp")) put("arrived.json");
      return bytes;
    },
  });
  expect(await saveSafeZoneSet(dir, set, null, io)).toMatchObject({
    ok: false,
    reason: expect.stringContaining(String(SAFE_ZONES_FILES_MAX)),
  });
  expect(readdirSync(dir)).toHaveLength(SAFE_ZONES_FILES_MAX);
  expect(readFileSync(join(dir, "arrived.json"), "utf8")).toBe(text);
});

it.each(["save", "export"])(
  "reports the published %s if a temporary link cannot be removed",
  async (kind) => {
    vi.spyOn(REAL_IO, "unlink").mockRejectedValue(
      Object.assign(new Error("denied"), { code: "EACCES" }),
    );
    const folder = kind === "save" ? dir : root;
    const result =
      kind === "save"
        ? await saveSafeZoneSet(dir, set, null)
        : await exportSafeZoneSet(dir, join(root, "studio.json"), set);
    const files = readdirSync(folder);
    const saved = files.find((name) => name.endsWith(".json"));
    const link = files.find((name) => name.endsWith(".tmp"));
    if (!saved || !link || result.ok) throw new Error("The extra link needs attention");
    expect(JSON.parse(readFileSync(join(folder, saved), "utf8"))).toEqual(data);
    expect(readFileSync(join(folder, saved))).toEqual(readFileSync(join(folder, link)));
    expect(result.reason).toMatch(/saved/i);
    expect(result).toMatchObject({ publication: { state: "saved", file: saved } });
    expect(result.reason).toContain(saved);
    expect(result.reason).toContain(link);
    expect(result.reason).toMatch(/permission|import/i);
    expect(result.reason).not.toMatch(/changed|removed the file/i);
    if (kind === "save") expect((await openSafeZoneSet(dir, saved)).ok).toBe(false);
    expect((await importSafeZoneSet(join(folder, saved))).ok).toBe(true);
  },
);

it.each([
  ["save", "EIO", false],
  ["export", "EIO", false],
  ["save", "EBUSY", false],
  ["export", "EBUSY", false],
  ["save", "EACCES", false],
  ["export", "EACCES", false],
  ["save", "EBUSY", true],
  ["export", "EBUSY", true],
] as const)(
  "asks to check the %s before retrying after %s (cleanup denied %s)",
  async (kind, code, denied) => {
    const read = REAL_IO.readFile;
    let checked = false;
    vi.spyOn(REAL_IO, "readFile").mockImplementation(async (path, limit) => {
      if (!checked && path.endsWith(".json")) {
        checked = true;
        throw Object.assign(new Error(code), { code });
      }
      return read(path, limit);
    });
    if (denied)
      vi.spyOn(REAL_IO, "unlink").mockRejectedValue(
        Object.assign(new Error("denied"), { code: "EACCES" }),
      );
    const folder = kind === "save" ? dir : root;
    const result =
      kind === "save"
        ? await saveSafeZoneSet(dir, set, null)
        : await exportSafeZoneSet(dir, join(root, "studio.json"), set);
    const saved = readdirSync(folder).find((name) => name.endsWith(".json"));
    if (!saved || result.ok) throw new Error("An unchecked save needs attention");
    expect(checked).toBe(true);
    expect(JSON.parse(readFileSync(join(folder, saved), "utf8"))).toEqual(data);
    expect(result.reason).toContain(saved);
    expect(result.reason).toMatch(/check.*before/i);
    expect(result.reason).not.toMatch(/changed|permission|couldn't be saved/i);
    expect(result.reason).not.toContain(root);
    expect(result).toMatchObject({ publication: { state: "unverified", file: saved } });
  },
);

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

const busy = () => Object.assign(new Error("busy"), { code: "EBUSY" });

it.each(["replace", "remove"])(
  "finishes fallback cleanup before a writer can %s the new file",
  async (action) => {
    let file = "";
    let attempts = 0;
    const io = ioOf({
      link: async (_from, to) => {
        file = to;
        throw noLinks();
      },
      unlink: async (path) => {
        if (!attempts++) {
          if (existsSync(file)) {
            if (action === "replace") replaceStage(file);
            else unlinkSync(file);
          }
          throw busy();
        }
        await REAL_IO.unlink(path);
      },
    });
    expect((await saveSafeZoneSet(dir, set, null, io)).ok).toBe(true);
    expect(attempts).toBe(2);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(data);
    expect(readdirSync(dir)).toHaveLength(1);
  },
);

it("rechecks capacity after a busy fallback cleanup", async () => {
  for (let i = 1; i < SAFE_ZONES_FILES_MAX; i++) put(`${i}.json`, "{}");
  let busyOnce = true;
  const io = ioOf({
    link: async () => {
      throw noLinks();
    },
    unlink: async (path) => {
      if (busyOnce) {
        busyOnce = false;
        put("last.json");
        throw busy();
      }
      await REAL_IO.unlink(path);
    },
  });
  expect(await saveSafeZoneSet(dir, set, null, io)).toMatchObject({
    ok: false,
    reason: expect.stringContaining(String(SAFE_ZONES_FILES_MAX)),
  });
  expect(readdirSync(dir)).toHaveLength(SAFE_ZONES_FILES_MAX);
  expect(readFileSync(join(dir, "last.json"), "utf8")).toBe(text);
});

it("stops before fallback publication if cleanup is denied", async () => {
  const io = ioOf({
    link: async () => {
      throw noLinks();
    },
    unlink: async () => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    },
  });
  const result = await saveSafeZoneSet(dir, set, null, io);
  expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/permission/i) });
  expect(result).not.toHaveProperty("publication");
  expect(readdirSync(dir)).toEqual([expect.stringMatching(/\.tmp$/)]);
});

// A synchronizer can keep both size and modification time when it imports a file.
const stamp = (path: string) => utimesSync(path, 1_700_000_000, 1_700_000_000);
function replaceStage(path: string) {
  const incoming = join(root, "incoming");
  writeFileSync(incoming, Buffer.alloc(readFileSync(path).length, 65));
  stamp(incoming);
  renameSync(incoming, path);
}

it.each(["removed", "replaced", "replaced while cleanup fails"])(
  "reports a confirmed conflict when the linked destination is %s",
  async (action) => {
    let published = "";
    let temporary = "";
    const io = ioOf({
      link: async (from, to) => {
        temporary = from;
        published = to;
        await REAL_IO.link(from, to);
      },
      unlink: async (path) => {
        if (action !== "replaced while cleanup fails") await REAL_IO.unlink(path);
        if (action === "removed") return unlinkSync(published);
        replaceStage(published);
        if (action === "replaced while cleanup fails")
          throw Object.assign(new Error("read only"), { code: "EROFS" });
      },
    });
    const result = await saveSafeZoneSet(dir, set, null, io);
    expect(result).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/changed/i),
    });
    expect(result).not.toHaveProperty("publication");
    if (action === "removed") expect(existsSync(published)).toBe(false);
    else expect(readFileSync(published, "utf8")).toMatch(/^A+$/);
    if (action === "replaced while cleanup fails")
      expect(JSON.parse(readFileSync(temporary, "utf8"))).toEqual(data);
    else expect(existsSync(temporary)).toBe(false);
  },
);

it.each(["new", "edit", "busy edit"])(
  "the %s path rechecks its temporary file after the last destination check",
  async (kind) => {
    const file = "studio.json";
    put(file);
    const opened = await openSafeZoneSet(dir, file);
    if (!opened.ok) throw new Error(opened.reason);
    let tmp = "";
    let busyOnce = kind === "busy edit";
    const io = ioOf({
      writeNew: async (path, bytes) => {
        await REAL_IO.writeNew(path, bytes);
        tmp = path;
        stamp(path);
      },
      readdir: async (path) => {
        if (tmp && kind === "new") replaceStage(tmp);
        return REAL_IO.readdir(path);
      },
      readFile: async (path, max) => {
        if (tmp && path === join(dir, file) && !busyOnce) replaceStage(tmp);
        return REAL_IO.readFile(path, max);
      },
      rename: async (from, to) => {
        if (busyOnce) {
          busyOnce = false;
          throw busy();
        }
        return REAL_IO.rename(from, to);
      },
    });
    const result = await saveSafeZoneSet(dir, set, kind === "new" ? null : opened.source, io);
    expect(result.ok).toBe(false);
    expect(readFileSync(tmp, "utf8")).toMatch(/^A+$/);
    expect(readFileSync(join(dir, file), "utf8")).toBe(text);
    expect(readdirSync(dir)).toHaveLength(2);
  },
);

it.each(["hard link", "in-place edit", "identical copy"])(
  "the stage is invalid after a concurrent change during the final read (%s)",
  async (how) => {
    const file = join(dir, "studio.json");
    put("studio.json");
    const opened = await openSafeZoneSet(dir, "studio.json");
    if (!opened.ok) throw new Error(opened.reason);
    let tmp = "";
    let changed = false;
    const io = ioOf({
      writeNew: async (path, bytes) => {
        await REAL_IO.writeNew(path, bytes);
        tmp = path;
        stamp(path);
      },
      readFile: async (path, max) => {
        if (tmp && !changed && path === file) {
          changed = true;
          const other = join(root, "other");
          if (how === "hard link") linkSync(tmp, other);
          else if (how === "in-place edit") {
            writeFileSync(tmp, Buffer.alloc(readFileSync(tmp).length, 65));
            stamp(tmp);
          } else {
            writeFileSync(other, readFileSync(tmp));
            stamp(other);
            renameSync(other, tmp);
          }
        }
        return REAL_IO.readFile(path, max);
      },
    });
    expect((await saveSafeZoneSet(dir, set, opened.source, io)).ok).toBe(false);
    expect(changed).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(text);
    if (how === "in-place edit") expect(readFileSync(tmp, "utf8")).toMatch(/^A+$/);
    else expect(existsSync(how === "hard link" ? join(root, "other") : tmp)).toBe(true);
  },
);

it.each(["linked", "fallback", "failed"])(
  "the %s write leaves a replacement for its temporary file alone",
  async (kind) => {
    let tmp = "";
    const io = ioOf({
      link: async (from, to) => {
        tmp = from;
        if (kind === "fallback") throw noLinks();
        if (kind === "linked") await REAL_IO.link(from, to);
        replaceStage(tmp);
        if (kind === "failed") throw new Error("failed to link");
      },
      writeNew: async (path, bytes) => {
        await REAL_IO.writeNew(path, bytes);
        // Fallback has released its temporary name before the exclusive write.
        if (tmp) writeFileSync(tmp, Buffer.alloc(bytes.length, 65), { flag: "wx" });
      },
    });
    const result = await saveSafeZoneSet(dir, set, null, io);
    expect(result.ok).toBe(kind !== "failed");
    expect(readFileSync(tmp, "utf8")).toMatch(/^A+$/);
    if (result.ok) expect(JSON.parse(readFileSync(join(dir, result.file), "utf8"))).toEqual(data);
  },
);

it.each(["success", "failed edit"])("retries busy temporary cleanup after %s", async (kind) => {
  put("studio.json");
  const opened = await openSafeZoneSet(dir, "studio.json");
  if (!opened.ok) throw new Error(opened.reason);
  let attempts = 0;
  const remove = async (path: string) => {
    if (!attempts++) throw busy();
    await REAL_IO.unlink(path);
  };
  const io = ioOf({
    rm: remove,
    unlink: remove,
    rename: async () => {
      throw new Error("failed");
    },
  });
  const result = await saveSafeZoneSet(dir, set, kind === "success" ? null : opened.source, io);
  expect(result.ok).toBe(kind === "success");
  expect(attempts).toBe(2);
  expect(readdirSync(dir).some((name) => name.endsWith(".tmp"))).toBe(false);
});

it("leaves the old set intact if its permissions cannot be preserved", async () => {
  const file = "studio.json";
  put(file);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  const io = ioOf({
    chmod: async () => {
      throw Object.assign(new Error("read only"), { code: "EACCES" });
    },
  });
  expect(await saveSafeZoneSet(dir, set, opened.source, io)).toMatchObject({
    ok: false,
    reason: expect.stringContaining("permission"),
  });
  expect(readFileSync(join(dir, file), "utf8")).toBe(text);
  expect(readdirSync(dir)).toEqual([file]);
});

it.each([0, -1, undefined])(
  "never publishes or removes a stage with an unknown identity (inode %s)",
  async (ino) => {
    const io = ioOf({
      lstat: async (path) => {
        const entry = await REAL_IO.lstat(path);
        if (path.endsWith(".tmp")) Object.assign(entry, { ino });
        return entry;
      },
    });
    expect((await saveSafeZoneSet(dir, set, null, io)).ok).toBe(false);
    expect(readdirSync(dir)).toEqual([expect.stringMatching(/\.tmp$/)]);
  },
);

it("keeps the edit that arrives while checking the staged bytes", async () => {
  const file = "studio.json";
  put(file);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  let destinationChecked = false;
  let staged = false;
  const io = ioOf({
    writeNew: async (path, bytes) => {
      await REAL_IO.writeNew(path, bytes);
      staged = true;
    },
    readFile: async (path, max) => {
      const result = await REAL_IO.readFile(path, max);
      if (staged && path === join(dir, file)) destinationChecked = true;
      if (destinationChecked && path.endsWith(".tmp")) put(file, `${text}\n`);
      return result;
    },
  });
  expect((await saveSafeZoneSet(dir, set, opened.source, io)).ok).toBe(false);
  expect(readFileSync(join(dir, file), "utf8")).toBe(`${text}\n`);
  expect(readdirSync(dir)).toEqual([file]);
});

it("leaves both names alone if the destination is linked during the final read", async () => {
  const file = "studio.json";
  put(file);
  const opened = await openSafeZoneSet(dir, file);
  if (!opened.ok) throw new Error(opened.reason);
  const other = join(root, "other");
  const io = ioOf({
    readFile: async (path, max) => {
      const bytes = await REAL_IO.readFile(path, max);
      if (path === join(dir, file) && readdirSync(dir).some((p) => p.endsWith(".tmp"))) {
        linkSync(path, other);
      }
      return bytes;
    },
  });
  expect((await saveSafeZoneSet(dir, set, opened.source, io)).ok).toBe(false);
  expect(readFileSync(join(dir, file), "utf8")).toBe(text);
  expect(readFileSync(other, "utf8")).toBe(text);
  expect(readdirSync(dir)).toEqual([file]);
  expect((await openSafeZoneSet(dir, file)).ok).toBe(false);
});

it("rechecks ownership when temporary cleanup retries", async () => {
  let tmp = "";
  const io = ioOf({
    unlink: async (path) => {
      if (tmp) return REAL_IO.unlink(path);
      tmp = path;
      replaceStage(path);
      throw busy();
    },
  });
  const result = await saveSafeZoneSet(dir, set, null, io);
  if (!result.ok) throw new Error(result.reason);
  expect(readFileSync(tmp, "utf8")).toMatch(/^A+$/);
  expect(JSON.parse(readFileSync(join(dir, result.file), "utf8"))).toEqual(data);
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
