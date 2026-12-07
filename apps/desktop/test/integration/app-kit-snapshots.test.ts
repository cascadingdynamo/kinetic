/**
 * Pixel snapshots of the kit showcase (#kit): every kit primitive on one page, at rest and with
 * keyboard focus on Play. Baselines live in test/kit-snapshots/<platform>/ (<platform>-ci/ when the
 * CI variable is set). Exact pixels are valid only on the machine and setup that made them, so a
 * shot is compared only where its baseline was made: locally the folder's machine.txt must name
 * this machine (a one-way hash, see machineId), in CI the -ci folder must exist. Anywhere else the
 * comparison is skipped with a notice (and a line in the GitHub step summary); the images still go
 * into the report. Only `npm run kit:snapshots -- --update` writes baselines, never a plain run.
 *
 * Deterministic by construction: reduced motion on, fonts loaded, no running animations, the
 * caret hidden, the mouse parked outside the window, and every wait is on a condition.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { expectSamePx } from "../helpers/same-px.js";
import {
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  type KeyModifier,
  launchApp,
  newProfileDir,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { layoutSettled } from "./layout-settled.js";
import { machineId } from "./machine-id.js";
import {
  compareShot,
  keepFailedShot,
  MATCH_OPTIONS,
  type ShotResult,
  stampAfterUpdate,
  writeReport,
} from "./snapshot-report.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "kit-snapshots");
const inCi = Boolean(process.env.CI);
const baselines = join(root, inCi ? `${process.platform}-ci` : process.platform);
const update = Boolean(process.env.UPDATE_KIT_SNAPSHOTS);
const stampFile = join(baselines, "machine.txt");
/** The salt of this machine's hash in machine.txt (machine-id.ts). */
const KIT_SALT = "kinetic-kit-snapshots";

/** Why the shots are not compared on this run, or "" when they are. */
function skipReason(): string {
  if (update) return "";
  if (inCi)
    return existsSync(baselines)
      ? ""
      : `kit snapshots NOT compared in CI: seed ${process.platform}-ci from the kit-snapshots artifact (docs/guide/look.md)`;
  const stamp = existsSync(stampFile) ? readFileSync(stampFile, "utf8").trim() : "";
  if (!stamp)
    return `kit snapshots not compared: no ${process.platform} baselines from this machine (npm run kit:snapshots -- --update makes local ones; do not commit them)`;
  if (stamp !== machineId(KIT_SALT))
    return `kit snapshots not compared: the ${process.platform} baselines come from another machine (npm run kit:snapshots -- --update makes local ones; do not commit them)`;
  return "";
}
const skip = skipReason();
const soft = skip !== "";
const reportFile = join(root, "out", "kit-snapshots.html");

/** Tall enough that the whole showcase (it scrolls at 800) is on screen at once. */
const SIZE: [number, number] = [1280, 1600];

const results: ShotResult[] = [];
/** Every shot the baselines hold: `--update` stamps machine.txt only once all of them are written. */
const SHOTS = ["kit-rest", "kit-focus", "kit-confirm", "kit-menu-rows"];
/** Did any test fail? Then `--update` leaves machine.txt as it was (a failed beforeAll runs no shot). */
let failed = false;
let app: AppHarness;
let userDataDir: string;

/** Waits until the page is still: fonts loaded, two frames painted, nothing animating. */
async function settle(): Promise<void> {
  await app.ui(
    `(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`,
  );
  await vi.waitFor(async () => expect(await app.ui("document.getAnimations().length")).toBe(0), {
    timeout: INPUT_WAIT_MS,
    interval: 20,
  });
}

/** The texts in the app's own toast stack (not the showcase's inline Toast demo). */
const APP_TOASTS =
  "[...document.querySelectorAll('.k-toasts:not(.k-toasts--inline) .k-toast-text')].map((t) => t.textContent)";
/**
 * The app's toast stack as the baselines have it: the showcase's own sample toast with choices
 * (the showcase raises it; it has actions, so it stays) and nothing else. A timed toast the app
 * raises near the shot (a watcher's "project reloaded" on the shared example project, a late
 * notice) would cover part of the page.
 */
const COMPACT_TEXT = "The Compact layout fits this window better";
/** The app's own Compact suggestion at this size (the showcase's sample above keeps fixed words). */
const APP_COMPACT_TEXT = "This window is under 1,400 px wide; Compact fits it";
const ONLY_COMPACT_TOAST = `(() => { const t = ${APP_TOASTS}; return t.length === 1 && t[0] === "${COMPACT_TEXT}"; })()`;

type Rect = { x: number; y: number; width: number; height: number };

/**
 * How a shot frames the showcase. `section`: the selector of one section, shot alone (scrolled
 * to the top of the showcase, cropped to what of it shows, plus the floating tips of its own
 * fields); else the whole window. `keepFocus`: the shot is of a focused control and its tooltip
 * (kit-focus), so focus and that tooltip stay.
 */
type Frame = { section?: string; keepFocus?: boolean };

/**
 * Settles the showcase before a shot, the same way for every shot, so nothing an earlier test
 * left (a focused control and its tooltip, an open popover, a held tip of a field scrolled out of
 * the frame) and nothing still moving gets into it (#198: kit-confirm once caught another
 * section's "Not a color" tip and started mid-page). Blurs the focus (unless `keepFocus`), parks
 * the pointer, closes open popovers, scrolls the section to the top, waits until no tooltip is
 * open (unless `keepFocus`) and every visible floating tip belongs to a field in the frame, then
 * waits for stillness. Resolves the rectangle to capture, or undefined for the whole window.
 */
