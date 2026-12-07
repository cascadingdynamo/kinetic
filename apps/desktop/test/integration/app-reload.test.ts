/**
 * Hot reload in the real window: edit the project on disk and the app keeps its frame, keeps the
 * last good preview when a change is broken, and survives its folder being renamed.
 */
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import {
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

function exampleCopy(): string {
  const root = mkdtempSync(join(tmpdir(), "kinetic-reload-"));
  temps.push(root);
  return copyExample(join(root, "hello-short"));
}

const STORE = "window.__kineticPreview.store.getState()";
const FRAME = 45;

/** Draws FRAME of the project in the store and returns an FNV hash of its pixels. */
const HASH = `(async () => {
  const { PreviewWorker, load } = window.__kineticPreview;
  const pw = new PreviewWorker({});
  await pw.load(load());
  const { bitmap } = await pw.frame(${FRAME});
  pw.dispose();
  const c = document.createElement("canvas");
  c.width = bitmap.width; c.height = bitmap.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  const d = new Uint32Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer);
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h;
})()`;

async function openCopy(): Promise<string> {
  const dir = exampleCopy();
  app = await launchApp({ size: [1280, 800], folder: dir, mode: "hidden" });
  await vi.waitFor(
    async () => expect(await app?.ui(`${STORE}.project?.name`)).toBe("hello-short"),
    {
      timeout: OPEN_WAIT_MS,
    },
  );
  return dir;
}

describe("hot reload", () => {
  it("editing a clip's prop on disk updates the preview on the same frame", async () => {
    const dir = await openCopy();
    await app?.ui(`${STORE}.setFrame(${FRAME})`);
    const before = await app?.ui(HASH);
    const file = join(dir, "project.json");
    await app?.whenSettled(); // nothing of the open is still writing
    const text = readFileSync(file, "utf8");
    expect(text).toContain('"#f5f2eb"');
    writeFileSync(file, text.replaceAll('"#f5f2eb"', '"#22dd55"'));
    await vi.waitFor(
      async () =>
        expect(await app?.ui("window.__kineticTest.output()")).toContain("project.json reloaded"),
      { timeout: INPUT_WAIT_MS },
    );
    // E22: a reload that worked is seen, not toasted; Output has its line
    expect(await app?.ui("window.__kineticTest.toasts()")).not.toContain("project.json reloaded");
    expect(await app?.ui(`${STORE}.playback.frame`)).toBe(FRAME);
    const after = await app?.ui(HASH);
    expect(after).not.toBe(before);
  });

  it("invalid JSON on disk → Live Checks shows json-syntax, preview frame still drawn, title shows errors", async () => {
    const dir = await openCopy();
    await app?.ui(`${STORE}.setFrame(${FRAME})`);
    const before = await app?.ui(HASH);
    await app?.whenSettled(); // nothing of the open is still writing
    const original = readFileSync(join(dir, "project.json"), "utf8");
    writeFileSync(join(dir, "project.json"), '{"schemaVersion": 1,');
    await vi.waitFor(
      async () =>
        expect(await app?.ui(`${STORE}.problems.map(p => p.code)`)).toContain("json-syntax"),
      { timeout: INPUT_WAIT_MS },
    );
    await vi.waitFor(
      async () => expect(await app?.title()).toBe("hello-short (Errors) – Kinetic"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await app?.ui(`${STORE}.project !== null`)).toBe(true);
    expect(await app?.ui(`${STORE}.playback.frame`)).toBe(FRAME);
    expect(await app?.ui(HASH)).toBe(before);
    // Fixing the file clears the problem and the title.
    writeFileSync(join(dir, "project.json"), original);
    await vi.waitFor(async () => expect(await app?.title()).toBe("hello-short – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("renaming the project folder → problem 'Project folder is gone.', preview stays, File → Open works", async () => {
    const dir = await openCopy();
    await app?.ui(`${STORE}.setFrame(${FRAME})`);
    const before = await app?.ui(HASH);
    // the open's snapshot runs on after the open: on Windows a folder with a file still being
    // written in it can't be renamed (EPERM, seen once in CI)
    await app?.snapshotsTaken();
    renameSync(dir, `${dir}-renamed`);
    await vi.waitFor(
      async () =>
        expect(await app?.ui(`${STORE}.problems.map(p => p.code)`)).toContain(
          "project-folder-gone",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await app?.ui(`${STORE}.problems.map(p => p.message)`)).toContain(
      "Project folder is gone.",
    );
    expect(await app?.ui(`${STORE}.project !== null`)).toBe(true);
    expect(await app?.ui(HASH)).toBe(before);
    expect(await app?.ui("!document.querySelector('[data-start-screen]')")).toBe(true);
    // Opening a project still works.
    const r = await app?.ui(`window.kinetic.project.open(${JSON.stringify(EXAMPLE_PROJECT)})`);
    expect(r).toEqual({ ok: true });
    await vi.waitFor(
      async () =>
        expect(await app?.ui(`${STORE}.problems.map(p => p.code)`)).not.toContain(
          "project-folder-gone",
        ),
      { timeout: INPUT_WAIT_MS },
    );
  });
});
