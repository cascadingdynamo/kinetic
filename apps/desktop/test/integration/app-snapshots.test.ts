/** Snapshot browsing in the real window. Never open the source example in place. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { ProjectSnapshots } from "../../src/main/snapshots.js";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  launchApp,
  press,
  SNAPSHOT_STEPS,
  slowWritesMs,
  tabInto,
} from "./app-harness.js";
import { editingSizes, verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";
import { clearShot } from "./timeline-window.js";

// Each restore (including Undo and Redo) checks the source and live files, takes
// and verifies a backup, then replaces the component and the project file.
const slow = Number(process.env.KINETIC_SLOW_IO || 0);
const copyMs = SNAPSHOT_STEPS * slow;
const restoreMs = 3 * copyMs + slowWritesMs(2, slow);
const restoreWait = (label: string) => ({ label, timeoutMs: INPUT_WAIT_MS + restoreMs });
// Opening copy, list and preview, then restore, Undo and Redo.
const timeout = INTEGRATION_TIMEOUT_MS + 3 * copyMs + 3 * restoreMs;

const rows = "[data-snapshots] .k-seclist-item";
const entries = "window.__kineticTest.history.entries()";
const run = (app: AppHarness, id: string) =>
  app.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(()=>0)`);

it.each(editingSizes)(
  "M3 acceptance $title previews without playback, then restores project and code as one edit",
  { timeout },
  async ({ size }) => {
    const dir = copyExample();
    let app: AppHarness | undefined;
    try {
      const json = join(dir, "project.json");
      const ts = join(dir, "components", "TitleSlam.ts");
      const before = readFileSync(ts, "utf8");
      const after = `// Later work\r\n${before}`;
      const make = (color: string) =>
        `${JSON.stringify(timelineProject([], { durationFrames: 20 }), null, 2).replace(
          "#0b0820",
          color,
        )}\n`;
      const old = make("#114488");
      const live = make("#993300");
      const snapshots = new ProjectSnapshots(dir, { kept: () => 30 });
      writeFileSync(json, make("#558811"));
      expect(await snapshots.take("open")).toMatchObject({ ok: true });
      writeFileSync(json, old);
      snapshots.edited();
      const chosen = await snapshots.take("edit");
      if (!chosen.ok) throw new Error(chosen.reason);
      writeFileSync(json, live);
      writeFileSync(ts, after);
      app = await launchApp({ size, folder: dir });
      const a = app;
      await verifyEditingSize(a, size);
      await a.snapshotsTaken();
      await a.whenSettled();
      if (process.env.KINETIC_SHOTS_DIR) await clearShot(a);
      await run(a, "file.snapshots");
      await a.waitFor(`document.querySelectorAll('${rows}').length===3`, {
        label: "all three snapshots",
        timeoutMs: INPUT_WAIT_MS + copyMs,
      });
      const row = `${rows}[data-value="${chosen.name}"]`;
      expect(await a.ui(`document.querySelector('${row} .k-badge-count').textContent`)).toBe("1");
      await clickOn(a, row);
      await a.waitFor(
        `document.querySelector('${row}').getAttribute("aria-selected")==="true" && !!document.querySelector('[data-snapshots] canvas[data-drawn]')`,
        { label: "the selected snapshot drawn", timeoutMs: INPUT_WAIT_MS + copyMs },
      );
      await a.settle();
      expect(
        await a.ui(
          `[...document.querySelector('[data-snapshots] canvas').getContext("2d").getImageData(0,0,1,1).data]`,
        ),
      ).toEqual([17, 68, 136, 255]);
      expect(
        await a.ui(
          `[...document.querySelectorAll('${rows},[data-snapshot-restore]')].every(e=>Math.min(e.offsetHeight,e.offsetWidth)>=24)`,
        ),
      ).toBe(true);
      if (process.env.KINETIC_SHOTS_DIR)
        writeFileSync(
          join(process.env.KINETIC_SHOTS_DIR, `snapshots-${size[0]}.png`),
          await a.capture(),
        );
      const bytes = () => [readFileSync(json, "utf8"), readFileSync(ts, "utf8")];
      await a.whenSettled();
      expect(bytes()).toEqual([live, after]);
      await tabInto(a, row);
      press(a, "Space");
      await a.settle();
      expect(await a.ui("window.__kineticPreview.store.getState().playback.playing")).toBe(false);
      expect(await a.ui(entries)).toEqual([]);
      expect(bytes()).toEqual([live, after]);
      await tabInto(a, "[data-snapshot-restore]");
      press(a, "Space");
      await a.waitFor(
        `!document.querySelector('[data-snapshots]') && ${entries}.length===1`,
        restoreWait("snapshot restored"),
      );
      await a.whenSettled();
      expect(bytes()).toEqual([old, before]);
      expect(await a.ui("window.__kineticPreview.store.getState().playback.playing")).toBe(false);
      const newest = (await snapshots.list())[0];
      expect(newest && (await snapshots.read(newest.name)).get("project.json")?.toString()).toEqual(
        live,
      );
      press(a, "Z", ["control"]);
      await a.waitFor(`${entries}[0].done===false`, restoreWait("restore undone"));
      await a.whenSettled();
      expect(bytes()).toEqual([live, after]);
      await run(a, "app.redo");
      await a.waitFor(`${entries}[0].done===true`, restoreWait("restore redone"));
      await a.whenSettled();
      expect(bytes()).toEqual([old, before]);
    } finally {
      await app?.quit();
      removeTestDir(dirname(dir));
    }
  },
);