async function settleShowcase({ section, keepFocus = false }: Frame): Promise<Rect | undefined> {
  app.input({ type: "mouseMove", x: SIZE[0] + 200, y: SIZE[1] + 200 });
  await app.ui(`(() => {
    ${keepFocus ? "" : "document.activeElement?.blur();"}
    for (const p of document.querySelectorAll(":popover-open")) p.hidePopover();
    ${section ? `document.querySelector(${JSON.stringify(section)}).scrollIntoView({ block: "start" });` : ""}
    return true;
  })()`);
  if (section) await layoutSettled(app, section);
  // A floating tip in the frame must be one of the frame's own: a field's error tip whose field
  // is in the frame (aria-describedby names the tip), or, for kit-focus, the focused control's
  // tooltip. Anything else is left over from elsewhere and would be captured.
  const strays = `(() => {
    const sec = ${section ? `document.querySelector(${JSON.stringify(section)})` : "null"};
    const frame = (sec ?? document.documentElement).getBoundingClientRect();
    const meets = (r) => r.width > 0 && r.height > 0 && r.right > frame.left && r.left < frame.right && r.bottom > frame.top && r.top < frame.bottom;
    const out = [];
    for (const tip of document.querySelectorAll(".k-tip, [role=tooltip]")) {
      if (getComputedStyle(tip).visibility !== "visible" || !meets(tip.getBoundingClientRect())) continue;
      if (tip.getAttribute("role") === "tooltip") {
        if (${keepFocus} && document.activeElement?.closest(".k-tip-anchor")) continue;
        out.push("tooltip: " + tip.textContent);
        continue;
      }
      const field = tip.id ? document.querySelector("[aria-describedby~='" + tip.id + "']") : null;
      const own = field && (sec ? sec.contains(field) : true) && meets(field.getBoundingClientRect());
      if (!own) out.push("tip: " + tip.textContent);
    }
    return out;
  })()`;
  await vi.waitFor(
    async () =>
      expect(await app.ui(strays), "floating tips from outside the shot's frame").toEqual([]),
    {
      timeout: INPUT_WAIT_MS,
      interval: 20,
    },
  );
  await settle();
  if (!section) return undefined;
  // the section where it shows (inside the showcase's scroll area, which a last section may not
  // fill), with its own fields' tips, inside the window; whole pixels
  return (await app.ui(`(() => {
    const sec = document.querySelector(${JSON.stringify(section)});
    const kit = sec.closest(".k-kit");
    const k = kit.getBoundingClientRect();
    const r = sec.getBoundingClientRect();
    let left = Math.max(r.left, k.left + kit.clientLeft), top = Math.max(r.top, k.top + kit.clientTop);
    let right = Math.min(r.right, k.left + kit.clientLeft + kit.clientWidth);
    let bottom = Math.min(r.bottom, k.top + kit.clientTop + kit.clientHeight);
    for (const tip of document.querySelectorAll(".k-tip")) {
      const field = tip.id ? document.querySelector("[aria-describedby~='" + tip.id + "']") : null;
      if (!field || !sec.contains(field) || getComputedStyle(tip).visibility !== "visible") continue;
      const t = tip.getBoundingClientRect();
      left = Math.min(left, t.left); top = Math.min(top, t.top);
      right = Math.max(right, t.right); bottom = Math.max(bottom, t.bottom);
    }
    left = Math.max(0, Math.floor(left)); top = Math.max(0, Math.floor(top));
    right = Math.min(innerWidth, Math.ceil(right)); bottom = Math.min(innerHeight, Math.ceil(bottom));
    return { x: left, y: top, width: right - left, height: bottom - top };
  })()`)) as Rect;
}

async function shot(
  name: string,
  ctx: { skip: (why: string) => never },
  frame: Frame = {},
): Promise<Buffer> {
  await app.waitFor(ONLY_COMPACT_TOAST, {
    label: "the toast stack holds only the showcase sample toast",
  });
  const rect = await settleShowcase(frame);
  const png = await app.capture(rect);
  const result = compareShot(name, png, baselines, { update, soft });
  results.push(result);
  mkdirSync(join(root, "out"), { recursive: true });
  writeFileSync(join(root, "out", `${name}.actual.png`), png);
  if (result.status === "skipped") {
    const why = `${name}: ${skip || `no baseline ${name}.png (npm run kit:snapshots -- --update)`}`;
    console.warn(why);
    ctx.skip(why);
  }
  if (result.status === "changed") {
    // kept under its own name: the next run rewrites <name>.actual.png and the report
    const kept = keepFailedShot(result, join(root, "out"));
    throw new Error(
      `${name}: ${result.differing} pixels differ; report: ${reportFile}; kept: ${kept.join(", ")}`,
    );
  }
  return png;
}

beforeAll(async () => {
  userDataDir = newProfileDir();
  app = await launchApp({ folder: EXAMPLE_PROJECT, size: SIZE, userDataDir });
  await app.reducedMotion(true);
  // The project is open (the baselines have its menu bar) and the window is narrow, so the app
  // raises its own Compact suggestion; it is answered here, and the showcase raises its own sample.
  await app.waitFor(`${APP_TOASTS}.includes("${APP_COMPACT_TEXT}")`, {
    label: "the app's Compact suggestion is up",
  });
  await app.ui(
    "(() => { const s = window.__kineticPreview.store.getState(); s.toasts.forEach((t) => s.dismissToast(t.id)); return true; })()",
  );
  await app.ui("location.hash = '#kit'");
  await vi.waitFor(
    async () => expect(await app.ui("!!document.querySelector('.k-kit')")).toBe(true),
    { timeout: INPUT_WAIT_MS },
  );
  await app.ui(`(() => {
    const s = document.createElement('style');
    s.textContent = '* { caret-color: transparent !important; }';
    document.head.append(s);
    return true;
  })()`);
  // park the pointer outside the window so nothing is hovered
  app.input({ type: "mouseMove", x: SIZE[0] + 200, y: SIZE[1] + 200 });
});

beforeEach(({ onTestFailed }) => {
  onTestFailed(() => {
    failed = true;
  });
});

