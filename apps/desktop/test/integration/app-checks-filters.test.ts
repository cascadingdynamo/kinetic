/**
 * Live Checks' filters and muted checks (#15) in the real window: the filters list fewer rows
 * without moving the bar or the rows, while the counts stay the same; muting a check for a clip
 * asks why, saves it in project.json, leaves it out of the counts and the list, comes back with
 * Undo, and is still muted after a relaunch; the keyboard then goes to the next row. Removing a
 * muted clip takes its mute with it, and Undo puts both back. A muted entry nothing reports is
 * listed as muted (no severity), and the keyboard stays where the user went while an Unmute
 * applies (release prep). Set KINETIC_LOOK_SHOTS=<folder> to
 * save screenshots of the filtered list and of a muted row.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectSamePx } from "../helpers/same-px.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { MOD } from "./key-chars.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const STORE = "window.__kineticPreview.store";
const shots = process.env.KINETIC_LOOK_SHOTS;

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** A copy of the fixture: two clips with a warning each (an unknown transform key). */
function copyFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "kinetic-checks-filters-"));
  temps.push(root);
  const dir = join(root, "checks-mute");
  cpSync(join(fixtures, "checks-mute"), dir, { recursive: true });
  return dir;
}

/** Opens `dir` and shows Live Checks with its rows. */
async function open(dir: string, rows: number): Promise<AppHarness> {
  const a = await launchApp({ size: [1280, 800], folder: dir });
  app = a;
  await vi.waitFor(async () => expect(await a.ui(`!!${STORE}.getState().project`)).toBe(true), {
    timeout: OPEN_WAIT_MS,
  });
  await a.ui("document.querySelector('[data-status=checks] button').click()");
  await vi.waitFor(async () => expect(await rowCount(a)).toBe(rows), { timeout: OPEN_WAIT_MS });
  return a;
}

const rowCount = (a: AppHarness) => a.ui("document.querySelectorAll('.k-check').length");
const statusCount = (a: AppHarness) =>
  a.ui("document.querySelector('[data-status=checks]')?.dataset.count");

// During reload the worker clears and republishes its findings. Inspect the
// rows and their count together, including the identity of the survivor (#367).
async function expectRemainingWarning(a: AppHarness, showMuted = false) {
  await vi.waitFor(
    async () => {
      const shown = await a.ui(`(() => {
      const muted = document.querySelector('[data-check-clip=c1][data-muted]');
      return {
        rows: document.querySelectorAll('.k-check').length,
        other: !!document.querySelector('[data-check-clip=c2][data-check=unknown-prop]:not([data-muted])'),
        count: document.querySelector('[data-status=checks]')?.dataset.count,
        reason: muted?.textContent ?? null,
        action: muted?.querySelector('[data-unmute]')?.getAttribute('aria-label') ?? null,
      };
    })()`);
      expect(shown).toEqual({
        rows: showMuted ? 2 : 1,
        other: true,
        count: "1",
        reason: showMuted ? expect.stringContaining("Muted: flies in later") : null,
        action: showMuted ? "Unmute “Unknown key” for “c1”" : null,
      });
    },
    { timeout: INPUT_WAIT_MS },
  );
}

/** Opens the filter menu and chooses the item named `label`. */
async function chooseFilter(a: AppHarness, label: string): Promise<void> {
  await clickOn(a, "[data-checks-filter]");
  await a.waitFor("!!document.querySelector('[role=menu]')", { label: "filter menu open" });
  await clickOn(a, {
    js: `[...document.querySelectorAll('[role=menuitemcheckbox]')].find((e) => e.textContent.includes(${JSON.stringify(label)}))`,
  });
  await a.waitFor("!document.querySelector('[role=menu]')", { label: "filter menu closed" });
}

async function shoot(a: AppHarness, name: string): Promise<void> {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
  writeFileSync(join(shots, name), await a.capture());
}

