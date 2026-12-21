import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ProjectSession } from "../../src/main/project-session.js";
import { SnapshotSession } from "../../src/main/snapshot-session.js";
import { ProjectSnapshots } from "../../src/main/snapshots.js";
import { copyExample } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let dir: string;
let store: ProjectSnapshots;
let json: string;
let original: Buffer;
let own: Buffer | null;
let session: SnapshotSession;
const current = () => true;
beforeEach(() => {
  dir = realTempDir("kinetic-snapshot-session-");
  copyExample(dir);
  store = new ProjectSnapshots(dir, { kept: () => 4 });
  json = join(dir, "project.json");
  const result = migrateText(readFileSync(json, "utf8"));
  if ("problem" in result) throw new Error(result.problem.message);
  original = Buffer.from(result.text);
  writeFileSync(json, original);
  own = null;
  session = new SnapshotSession(dir, store, {
    lastOwnDocument: () => own,
    writeWatch: () => ({
      read: async () => null,
      wrote: (bytes: Buffer) => {
        own = bytes;
        return 1;
      },
    }),
    noteWrite: () => 2,
  } as unknown as ProjectSession);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function taken() {
  const result = await store.take("open");
  if (!result.ok) throw new Error(result.reason);
  return result.name;
}

it("says which item an old copy can't be restored for, and keeps the copy", async () => {
  const name = await taken();
  const folder = `.kinetic/snapshots/${name}`;
  const old = join(dir, folder, "components/lib.asar/e.ts");
  mkdirSync(dirname(old), { recursive: true });
  writeFileSync(old, "// e");
  expect(await session.preview(name)).toMatchObject({
    refusal: { code: "snapshot.asar", asar: { item: "components/lib.asar", folder } },
  });
  expect(readFileSync(old, "utf8")).toBe("// e");
  expect(readFileSync(join(dir, folder, "project.json"))).toEqual(original);
});

it.each([
  [false, 31],
  [true, 31],
  [true, 30],
] as const)(
  "only accepts internal, value-equivalent formatting after a merged undo (internal %s, fps %i)",
  async (internal, fps) => {
    const target = original.toString().replace(/"fps":\s*30/, `"fps": ${fps}.00`);
    expect(target).toContain(`${fps}.00`);
    writeFileSync(json, target);
    const name = await taken();
    writeFileSync(json, original);
    const preview = await session.preview(name);
    if ("refusal" in preview) throw new Error(preview.refusal.message);
    const answer = await session.restore({ token: preview.token }, current);
    if ("refusal" in answer || !answer.undo) throw new Error(JSON.stringify(answer));
    const formatted = Buffer.from(target.replace(`${fps}.00`, String(fps)));
    writeFileSync(json, formatted);
    if (fps === 30) expect(formatted).toEqual(original);
    if (internal) own = formatted;
    const undone = await session.restore({ token: answer.undo }, current);
    expect(undone).toMatchObject(
      internal ? { ok: true } : { refusal: { code: "snapshot.changed" } },
    );
    expect(readFileSync(json)).toEqual(internal ? original : formatted);
    if (!internal) return;
    if ("refusal" in undone || !undone.undo) throw new Error(JSON.stringify(undone));
    if (fps === 30) expect(undone.write).toBeUndefined();
    expect(await session.restore({ token: undone.undo }, current)).toMatchObject({ ok: true });
    expect(readFileSync(json, "utf8")).toEqual(target);
  },
);

it("will not recover from a copy whose code cannot open", async () => {
  writeFileSync(join(dir, "components", "TitleSlam.ts"), "export default {");
  const name = await taken();
  const recovery = new SnapshotSession(dir, store, undefined);
  expect(await recovery.preview(name)).toMatchObject({ refusal: { code: "snapshot.invalid" } });
});

it.each([
  ["zero duration", 30, 0, 2],
  ["non-finite fps", "overflow", 3, 2],
  ["unsafe duration", 30, 1e17, 2],
  ["fractional fit", 30, "fit", 2.5],
  ["overflowing fit", 30, "fit", Number.MAX_SAFE_INTEGER],
] as const)(
  "refuses recovery before offering a snapshot with %s",
  async (_, fps, durationFrames, duration) => {
    const doc = JSON.parse(original.toString());
    Object.assign(doc.settings, { fps, durationFrames });
    doc.tracks = [{ ...doc.tracks[0], clips: [{ ...doc.tracks[0].clips[0], from: 1, duration }] }];
    writeFileSync(json, JSON.stringify(doc).replace('"overflow"', "1e999"));
    const name = await taken();
    writeFileSync(json, original);
    const recovery = new SnapshotSession(dir, store, undefined);
    const preview = await recovery.preview(name);
    expect("refusal" in preview && preview.refusal.code).toBe("snapshot.invalid");
    expect(await session.preview(name)).toMatchObject({ refusal: { code: "snapshot.invalid" } });
    expect(readFileSync(json)).toEqual(original);
  },
);

it("will not put an unusable live timeline into a snapshot's Undo", async () => {
  const name = await taken();
  const doc = JSON.parse(original.toString());
  doc.settings.durationFrames = "fit";
  const clip = {
    id: "c",
    component: "Rect",
    from: 1,
    duration: Number.MAX_SAFE_INTEGER,
    props: {},
  };
  doc.tracks = [{ ...doc.tracks[0], clips: [clip] }];
  const broken = JSON.stringify(doc);
  writeFileSync(json, broken);
  const preview = await session.preview(name);
  if ("refusal" in preview) throw new Error(preview.refusal.message);
  expect(await session.restore({ token: preview.token }, current)).toMatchObject({
    refusal: { code: "snapshot.invalid" },
  });
  expect(readFileSync(json, "utf8")).toBe(broken);
  // Explicit recovery keeps a backup instead of offering an unsafe Undo.
  const recovery = new SnapshotSession(dir, store, undefined);
  const saved = await recovery.preview(name);
  if ("refusal" in saved) throw new Error(saved.refusal.message);
  expect(await recovery.restore({ token: saved.token }, current)).toEqual({
    ok: true,
    touched: [],
  });
  expect(readFileSync(json)).toEqual(original);
});

it("still offers a live restore to repair broken code when empty fit is valid", async () => {
  const doc = JSON.parse(original.toString());
  doc.settings.durationFrames = "fit";
  doc.tracks = [];
  writeFileSync(json, JSON.stringify(doc));
  const recovery = new SnapshotSession(dir, store, undefined);
  expect(await recovery.preview(await taken())).toMatchObject({ token: expect.any(String) });
  writeFileSync(join(dir, "components", "TitleSlam.ts"), "export default {");
  expect(await session.preview(await taken())).toMatchObject({
    token: expect.any(String),
    load: null,
  });
});

it("rejects a preview after switching selections or reopening the folder", async () => {
  const name = await taken();
  const first = await session.preview(name);
  if ("refusal" in first) throw new Error(first.refusal.message);
  const reopened = new SnapshotSession(dir, store, undefined);
  expect(await reopened.restore({ token: first.token }, current)).toMatchObject({
    refusal: { code: "snapshot.expired" },
  });
  await session.preview(name);
  expect(await session.restore({ token: first.token }, current)).toMatchObject({
    refusal: { code: "snapshot.expired" },
  });
});

it("recovers broken JSON without copying or deleting an interrupted component save", async () => {
  const temp = join(dir, "components", "TitleSlam.ts.123.adeadbeef.tmp");
  writeFileSync(temp, "partial");
  const name = await taken();
  expect((await store.current()).has("components/TitleSlam.ts.123.adeadbeef.tmp")).toBe(false);
  writeFileSync(json, "{");
  const recovery = new SnapshotSession(dir, store, undefined);
  const preview = await recovery.preview(name);
  if ("refusal" in preview) throw new Error(preview.refusal.message);
  expect(await recovery.restore({ token: preview.token }, current)).toMatchObject({ ok: true });
  expect(readFileSync(json)).toEqual(original);
  expect(readFileSync(temp, "utf8")).toBe("partial");
});