afterAll(async () => {
  // the report is written whatever happened, so a failure can be looked at
  if (results.length) writeReport(results, reportFile);
  if (update && !inCi && stampAfterUpdate(results, SHOTS, failed))
    writeFileSync(stampFile, `${machineId(KIT_SALT)}\n`);
  else if (update && !inCi)
    console.warn("kit snapshots: machine.txt not stamped: a shot failed or did not run");
  const skipped = results.filter((r) => r.status === "skipped").map((r) => r.name);
  if (skipped.length && process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `> [!WARNING]\n> ${skip || "kit snapshots not compared"} (skipped: ${skipped.join(", ")})\n`,
    );
  await app?.quit();
  removeTestDir(userDataDir);
});

describe("kit snapshots", () => {
  it("kit-rest matches its baseline", async (ctx) => {
    await shot("kit-rest", ctx);
  });

  it("a toast the app raises just before a shot is waited out, not captured", async (ctx) => {
    await app.ui(
      `window.__kineticPreview.store.getState().toast("A toast raised before the shot", "info")`,
    );
    await app.waitFor(`${APP_TOASTS}.includes("A toast raised before the shot")`, {
      label: "the stray toast is up",
    });
    await shot("kit-rest", ctx);
  });

  it("the status bar shows the pinned test version, not the built one", async () => {
    // launchApp pins KINETIC_TEST_APP_VERSION, so a release (a new git tag) cannot move the shots;
    // a stray value in the caller's environment must not win over the helper's pin
    expect(await app.ui("document.querySelector('.k-statusbar')?.textContent")).toContain(
      "Kinetic 0.0.0-test",
    );
  });

  it("two captures in a row are identical", async () => {
    await settle();
    const first = await app.capture();
    await new Promise((r) => setTimeout(r, 500)); // the point of the test: time passing
    await settle();
    const second = await app.capture();
    const { differing } = compareShotInMemory(first, second);
    expect(differing).toBe(0);
  });

  it("kit-focus matches its baseline", async (ctx) => {
    // the tab order up to the showcase is pinned: each menu bar title (one stop each), then Play
    const titles = (await app.ui("document.querySelectorAll('.k-menubar-btn').length")) as number;
    const { presses, first } = await tabInto(app, ".k-kit");
    expect(first).toMatch(/\bk-menubar-btn\b/);
    expect(titles).toBeGreaterThan(0);
    expect(presses).toBe(titles + 1);
    expect(await app.ui("document.activeElement?.getAttribute('aria-label')")).toBe("Play");
    await layoutSettled(app, "[role=tooltip]");
    await shot("kit-focus", ctx, { keepFocus: true });
  });

  it("kit-menu-rows matches its baseline", async (ctx) => {
    // the Menu rows sit below the first 1600 pixels: shot alone (settleShowcase)
    await shot("kit-menu-rows", ctx, { section: "[data-kit-menurows]" });
  });

  it("kit-confirm matches its baseline", async (ctx) => {
    // the ConfirmDialog section sits below the first 1600 pixels: shot alone (settleShowcase)
    await shot("kit-confirm", ctx, { section: '[aria-label="ConfirmDialog"]' });
  });

  it("a tip left floating over a section by a field outside it fails the settle step, not the shot (#198)", async () => {
    // as in #198: an error tip whose field is elsewhere on the page, floating over the section
    const section = '[aria-label="ConfirmDialog"]';
    await app.ui(`(() => {
      const r = document.querySelector('${section}').getBoundingClientRect();
      const tip = document.createElement("span");
      tip.id = "stray-tip";
      tip.className = "k-tip";
      tip.textContent = "Not a color.";
      tip.style.cssText = "position: fixed; left: " + (r.left + 150) + "px; top: " + (r.top + 80) + "px";
      document.body.append(tip);
      document.querySelector("[data-kit-menurows]").setAttribute("aria-describedby", "stray-tip");
      return true;
    })()`);
    try {
      await expect(settleShowcase({ section })).rejects.toThrow(/tip: Not a color\./);
    } finally {
      await app.ui(`(() => {
        document.getElementById("stray-tip")?.remove();
        document.querySelector("[data-kit-menurows]").removeAttribute("aria-describedby");
        return true;
      })()`);
    }
  });
});

/**
 * The Menu row (the palette's rows, #132) in the real window, on the showcase's two lists: one as
 * wide as the palette, one in a 390 px window. The owner's picks are the tests' names.
 */