const rect = (a: AppHarness, sel: string) =>
  a.ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return [r.x, r.y, r.width, r.height]; })()`) as Promise<[number, number, number, number]>;

describe("Live Checks filters", () => {
  it("Selected Clips Only and a severity list fewer rows; the bar and the rows never move and the counts stay", async () => {
    const a = await open(copyFixture(), 2);
    expect(await statusCount(a)).toBe("2");
    const bar = await rect(a, ".k-checks-summary");
    const tools = await rect(a, "[data-checks-filter]");
    const row = await rect(a, "[data-check-clip=c2]");
    const scrollW = await a.ui("document.querySelector('.k-checks-scroll').clientWidth");

    await a.ui(`${STORE}.setState({ selection: { clips: ["c2"], keyframes: [] } })`);
    await chooseFilter(a, "Selected Clips Only");
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(1), { timeout: INPUT_WAIT_MS });
    expect(await a.ui("!!document.querySelector('[data-check-clip=c2]')")).toBe(true);
    // the funnel says some checks are hidden, to the eye and to a screen reader; the change is
    // said politely; the counts don't follow the filter
    expect(
      await a.ui(
        "document.querySelector('[data-checks-filter]').classList.contains('k-iconbtn--on')",
      ),
    ).toBe(true);
    expect(
      await a.ui(`(() => {
        const id = document.querySelector('[data-checks-filter]').getAttribute('aria-describedby');
        return id ? document.getElementById(id)?.textContent : null;
      })()`),
    ).toBe("The filters hide checks the counts include.");
    await a.waitFor(
      "document.querySelector('[data-panel-body=checks] [role=status]')?.textContent === '1 check listed'",
      { label: "the filter change is said" },
    );
    expect(await statusCount(a)).toBe("2");
    expect(
      await a.ui("document.querySelector('.k-checks-summary [data-badge=warning]')?.textContent"),
    ).toBe("2");
    // nothing moved: the bar, the funnel, the row's width and height, the list's width
    const after = await rect(a, "[data-check-clip=c2]");
    for (const [i, v] of (await rect(a, ".k-checks-summary")).entries())
      expectSamePx(v, bar[i] as number, `bar ${i}`);
    for (const [i, v] of (await rect(a, "[data-checks-filter]")).entries())
      expectSamePx(v, tools[i] as number, `funnel ${i}`);
    expectSamePx(after[2], row[2], "row width");
    expectSamePx(after[3], row[3], "row height");
    expect(await a.ui("document.querySelector('.k-checks-scroll').clientWidth")).toBe(scrollW);
    await shoot(a, "task-40-filtered.png");

    // warnings off too: no row matches; the bar stays, with the same counts
    await chooseFilter(a, "Warnings");
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(0), { timeout: INPUT_WAIT_MS });
    expect(await a.ui("document.querySelector('[data-panel-body=checks]').textContent")).toContain(
      "No matching checks",
    );
    for (const [i, v] of (await rect(a, ".k-checks-summary")).entries())
      expectSamePx(v, bar[i] as number, `bar ${i}`);
    expect(await statusCount(a)).toBe("2");

    // back to all
    await chooseFilter(a, "Warnings");
    await chooseFilter(a, "Selected Clips Only");
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(2), { timeout: INPUT_WAIT_MS });
    expect(
      await a.ui(
        "document.querySelector('[data-checks-filter]').classList.contains('k-iconbtn--on')",
      ),
    ).toBe(false);
    expect(
      await a.ui("document.querySelector('[data-checks-filter]').hasAttribute('aria-describedby')"),
    ).toBe(false);
  });
});

describe("muting a check for a clip", () => {
  const cases = ["immediate", "reload", "moved away", "filter", "later edit"];
  it.each(cases)("last warning goes away while the dialog is open (%s)", async (scenario) => {
    const dir = copyFixture();
    const a = await open(dir, 2);
    await a.ui(`(window.__off = window.__kineticTest.api.registerCheckSource({
      id: 'test.transient',
      get: () => [{ severity: 'warning', code: 'sample', clip: 'c1', message: 'Sample',
        group: { id: 'sample', title: 'Sample' } }],
      titleOf: () => 'Sample', subscribe: () => () => {}
    }), 0)`);
    await a.waitFor("!!document.querySelector('[data-check=sample] [data-mute]')", {
      label: "extra warning",
    });
    await clickOn(a, "[data-check=sample] [data-mute]");
    await a.waitFor(
      "document.activeElement === document.querySelector('[data-mute-check] input')",
      {
        label: "reason field focused",
      },
    );
    await a.ui("window.__off()");
    await a.waitFor("!document.querySelector('[data-check=sample]')", { label: "warning gone" });
    // Only a reload replaces the assets. Let the local edit through, then hold the worker's
    // reply so the empty list is guaranteed to render before the warnings come back (#367).
    if (scenario !== "immediate") {
      await a.ui(`(() => {
        const store = ${STORE};
        const { project: { load: { assets } }, setWorkerProblems } = store.getState();
        store.setState({ setWorkerProblems(load, problems) {
          if (load.assets === assets) return setWorkerProblems(load, problems);
          window.resumeChecks = () => {
            store.setState({ setWorkerProblems });
            setWorkerProblems(load, problems);
          };
        } });
      })()`);
    }
    typeText(a, "intended");
    press(a, "Enter");
    const preceding = "[data-check-clip=c2] [data-mute]";
    const focused = (selector: string) =>
      `document.activeElement === document.querySelector('${selector}')`;
    if (scenario === "immediate") {
      await a.waitFor(focused(preceding), { label: "focus on the preceding row's button" });
      return;
    }
    await a.waitFor("!!window.resumeChecks && !document.querySelector('[data-check-clip=c2]')", {
      label: "warnings cleared during reload",
    });
    await a.whenSettled();
    const { check, clip, reason } = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"))
      .checks.muted[0];
    expect(reason).toBe("intended");
    let expected = focused(preceding);
    if (scenario === "moved away" || scenario === "filter") {
      const to = scenario === "filter" ? "[data-checks-filter]" : "[data-status=checks] button";
      await a.ui(`document.querySelector('${to}').focus()`);
      expected = focused(to);
    } else if (scenario === "later edit") {
      const call = { type: "unmuteCheck", payload: { check, clip } };
      expect(
        await a.ui(
          `window.__kineticTest.history.applyBatch([${JSON.stringify(call)}], { by: 'you' })`,
        ),
      ).toBe(true);
      expected = "!document.activeElement?.closest('.k-check')";
    }
    await a.ui("window.resumeChecks()");
    await a.waitFor(`document.querySelectorAll('.k-check').length === 2 && ${expected}`, {
      label: "warnings restored with focus in the right place",
    });
  });

  it("asks why, saves it, leaves it out of the counts and the list; Undo and Redo; still muted after a relaunch", async () => {
    const dir = copyFixture();
    const file = join(dir, "project.json");
    const muted = () => JSON.parse(readFileSync(file, "utf8")).checks?.muted;
    const a = await open(dir, 2);

    // the button and the dialog say the same thing: which check, for which clip
    expect(
      await a.ui(
        "document.querySelector('[data-check-clip=c1] [data-mute]').getAttribute('aria-label')",
      ),
    ).toBe("Mute “Unknown key” for “c1”…");
    const REASON = "document.querySelector('[data-mute-check] input')";
    await a.ui(
      `document.addEventListener("focusin", () => { window.reasonAtFocus ??= ${REASON}?.value; })`,
    );
    // no reason: the dialog stays and says what is missing
    await clickOn(a, "[data-check-clip=c1] [data-mute]");
    await a.waitFor("!!document.querySelector('[data-mute-check] input')", { label: "dialog" });
    expect(await a.ui("document.querySelector('dialog[open] h2')?.textContent")).toBe(
      "Mute “Unknown key” for “c1”",
    );
    await clickOn(a, "[data-mute-button]");
    await a.settle();
    expect(await a.ui("!!document.querySelector('[data-mute-check] [aria-invalid=true]')")).toBe(
      true,
    );
    await a.waitFor(
      "document.activeElement === document.querySelector('[data-mute-check] input')",
      {
        label: "reason field focused",
      },
    );
    typeText(a, "flies in later");
    // A source can refresh the list while the dialog is open. An empty source coming and
    // going rebuilds the entries while leaving the same two warnings on screen.
    await a.ui(`window.__kineticTest.api.registerCheckSource({
      id: 'test.refresh', get: () => [], subscribe: () => () => {}
    })()`);
    press(a, "Enter");
    await expectRemainingWarning(a);
    // the muted row left: the keyboard is on the row now in its place, not on the page
    await a.waitFor(
      "document.activeElement === document.querySelector('[data-check-clip=c2] [data-mute]')",
      { label: "focus on the next row's button" },
    );
    await a.whenSettled(); // the row goes at once; main writes the file after
    expect(muted()).toEqual([{ check: "unknown-prop", clip: "c1", reason: "flies in later" }]);

    // the next check's dialog opens empty, from its first focus on: emptied later, it drops the
    // letters typed first
    expect(await a.ui("window.reasonAtFocus")).toBe("");
    await a.ui("window.reasonAtFocus = undefined");
    await clickOn(a, "[data-check-clip=c2] [data-mute]");
    await a.waitFor(`${REASON} && document.activeElement === ${REASON}`, {
      label: "reason field focused again",
    });
    expect(await a.ui("window.reasonAtFocus")).toBe("");
    press(a, "Escape");
    await a.waitFor("!document.querySelector('dialog[open]')", { label: "dialog closed" });

    // listed when the filter asks: dimmed, with the reason, and Unmute
    await chooseFilter(a, "Muted Checks");
    const mutedRow = "[data-check-clip=c1][data-muted]";
    await expectRemainingWarning(a, true);
    await shoot(a, "task-40-muted-row.png");

    // Undo takes the mute back; Redo puts it back
    await a.whenSettled();
    await a.ui("document.activeElement?.blur()");
    press(a, "Z", ["control"]);
    await vi.waitFor(async () => expect(await statusCount(a)).toBe("2"), {
      timeout: INPUT_WAIT_MS,
    });
    await a.whenSettled();
    expect(muted()).toBeUndefined();
    press(a, "Z", ["control", "shift"]);
    await vi.waitFor(async () => expect(await statusCount(a)).toBe("1"), {
      timeout: INPUT_WAIT_MS,
    });
    await a.whenSettled();
    expect(muted()).toHaveLength(1);

    // a relaunch reads it from project.json
    await a.whenSettled();
    await a.quit();
    app = undefined;
    const b = await open(dir, 1);
    expect(await statusCount(b)).toBe("1");
    expect(await b.ui("!!document.querySelector('[data-check-clip=c2]')")).toBe(true);

    // Unmute counts and lists it again (one undoable change)
    await chooseFilter(b, "Muted Checks");
    await vi.waitFor(async () => expect(await rowCount(b)).toBe(2), { timeout: INPUT_WAIT_MS });
    await clickOn(b, `${mutedRow} [data-unmute]`);
    await vi.waitFor(async () => expect(await statusCount(b)).toBe("2"), {
      timeout: INPUT_WAIT_MS,
    });
    await b.whenSettled();
    expect(muted()).toBeUndefined();
  });
});

describe("a muted clip removed (review I2)", () => {
  it("takes its mute with it: no warning about a missing clip; Undo puts the clip and the mute back", async () => {
    const dir = copyFixture();
    const file = join(dir, "project.json");
    const muted = () => JSON.parse(readFileSync(file, "utf8")).checks?.muted;
    const a = await open(dir, 2);
    const run = (calls: unknown) =>
      a.ui(`window.__kineticTest.history.applyBatch(${JSON.stringify(calls)}, { by: "you" })`);
    expect(
      await run([
        { type: "muteCheck", payload: { check: "unknown-prop", clip: "c1", reason: "r" } },
      ]),
    ).toBe(true);
    await vi.waitFor(async () => expect(await statusCount(a)).toBe("1"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await run([{ type: "removeClip", payload: { clip: "c1" } }])).toBe(true);
    await a.whenSettled();
    expect(muted()).toBeUndefined();
    // only c2's warning: nothing about a muted check whose clip is missing
    await expectRemainingWarning(a);

    await a.ui("document.activeElement?.blur()");
    press(a, "Z", ["control"]);
    // the clip comes back with its mute: listed again, and still not counted
    await vi.waitFor(
      async () =>
        expect(await a.ui("!!document.querySelector('[data-check-clip=c1]')")).toBe(false),
      { timeout: INPUT_WAIT_MS },
    );
    await vi.waitFor(
      async () =>
        expect(await a.ui(`${STORE}.getState().project?.load.project?.checks?.muted?.length`)).toBe(
          1,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    await a.whenSettled(); // main writes the file after
    expect(muted()).toEqual([{ check: "unknown-prop", clip: "c1", reason: "r" }]);
    await expectRemainingWarning(a);
  });

  it("a mute whose clip is missing (a hand edit) is a warning whose Unmute takes it out", async () => {
    const dir = copyFixture();
    const file = join(dir, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.checks = { muted: [{ check: "unknown-prop", clip: "old", reason: "r" }] };
    writeFileSync(file, JSON.stringify(json, null, 2));
    const a = await open(dir, 3);
    const row = "[data-check=muted-clip-gone][data-check-clip=old]";
    expect(
      await a.ui(`document.querySelector('${row} [data-unmute]')?.getAttribute('aria-label')`),
    ).toBe("Unmute Checks for Clip “old”");
    expect(await a.ui(`!!document.querySelector('${row} [data-mute]')`)).toBe(false);
    await clickOn(a, `${row} [data-unmute]`);
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(2), { timeout: INPUT_WAIT_MS });
    await a.whenSettled();
    expect(JSON.parse(readFileSync(file, "utf8")).checks).toBeUndefined();
  });
});

describe("idle mutes and the keyboard (release prep)", () => {
  it("an entry nothing reports is listed muted, named by its check, whatever the severity filter", async () => {
    const dir = copyFixture();
    const file = join(dir, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.checks = { muted: [{ check: "group-single-clip", clip: "c1", reason: "r" }] };
    writeFileSync(file, JSON.stringify(json, null, 2));
    const a = await open(dir, 2);
    await chooseFilter(a, "Muted Checks");
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(3), { timeout: INPUT_WAIT_MS });
    const row = "[data-check=group-single-clip][data-muted]";
    expect(await a.ui(`document.querySelector('${row} .k-check-message').textContent`)).toBe(
      "“Group of one clip” finds nothing on clip “c1”",
    );
    expect(await a.ui(`document.querySelector('${row} [data-badge]').dataset.badge`)).toBe("muted");
    expect(
      await a.ui(`document.querySelector('${row} [data-unmute]').getAttribute('aria-label')`),
    ).toBe("Unmute “Group of one clip” for “c1”");
    // it has no severity: the severity filter never hides it
    await chooseFilter(a, "Warnings");
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(1), { timeout: INPUT_WAIT_MS });
    expect(await a.ui(`!!document.querySelector('${row}')`)).toBe(true);
    await clickOn(a, `${row} [data-unmute]`);
    await a.waitFor(
      "!document.querySelector('.k-check') && document.activeElement === document.querySelector('[data-checks-filter]')",
      { label: "empty list leaves focus on the filter" },
    );
  });

  it.each(["directly", "behind the palette"])(
    "opening another project %s takes the keyboard off a row the two share",
    async (how) => {
      const first = copyFixture();
      const second = copyFixture();
      for (const dir of [first, second]) {
        const file = join(dir, "project.json");
        const json = JSON.parse(readFileSync(file, "utf8"));
        json.checks = { muted: [{ check: "test.twin/sample", clip: "c1", reason: "r" }] };
        writeFileSync(file, JSON.stringify(json, null, 2));
      }
      const a = await open(first, 2);
      // An extension's check stays listed across the switch; Kinetic's own leave until checked.
      await a.ui(`(window.__kineticTest.api.registerCheckSource({
        id: 'test.twin',
        get: () => [{ severity: 'warning', code: 'sample', clip: 'c1', message: 'Sample' }],
        titleOf: () => 'Sample', subscribe: () => () => {}
      }), 0)`);
      await chooseFilter(a, "Muted Checks");
      const unmute = "[data-check=sample][data-muted] [data-unmute]";
      await a.waitFor(`!!document.querySelector('${unmute}')`);
      await tabInto(a, unmute);
      const opens = await a.ui(`${STORE}.getState().opens`);
      const palette = "document.activeElement?.matches('[data-palette] input')";
      if (how !== "directly") {
        press(a, "k", [MOD]);
        await a.waitFor(palette);
      }
      await a.launchArrives(second);
      await a.waitFor(
        `${STORE}.getState().opens > ${opens} && !!document.querySelector('${unmute}')`,
        { timeoutMs: OPEN_WAIT_MS },
      );
      if (how !== "directly") {
        press(a, "Escape");
        await a.waitFor(`!${palette}`);
      }
      await a.settle();
      press(a, "Enter");
      await a.whenSettled();
      const state = `${STORE}.getState().project.load.project.checks?.muted?.length`;
      expect(await a.ui(state)).toBe(1);
      await a.waitFor("document.activeElement.matches('[data-panel-host], main.k-dock')", {
        label: "focus parked in the new project",
      });
    },
  );

  it("an Unmute that applies after the user went elsewhere leaves the keyboard there (N1)", async () => {
    const dir = copyFixture();
    const file = join(dir, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.checks = { muted: [{ check: "group-single-clip", clip: "c1", reason: "r" }] };
    writeFileSync(file, JSON.stringify(json, null, 2));
    const a = await open(dir, 2);
    await chooseFilter(a, "Muted Checks");
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(3), { timeout: INPUT_WAIT_MS });
    // the click asks for the change (its row leaves once it applies); the user is on the status
    // bar before that
    await a.ui(
      "(document.querySelector('[data-check=group-single-clip] [data-unmute]').click(), document.querySelector('[data-status=checks] button').focus(), 0)",
    );
    await vi.waitFor(async () => expect(await rowCount(a)).toBe(2), { timeout: INPUT_WAIT_MS });
    await a.settle();
    expect(
      await a.ui(
        "document.activeElement === document.querySelector('[data-status=checks] button')",
      ),
    ).toBe(true);
  });
});