describe("Menu row in the real window", () => {
  const LISTS = "[data-kit-menurows] [role=listbox]";
  /** Per list, per row: the left x of the title and of each key slot, and the row's right edge. */
  const geometry = () =>
    app.ui(`[...document.querySelectorAll(${JSON.stringify(LISTS)})].map((list) =>
      [...list.querySelectorAll(".k-menu-row")].map((row) => {
        const x = (sel) => row.querySelector(sel).getBoundingClientRect().left;
        const r = row.getBoundingClientRect();
        const keys = row.querySelector(".k-keycaps").getBoundingClientRect();
        return {
          title: x(".k-menu-row-name"),
          slots: [...row.querySelectorAll("[data-slot]")].map((s) => s.getBoundingClientRect().left),
          keysEnd: r.right - keys.right,
          wide: row.querySelector("[data-slot=key]").getBoundingClientRect().width > 48,
        };
      }))`) as Promise<{ title: number; slots: number[]; keysEnd: number; wide: boolean }[][]>;
  const rowOf = (title: string, list = 0) =>
    `[...document.querySelectorAll(${JSON.stringify(LISTS)})[${list}].querySelectorAll(".k-menu-row")].find((r) => r.querySelector(".k-menu-row-name").textContent === ${JSON.stringify(title)})`;

  it("On the right: shortcut key caps, flush right, with fixed Ctrl/Alt/Shift/key slots and never truncated.", async () => {
    await app.ui(
      `(document.querySelector("[data-kit-menurows]").scrollIntoView({ block: "start" }), true)`,
    );
    await layoutSettled(app, "[data-kit-menurows]");
    const lists = await geometry();
    expect(lists).toHaveLength(2);
    for (const all of lists) {
      // a key name wider than its slot widens that row's key slot (tested below): the rest line up
      const rows = all.filter((r) => !r.wide);
      expect(rows.length).toBeGreaterThan(2);
      const first = rows[0] as (typeof rows)[0];
      for (const r of rows) {
        // every title starts at the same x, every slot of the keys too, down the list
        expectSamePx(r.title, first.title, "title x");
        expectSamePx(r.slots, first.slots, "slot x");
        // flush right: the keys end where the row's padding starts, on every row
        expectSamePx(r.keysEnd, first.keysEnd, "keys end");
      }
    }
    // the one long key ("Page Down"): its slot widens to fit it, the keys stay flush right, and
    // the modifiers move left by just the extra width
    const wide = lists[0]?.filter((r) => r.wide) ?? [];
    expect(wide).toHaveLength(1);
    const [w, base] = [wide[0], lists[0]?.find((r) => !r.wide)] as [
      (typeof wide)[0],
      (typeof wide)[0],
    ];
    expectSamePx(w.keysEnd, base.keysEnd, "keys end");
    const extra = (base.slots[3] as number) - (w.slots[3] as number);
    expect(extra).toBeGreaterThan(0);
    expectSamePx(
      w.slots.map((x) => x + extra),
      base.slots,
      "slot x",
    );
    // never truncated: each cap shows whole, inside its slot, in both lists
    const caps =
      (await app.ui(`[...document.querySelectorAll("[data-kit-menurows] .k-kbd--cap")].map((c) => {
      const slot = c.parentElement.getBoundingClientRect(), r = c.getBoundingClientRect();
      return { text: c.textContent, whole: c.scrollWidth <= c.clientWidth, inside: r.left >= slot.left && r.right <= slot.right };
    })`)) as { text: string; whole: boolean; inside: boolean }[];
    expect(caps.length).toBeGreaterThan(8);
    for (const c of caps) expect(c, c.text).toEqual({ text: c.text, whole: true, inside: true });
    // Ctrl+Alt+Shift+R fits whole at 390 px, every cap in its slot, no ellipsis
    expect(
      await app.ui(
        `[...${rowOf("Refresh Checks", 1)}.querySelectorAll(".k-kbd--cap")].map((c) => c.textContent)`,
      ),
    ).toEqual(["Ctrl", "Alt", "Shift", "R"]);
  });

  it("The fixed modifier slots leave gaps, macOS style.", async () => {
    // F11 and Ctrl+Alt+Shift+R: the key caps start at the same x, the empty slots keep their room
    const key = (title: string) =>
      app.ui(
        `${rowOf(title)}.querySelector("[data-slot=key] .k-kbd").getBoundingClientRect().left`,
      );
    expectSamePx(await key("Full Screen"), await key("Refresh Checks"), "key cap x");
    expect(
      await app.ui(
        `[...${rowOf("Full Screen")}.querySelectorAll("[data-slot]")].map((s) => s.getBoundingClientRect().width > 0)`,
      ),
    ).toEqual([true, true, true, true]);
  });

  it("a cut title fades out, with no ellipsis; a whole title has no fade", async () => {
    const LONG = "Safe Zones: Agency brand kit for vertical stories, reels and shorts";
    const name = (title: string, list = 0) =>
      `${rowOf(title, list)}.querySelector(".k-menu-row-name")`;
    const look = (title: string, list = 0) =>
      app.ui(`(() => { const n = ${name(title, list)}, s = getComputedStyle(n);
        return { cut: n.scrollWidth > n.clientWidth, mask: s.webkitMaskImage !== "none" || s.maskImage !== "none",
          overflow: s.textOverflow, text: n.textContent }; })()`);
    expect(await look(LONG)).toEqual({ cut: true, mask: true, overflow: "clip", text: LONG });
    // a title that fits is never faded, even where the value slot had to give up room for it
    // (at 390 px, "Interface Size" and its value share a block narrower than both at full size)
    expect(await look("Interface Size", 1)).toEqual({
      cut: false,
      mask: false,
      overflow: "clip",
      text: "Interface Size",
    });
    expect(await look("Loop Playback")).toEqual({
      cut: false,
      mask: false,
      overflow: "clip",
      text: "Loop Playback",
    });
  });

  it("After the title, small and dim: the opens-elsewhere arrow, then the setting's current value.", async () => {
    const shown = (title: string, list = 0) =>
      app.ui(`(() => { const v = ${rowOf(title, list)}.querySelector(".k-menu-row-value");
        return { text: v.textContent, visible: getComputedStyle(v).visibility === "visible" }; })()`);
    expect(await shown("Interface Size")).toEqual({ text: "110%", visible: true });
    // a value that doesn't fit whole is absent, never a stub like "D…"
    expect(await shown("Language of menus, dialogs and every other word")).toEqual({
      text: "Deutsch",
      visible: false,
    });
    // ...and is still read: a visually hidden copy is in the row's name
    expect(
      await app.ui(
        `[...${rowOf("Language of menus, dialogs and every other word")}.querySelectorAll(".k-visually-hidden")].map((v) => v.textContent)`,
      ),
    ).toEqual(["Deutsch"]);
    expect(await shown("Time Format")).toEqual({
      text: "Timecode with frames and fields",
      visible: false,
    });
    // the arrow comes before the value, each after the title
    expect(
      await app.ui(`(() => { const r = ${rowOf("Interface Size")}, x = (s) => r.querySelector(s).getBoundingClientRect().left;
        return x(".k-menu-row-name") < x(".k-menu-row-opens") && x(".k-menu-row-opens") < x(".k-menu-row-value"); })()`),
    ).toBe(true);
  });

  it("a value that changes width moves nothing: not the title's cut point, not the keys", async () => {
    // the value slot is one width whatever the value, so neither a whole nor a cut title moves
    for (const [title, list] of [
      ["Interface Size", 0],
      ["Language of menus, dialogs and every other word", 0],
      ["Include System Info", 1],
    ] as const)
      expect(
        await app.ui(`(() => { const r = ${rowOf(title, list)}, v = r.querySelector(".k-menu-row-value");
          const at = () => JSON.stringify([".k-menu-row-name", ".k-menu-row-value", ".k-keycaps"].map((s) => {
            const b = r.querySelector(s).getBoundingClientRect(); return [b.left, b.width]; }));
          const was = v.textContent, before = at(), seen = [];
          for (const t of ["On", "Off", "90%", "100%", "Deutsch"]) { v.textContent = t; seen.push(at()); }
          v.textContent = was;
          return seen.every((s) => s === before); })()`),
        title,
      ).toBe(true);
  });
});

/**
 * A floating tip stays at its anchor while the page scrolls under it (use-anchored.ts): the
 * showcase holds one ColorField in its error, its tip always up. Scrolling the showcase (a scroll
 * container, not the window) moves the field; the tip must move with it.
 *
 * Each test starts by scrolling the field to the middle of the showcase, never from the top: how
 * far down the field sits depends on the window, and a window can be shorter than asked (the
 * Windows runner's 1024x768 desktop shrinks the 1600 px one, leaving the field out of view at the
 * top, so its tip rightly hid). The tests run in that size everywhere so Linux sees it too.
 */
describe("floating tips follow their anchor", () => {
  beforeAll(() => app.resize(1024, 768));
  afterAll(() => app.resize(...SIZE));
  const gapUnder = `(() => {
    const tip = document.querySelector(".k-inline-num-error");
    const field = document.querySelector("[aria-describedby='" + tip.id + "']");
    return Math.round(tip.getBoundingClientRect().top - field.getBoundingClientRect().bottom);
  })()`;
  const scroll = (y: number) =>
    app.ui(
      `(document.querySelector(".k-kit").scrollTop = ${y}, document.querySelector(".k-kit").scrollTop)`,
    );
  /** Scrolls the held error tip's field to the middle of the showcase; the showcase's scrollTop. */
  const fieldToMiddle = async () => {
    await app.ui("(document.activeElement?.blur(), true)");
    await app.waitFor(`document.querySelectorAll(".k-inline-num-error").length === 1`, {
      label: "the held error tip is up",
    });
    return (await app.ui(`(() => {
      const tip = document.querySelector(".k-inline-num-error");
      document.querySelector("[aria-describedby='" + tip.id + "']").scrollIntoView({ block: "center" });
      return document.querySelector(".k-kit").scrollTop;
    })()`)) as number;
  };

  it("a held error tip keeps its place under its field when the page scrolls", async () => {
    const start = await fieldToMiddle();
    await layoutSettled(app, ".k-inline-num-error");
    const gap = (await app.ui(gapUnder)) as number;
    const top0 = (await app.ui(
      `document.querySelector(".k-inline-num-error").getBoundingClientRect().top`,
    )) as number;
    const moved = ((await scroll(start + 120)) as number) - start;
    expect(moved).toBeGreaterThan(0);
    await app.waitFor(`${gapUnder} === ${gap}`, { label: "the tip followed its field" });
    expect(
      await app.ui(`document.querySelector(".k-inline-num-error").getBoundingClientRect().top`),
    ).toBeCloseTo(top0 - moved, 0);
    await scroll(start);
    await app.waitFor(`${gapUnder} === ${gap}`, { label: "and back" });
  });

  it("a tip whose anchor is scrolled out of its scroll container hides, though still inside the window", async () => {
    const kit = `document.querySelector(".k-kit")`;
    const field = `document.querySelector("[aria-describedby='" + document.querySelector(".k-inline-num-error").id + "']")`;
    const tipShown = `getComputedStyle(document.querySelector(".k-inline-num-error")).visibility === "visible"`;
    const start = await fieldToMiddle();
    await app.waitFor(tipShown, { label: "the tip shows" });
    // Make the showcase end above the field: the field is clipped by it, yet still inside the
    // window (its rectangle is on screen). A scroll then places the tip again.
    const fieldTop = (await app.ui(`${field}.getBoundingClientRect().top`)) as number;
    const kitTop = (await app.ui(`${kit}.getBoundingClientRect().top`)) as number;
    await app.ui(`(${kit}.style.height = "${Math.round(fieldTop - kitTop - 60)}px", true)`);
    try {
      expect(await scroll(start + 1)).toBe(start + 1);
      await app.waitFor(`!(${tipShown})`, { label: "the tip hid with its clipped field" });
      const r = (await app.ui(`(() => { const r = ${field}.getBoundingClientRect();
        return [r.top, r.bottom, ${kit}.getBoundingClientRect().bottom, innerHeight]; })()`)) as number[];
      const [top, bottom, kitBottom, winH] = r as [number, number, number, number];
      expect(top).toBeGreaterThanOrEqual(kitBottom);
      expect(bottom).toBeLessThanOrEqual(winH);
    } finally {
      await app.ui(`(${kit}.style.height = "", true)`);
      await scroll(start);
    }
    await app.waitFor(tipShown, { label: "the tip shows again once its field is back" });
  });
});

/**
 * InlineNumber's field form (look page option D) in the real window, on the showcase's fields,
 * after the shots (they change the fields' values): the pointer and keys the unit tests can't
 * reach. Fields, in order: X (px, open range), Rotation (step 0.5, -3600..3600), Letter spacing
 * (mixed, a cut name), Blur (disabled). Each test sets the values it starts from, so any one of
 * them runs alone; only the mixed test uses Letter spacing's value.
 */
describe("InlineNumber field in the real window", () => {
  const FIELD = "[data-kit-fields] > .k-inline-num--field";
  const part = (i: number, sel: string) => JSON.stringify(`${FIELD}:nth-child(${i + 1}) ${sel}`);
  const input = (i: number) => `document.querySelector(${part(i, ".k-inline-num-field")})`;
  const value = (i: number) => app.ui(`${input(i)}.value`);
  const typing = (i: number) => app.ui(`document.activeElement === ${input(i)}`);
  const rect = async (i: number, sel: string) =>
    (await app.ui(`(() => { const r = document.querySelector(${part(i, sel)}).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height]; })()`)) as [number, number, number, number];
  const centre = async (i: number, sel: string): Promise<[number, number]> => {
    const r = await rect(i, sel);
    return [Math.round(r[0] + r[2] / 2), Math.round(r[1] + r[3] / 2)];
  };
  type Mod = Extract<KeyModifier, "shift" | "control">;
  const key = (keyCode: string, modifiers: Mod[] = []) => press(app, keyCode, modifiers);
  const type = (text: string) => typeText(app, text);
  const clickBox = (i: number) =>
    clickOn(app, { js: `document.querySelector(${part(i, ".k-inline-num-box")})` });
  /** Presses at `from`, moves right by `dx` in 4 px moves holding `modifiers`, releases. */
  const scrubBy = async ([x, y]: [number, number], dx: number, modifiers: Mod[] = []) => {
    app.press([x, y]);
    app.moveHeld([x + dx, y], { modifiers, steps: Math.max(1, Math.floor(dx / 4)) });
    app.release([x + dx, y]);
    await app.settle();
  };
  const shows = (i: number, text: string) =>
    app.waitFor(`${input(i)}.value === ${JSON.stringify(text)}`, {
      label: `field ${i} shows ${text}`,
    });
  /** Sets field `i` by typing, as a user would, and leaves it unfocused. */
  const set = async (i: number, text: string, shown = text) => {
    await app.ui(`(${input(i)}.focus(), ${input(i)}.select(), true)`);
    type(text);
    key("Enter");
    await shows(i, shown);
    await app.ui("(document.activeElement.blur(), true)");
    await app.waitFor(`document.activeElement !== ${input(i)}`, { label: "blurred" });
  };

  it("a click on the box types: Enter keeps, the focus goes back, the width holds", async () => {
    await set(0, "640");
    const before = await rect(0, ".k-inline-num-box");
    await clickBox(0);
    await vi.waitFor(async () => expect(await typing(0)).toBe(true), { timeout: INPUT_WAIT_MS });
    // the value is selected, so typing replaces it
    expect(await app.ui(`${input(0)}.selectionEnd - ${input(0)}.selectionStart`)).toBe(3);
    type("-1234");
    expect(await rect(0, ".k-inline-num-box")).toEqual(before);
    key("Enter");
    await shows(0, "-1234");
    expect(await typing(0)).toBe(false);
    expect(await rect(0, ".k-inline-num-box")).toEqual(before);
  });

  it("units show whole in their slot", async () => {
    for (const i of [0, 1, 2])
      expect(
        await app.ui(`(() => { const u = document.querySelector(${part(i, ".k-inline-num-unit")});
          return u.scrollWidth <= u.clientWidth; })()`),
      ).toBe(true);
  });

  it("a value wider than the room grows left over the name; nothing else moves", async () => {
    await set(0, "1");
    const name = await rect(0, ".k-inline-num-name");
    const box = await rect(0, ".k-inline-num-box");
    const next = await rect(1, ".k-inline-num-name");
    const zIndex = () =>
      app.ui(`getComputedStyle(document.querySelector(${part(0, ".k-inline-num-box")})).zIndex`);
    // at rest and within its room, the box is not raised over its neighbours
    expect(await zIndex()).toBe("auto");
    await clickBox(0);
    await vi.waitFor(async () => expect(await typing(0)).toBe(true), { timeout: INPUT_WAIT_MS });
    type("-1234567890");
    await app.waitFor(`${input(0)}.value === "-1234567890"`, { label: "typed" });
    // while typing, the caret has a character of room: the first character is never cut off
    expect(
      await app.ui(
        `${input(0)}.scrollWidth <= ${input(0)}.clientWidth && ${input(0)}.scrollLeft === 0`,
      ),
    ).toBe(true);
    key("Enter");
    await shows(0, "-1234567890");
    const wide = await rect(0, ".k-inline-num-box");
    // the right edge holds, the box grew to the left, and its minus sign shows
    expectSamePx(wide[0] + wide[2], box[0] + box[2], "right edge");
    expect(wide[2]).toBeGreaterThan(box[2]);
    expect(await app.ui(`${input(0)}.scrollWidth <= ${input(0)}.clientWidth`)).toBe(true);
    expect(await rect(0, ".k-inline-num-name")).toEqual(name);
    expect(await rect(1, ".k-inline-num-name")).toEqual(next);
    // wider than its room: raised over the name it covers
    await app.ui("(document.activeElement.blur(), true)");
    expect(await zIndex()).toBe("1");
  });

  it("Esc while typing puts the value back, and the click away after it keeps nothing", async () => {
    await set(0, "640");
    await clickBox(0);
    await vi.waitFor(async () => expect(await typing(0)).toBe(true), { timeout: INPUT_WAIT_MS });
    type("5");
    await shows(0, "5"); // the keys are queued input: wait for them, not for the next read
    key("Escape");
    await shows(0, "640");
    expect(await typing(0)).toBe(false);
  });

  it("dragging the name scrubs: 4 px a step, Shift ten, Ctrl a tenth", async () => {
    await set(0, "0");
    const at = await centre(0, ".k-inline-num-name");
    await scrubBy(at, 40);
    expect(await value(0)).toBe("10");
    await scrubBy(at, 8, ["shift"]);
    expect(await value(0)).toBe("30");
    await set(1, "0", "0.0");
    await scrubBy(await centre(1, ".k-inline-num-name"), 40, ["control"]);
    // ten steps of a tenth of 0.5
    expect(await value(1)).toBe("0.5");
    expect(await typing(0)).toBe(false);
    expect(await typing(1)).toBe(false);
  });

  // Enter with nothing typed (or the same text typed again) keeps the value selected for the next
  // entry; a select() left owed must not run after the field lost the focus: it took it back.
  it("Enter with nothing changed, then a move away: the focus stays away", async () => {
    await set(0, "7");
    for (const typed of ["", "7"]) {
      await app.ui(`(${input(0)}.focus(), ${input(0)}.select(), true)`);
      type(typed);
      key("Enter");
      await app.settle();
      expect(await typing(0)).toBe(true);
      await app.ui("(document.activeElement.blur(), true)");
      await app.settle();
      expect(await typing(0), `after "${typed}"`).toBe(false);
    }
  });

  it("Esc ends a scrub: the moves and the release after it change nothing, one end (false)", async () => {
    await set(0, "0");
    const gestures = () =>
      app.ui(`document.querySelector("[data-kit-fields]").dataset.kitGestures ?? ""`);
    await app.ui(`(delete document.querySelector("[data-kit-fields]").dataset.kitGestures, true)`);
    const [x, y] = await centre(0, ".k-inline-num-name");
    app.press([x, y]);
    app.moveHeld([x + 40, y], { steps: 10 });
    await shows(0, "10");
    key("Escape");
    await shows(0, "0");
    app.moveHeld([x + 80, y], { steps: 10 });
    app.release([x + 80, y]);
    await app.settle();
    expect(await value(0)).toBe("0");
    expect(await gestures()).toBe("start end:false");
    expect(await typing(0)).toBe(false);
  });

  it("while typing, dragging the name keeps a valid entry and scrubs from it", async () => {
    await set(0, "0");
    // the showcase holds one colour field in its error: its tip is always there
    const heldTips = (await app.ui(
      "document.querySelectorAll('.k-inline-num-error').length",
    )) as number;
    await clickBox(0);
    await vi.waitFor(async () => expect(await typing(0)).toBe(true), { timeout: INPUT_WAIT_MS });
    type("5");
    await scrubBy(await centre(0, ".k-inline-num-name"), 40);
    expect(await value(0)).toBe("15");
    // an entry that is not a value is dropped, with no error on the way
    await clickBox(0);
    await vi.waitFor(async () => expect(await typing(0)).toBe(true), { timeout: INPUT_WAIT_MS });
    type("abc");
    await scrubBy(await centre(0, ".k-inline-num-name"), 40);
    expect(await value(0)).toBe("25");
    expect(await app.ui("document.querySelectorAll('.k-inline-num-error').length")).toBe(heldTips);
    await app.ui("(document.activeElement.blur(), true)");
  });

  it("a press on the box that moves less than 4 px still types; more scrubs; Esc restores", async () => {
    await set(1, "12.5");
    const [x, y] = await centre(1, ".k-inline-num-box");
    await app.drag([x, y], [x + 3, y], { steps: 3 });
    await vi.waitFor(async () => expect(await typing(1)).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await value(1)).toBe("12.5");
    key("Escape");
    await vi.waitFor(async () => expect(await typing(1)).toBe(false), { timeout: INPUT_WAIT_MS });
    // past the threshold it scrubs, and Esc before letting go puts the start value back
    await app.drag([x, y], [x + 40, y], { steps: 10, esc: true });
    expect(await value(1)).toBe("12.5");
    expect(await typing(1)).toBe(false);
    await app.drag([x, y], [x + 40, y], { steps: 10 });
    expect(await value(1)).toBe("17.5");
  });

  it("with keyboard focus: arrows (Shift ten, Ctrl a tenth), PageUp/Down, Home/End, typing", async () => {
    await set(1, "17.5");
    await app.ui(`(${input(1)}.focus(), true)`);
    key("Down");
    await shows(1, "17.0");
    key("Down", ["shift"]);
    await shows(1, "12.0");
    key("Up", ["control"]);
    await shows(1, "12.1");
    key("PageDown");
    await shows(1, "7.1");
    key("Home");
    await shows(1, "-3600.0");
    key("End");
    await shows(1, "3600.0");
    type("42");
    key("Enter");
    await shows(1, "42.0");
    // the keyboard put the focus here: it stays, the value selected for the next entry
    expect(await typing(1)).toBe(true);
    await app.ui("(document.activeElement.blur(), true)");
  });

  it("the mixed field shows a dash; typing sets one value", async () => {
    expect(await value(2)).toBe("–");
    await clickBox(2);
    await vi.waitFor(async () => expect(await typing(2)).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await value(2)).toBe("");
    type("1.5");
    key("Enter");
    await shows(2, "1.50");
  });

  it("a cut name ends in an ellipsis inside its column", async () => {
    // Whether "Letter spacing" fits the 84 px column depends on the system font (Noto Sans
    // cuts it, the narrower Segoe UI on Windows does not), so the column is narrowed to half
    // the name's width in the real font: the name is cut on every system.
    const name = `document.querySelector(${part(2, ".k-inline-num-name")})`;
    const fieldEl = `${name}.closest(".k-inline-num--field")`;
    const natural = (await app.ui(`${name}.scrollWidth`)) as number;
    await app.ui(
      `(${fieldEl}.style.setProperty("--k-num-name-w", "${Math.floor(natural / 2)}px"), true)`,
    );
    try {
      // the cut name moves into its tooltip's anchor (a new element, measured after a render)
      await app.waitFor(`${name}.parentElement.classList.contains("k-tip-anchor")`, {
        label: "the cut name has its tooltip",
      });
      const [nameX, , nameW] = await rect(2, ".k-inline-num-name");
      const [boxX] = await rect(2, ".k-inline-num-box");
      expect(nameX + nameW).toBeLessThanOrEqual(boxX);
      expect(
        await app.ui(
          `(() => { const n = ${name}; return n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === "ellipsis"; })()`,
        ),
      ).toBe(true);
    } finally {
      await app.ui(`(${fieldEl}.style.removeProperty("--k-num-name-w"), true)`);
      await app.settle();
    }
  });

  it("a disabled field takes no focus, no typing and no scrub", async () => {
    expect(await app.ui(`${input(3)}.disabled`)).toBe(true);
    await clickBox(3);
    await scrubBy(await centre(3, ".k-inline-num-name"), 40);
    expect(await typing(3)).toBe(false);
    expect(await value(3)).toBe("0");
  });
});

/**
 * The Scrubber's range in the real window, on the showcase's second scrubber (450 frames, in 60,
 * out 330), after the shots: the brackets keep in before out, by pointer and by keys, and Esc
 * puts a dragged bracket back. Each test sets the range it starts from by keys.
 */
describe("Scrubber range in the real window", () => {
  const SCRUB = "[data-kit-scrubbers] > .k-scrubber:nth-child(2)";
  const IN = `${SCRUB} .k-scrubber-handle--in`;
  const OUT = `${SCRUB} .k-scrubber-handle--out`;
  const now = async (sel: string) =>
    Number(
      await app.ui(`document.querySelector(${JSON.stringify(sel)}).getAttribute("aria-valuenow")`),
    );
  const box = async (sel: string) =>
    (await app.ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height]; })()`)) as [number, number, number, number];
  const key = (keyCode: string, modifiers: "shift"[] = []) => press(app, keyCode, modifiers);
  /** Focuses a bracket by script (as Tab would) and waits for its value. */
  const focus = (sel: string) =>
    app.ui(`(document.querySelector(${JSON.stringify(sel)}).focus(), true)`);
  const until = (sel: string, n: number, label: string) =>
    app.waitFor(
      `document.querySelector(${JSON.stringify(sel)}).getAttribute("aria-valuenow") === "${n}"`,
      { label },
    );
  /** Puts the range back to 60..330 with the keys. */
  const reset = async () => {
    await focus(OUT);
    key("End");
    await until(OUT, 449, "out at the end");
    await focus(IN);
    key("Home");
    await until(IN, 0, "in at the start");
    for (let i = 0; i < 2; i++) key("Right", ["shift"]);
    await until(IN, 60, "in at 60 (Shift steps a second, 30 frames)");
    await focus(OUT);
    for (let i = 0; i < 4; i++) key("Left", ["shift"]);
    await until(OUT, 329, "out at 329");
    key("Right");
    await until(OUT, 330, "out at 330");
    await app.ui("(document.activeElement.blur(), true)");
  };

  it("keys: a bracket moves a frame (Shift, PageUp and PageDown a second) and stops a frame short of the other", async () => {
    await reset();
    await focus(IN);
    key("PageUp");
    await until(IN, 90, "PageUp moves a second");
    key("PageDown");
    await until(IN, 60, "PageDown moves a second back");
    key("End");
    await until(IN, 329, "the in point stops before the out point");
    await focus(OUT);
    key("Home");
    await until(OUT, 330, "the out point stops after the in point");
    expect(await now(IN)).toBe(329);
  });

  it("dragging the in bracket past the out point stops it a frame before; nothing else moves", async () => {
    await reset();
    const ruler = await box(`${SCRUB} .k-scrubber-ruler`);
    const outBox = await box(OUT);
    const [x, y, w, h] = await box(IN);
    const from: [number, number] = [Math.round(x + w / 2), Math.round(y + h / 2)];
    app.press(from);
    const far = Math.round(ruler[0] + ruler[2] * 0.95);
    app.moveHeld([far, from[1]], { steps: Math.max(1, Math.round((far - from[0]) / 20)) });
    await until(IN, 329, "the in point stops a frame before the out point");
    expect(await box(OUT)).toEqual(outBox);
    expect(await box(`${SCRUB} .k-scrubber-ruler`)).toEqual(ruler);
    app.release([far, from[1]]);
    await app.settle();
    expect(await now(IN)).toBe(329);
  });

  it("Esc during a bracket drag puts it back", async () => {
    await reset();
    const [x, y, w, h] = await box(OUT);
    const from: [number, number] = [Math.round(x + w / 2), Math.round(y + h / 2)];
    app.press(from);
    app.moveHeld([from[0] + 60, from[1]]);
    await app.waitFor(
      `document.querySelector(${JSON.stringify(OUT)}).getAttribute("aria-valuenow") !== "330"`,
      { label: "the out point moved" },
    );
    key("Escape");
    await until(OUT, 330, "Esc puts the out point back");
    // the drag is over: moving on and letting go change nothing
    app.moveHeld([from[0] + 120, from[1]], { steps: 3 });
    app.release([from[0] + 120, from[1]]);
    await app.settle();
    expect(await now(OUT)).toBe(330);
  });

  it("Esc ends a playhead drag: the moves and the release after it change nothing, one end (false)", async () => {
    const FIRST = "[data-kit-scrubbers] > .k-scrubber:nth-child(1) .k-scrubber-ruler";
    const box1 = "document.querySelector('[data-kit-scrubbers]')";
    await app.ui(`(delete ${box1}.dataset.kitGestures, true)`);
    const start = await now(FIRST);
    const [x, y, w, h] = await box(FIRST);
    const at: [number, number] = [Math.round(x + w * 0.2), Math.round(y + h / 2)];
    app.press(at);
    app.moveHeld([Math.round(x + w * 0.5), at[1]], { steps: 5 });
    await app.waitFor(
      `document.querySelector(${JSON.stringify(FIRST)}).getAttribute("aria-valuenow") !== "${start}"`,
      { label: "the playhead moved" },
    );
    key("Escape");
    await until(FIRST, start, "Esc puts the playhead back");
    app.moveHeld([Math.round(x + w * 0.8), at[1]], { steps: 5 });
    app.release([Math.round(x + w * 0.8), at[1]]);
    await app.settle();
    expect(await now(FIRST)).toBe(start);
    expect(await app.ui(`${box1}.dataset.kitGestures`)).toBe("start end:false");
  });
});

function compareShotInMemory(a: Buffer, b: Buffer): { differing: number } {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  if (x.width !== y.width || x.height !== y.height) return { differing: Infinity };
  return {
    differing: pixelmatch(x.data, y.data, undefined, x.width, x.height, MATCH_OPTIONS),
  };
}
