/**
 * What the dock remembers: the first layout, the saved one, bad settings files, saved presets
 * and the Compact suggestion.
 */
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type AppHarness, needsFullSize, press, typeText } from "./app-harness.js";
import {
  apps,
  barLabels,
  groupRect,
  L,
  launchDock,
  OPEN,
  presets,
  RAISED,
  type Rect,
  SIZES,
  shot,
  tmpUserData,
} from "./layout-app.js";
import { chooseMenuItem, closeMenu } from "./menu-bar.js";

const until = (a: AppHarness, js: string) => a.waitFor(js);

describe.each(SIZES)("layout at %ix%i", (width, height) => {
  const { start, relaunch } = launchDock(width, height);

  it("Edit preset at large size shows Live Checks with Assets behind it, Preview, Inspector, Timeline", async () => {
    const a = await start();
    // panel contents render a moment after their tabs
    await until(a, "!!document.querySelector('[data-panel-body=timeline]')");
    expect(await a.ui(OPEN)).toEqual(["assets", "checks", "inspector", "preview", "timeline"]);
    const [pr, pv, ins, tl] = (await Promise.all(
      ["checks", "preview", "inspector", "timeline"].map((id) => a.ui(groupRect(id))),
    )) as Rect[];
    if (!pr || !pv || !ins || !tl) throw new Error("a panel is not shown");
    expect(pr.x + pr.w).toBeLessThanOrEqual(pv.x + 1);
    expect(pv.x + pv.w).toBeLessThanOrEqual(ins.x + 1);
    expect(pv.w).toBeGreaterThan(pr.w);
    expect(tl.y).toBeGreaterThanOrEqual(pv.y + pv.h - 1);
    expect(tl.w).toBeGreaterThan(pr.w + pv.w + ins.w - 4); // full width
    // every panel of the preset is the real one: no placeholder is left
    expect(await a.ui("document.querySelectorAll('[data-placeholder]').length")).toBe(0);
    await shot(a, `task-7-edit-${width}x${height}.png`);
  });

  it("layout saved and restored across relaunch", async () => {
    const a = await start(tmpUserData());
    await a.ui(`${L}.closePanel("inspector")`);
    await until(
      a,
      `window.kinetic.state.get().then(s => !!s.layout && !s.layout.panels.inspector)`,
    );
    const b = await relaunch(a);
    expect(await b.ui(OPEN)).toEqual(["assets", "checks", "preview", "timeline"]);
  });

  it.each([
    ["a quit", (a: AppHarness) => a.quit()],
    ["closing the window", (a: AppHarness) => a.closeToQuit()],
  ])(
    "a layout change made just before %s is kept (the ending saves the page's autosave)",
    async (_by, end) => {
      const a = await start(tmpUserData());
      await a.whenSettled();
      // the autosave is held, so only the ending (endRun asks the page) can write this change
      await a.ui(`(${L}.holdAutosave(true), ${L}.closePanel("inspector"))`);
      const dir = a.userDataDir;
      apps.splice(apps.indexOf(a), 1);
      await end(a);
      const b = await start(dir);
      expect(await b.ui(OPEN)).toEqual(["assets", "checks", "preview", "timeline"]);
    },
  );

  it("corrupt saved layout → Edit preset + notice", async () => {
    const dir = tmpUserData();
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 1, layout: { grid: { root: { type: "branch", data: [] } } } }),
    );
    const a = await start(dir);
    expect(await a.ui(OPEN)).toEqual(["assets", "checks", "inspector", "preview", "timeline"]);
    await until(a, `${RAISED}.some((t) => t.includes("Couldn't read the saved layout"))`);
  });

  it("an old saved layout with a problems panel restores it as checks", async () => {
    const dir = tmpUserData();
    const leaf = (id: string, views: string[], size: number) => ({
      type: "leaf",
      data: { views, activeView: views[0], id },
      size,
    });
    const panel = (id: string, title: string) => ({ id, contentComponent: id, title });
    const old = {
      grid: {
        root: {
          type: "branch",
          size: 800,
          data: [
            {
              type: "branch",
              size: 500,
              data: [
                leaf("2", ["problems"], 300),
                leaf("1", ["preview"], 700),
                leaf("3", ["inspector"], 280),
              ],
            },
            leaf("4", ["timeline"], 300),
          ],
        },
        width: 1280,
        height: 800,
        orientation: "VERTICAL",
      },
      panels: {
        problems: panel("problems", "Problems"),
        preview: panel("preview", "Preview"),
        inspector: panel("inspector", "Inspector"),
        timeline: panel("timeline", "Timeline"),
      },
      activeGroup: "1",
    };
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, layout: old }));
    const a = await start(dir);
    expect(await a.ui(OPEN)).toEqual(["checks", "inspector", "preview", "timeline"].sort());
    expect(
      await a.ui(`document.querySelector('[data-dock] .k-tab[data-panel="checks"]')?.textContent`),
    ).toContain("Live Checks");
    // The saved layout was kept, not replaced by the Edit preset plus a notice.
    expect(await a.ui(`${RAISED}.some((t) => t.includes("Couldn't read the saved layout"))`)).toBe(
      false,
    );
  });

  it("an unreadable settings file is reset with a notice, shown once", async () => {
    const dir = tmpUserData();
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const a = await start(dir);
    const NOTICE = `${RAISED}.filter((t) => t.includes("settings.json was damaged; reset to defaults"))`;
    await until(a, `${NOTICE}.length >= 1`);
    expect(await a.ui(`${NOTICE}.length`)).toBe(1);
    expect(await a.ui("window.kinetic.settings.notice()")).toBeNull();
  });

  // chmod 0o000 makes nothing unreadable on Windows (nor for root)
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a settings file the app may not read → the app starts with defaults and says so",
    async () => {
      const dir = tmpUserData();
      const file = join(dir, "settings.json");
      writeFileSync(file, JSON.stringify({ version: 1, uiScale: 1.5 }));
      chmodSync(file, 0o000);
      try {
        const a = await start(dir);
        await until(a, `${RAISED}.some((t) => t.includes("Couldn't read your settings"))`);
        expect(
          await a.ui(
            `window.kinetic.settings.all().then(s => s.user["kinetic.appearance.uiScale"])`,
          ),
        ).toBeUndefined();
      } finally {
        chmodSync(file, 0o644);
      }
    },
  );

  it("a user preset saved before the rename (panel id 'problems') loads with Live Checks", async () => {
    const a = await start();
    await a.ui(`(() => {
      const old = JSON.parse(JSON.stringify(${L}.serialize()).replaceAll('"checks"', '"problems"'));
      ${L}.setUserPresets([{ name: "Old", layout: old }]);
      return 0; })()`);
    expect(await a.ui(`${L}.applyPreset("Old")`)).toBe(true);
    expect(await a.ui(`${L}.openPanels()`)).toContain("checks");
    expect(await a.ui(`${L}.openPanels()`)).not.toContain("problems");
  });

  it("Compact is suggested once when the window is narrower than 1400 px; 'Don't Ask Again' persists", async (ctx) => {
    const a = await start(tmpUserData());
    await needsFullSize(a, [width, height], ctx);
    const SUGGESTION = `[...document.querySelectorAll('.k-toast')].filter(t => t.textContent.includes("Use Compact"))`;
    // The suggestion is decided as the saved layout is restored (Dock.tsx suggestCompactOnce),
    // which start() has waited for; settle() lets a toast it raised render.
    if (width >= 1400) {
      await a.settle();
      expect(await a.ui(`${SUGGESTION}.length`)).toBe(0);
      return;
    }
    await until(a, `${SUGGESTION}.length === 1`);
    await a.resize(1100, 700); // still narrow: no second suggestion
    await until(a, "innerWidth <= 1100");
    await a.settle(); // the page's resize handling has run and rendered
    expect(await a.ui(`${SUGGESTION}.length`)).toBe(1);
    await a.ui(
      `[...${SUGGESTION}[0].querySelectorAll('button')].find(b => b.textContent === "Don't Ask Again").click()`,
    );
    await until(a, "window.kinetic.state.get().then(s => s.dismissedCompactHint === true)");
    expect(await a.ui(`${SUGGESTION}.length`)).toBe(0);
    const b = await relaunch(a);
    await b.settle();
    expect(await b.ui(`${SUGGESTION}.length`)).toBe(0);
  });

  it("Save current layout as preset 'Mine' → it appears in the Layout menu and restores after relaunch", async () => {
    const a = await start(tmpUserData());
    await a.ui(`${L}.closePanel("inspector")`);
    await chooseMenuItem(a, "Layout", "Save Layout Preset…");
    await until(a, "document.activeElement?.tagName === 'INPUT'");
    typeText(a, "Mine");
    press(a, "Enter");
    await until(a, "!document.querySelector('dialog[open]')");
    await until(
      a,
      `window.kinetic.settings.all().then(s => s.user["kinetic.layout.presets"] ?? []).then(p => p.some(x => x.name === 'Mine'))`,
    );
    expect(await barLabels(a, "Layout")).toContain("“Mine” Layout");
    await closeMenu(a);

    const NAME = "document.querySelector('[data-save-preset] input')";
    await a.ui(
      `document.addEventListener("focusin", () => { window.nameAtFocus ??= ${NAME}?.value; })`,
    );
    await chooseMenuItem(a, "Layout", "Save Layout Preset…");
    await until(a, `${NAME} && document.activeElement === ${NAME} && ${NAME}.value === ""`);
    // empty from the dialog's first focus on: emptied later, it drops the letters typed first
    expect(await a.ui("window.nameAtFocus")).toBe("");

    // E24: the same name again turns Save into Replace and shows the hint, in place: the button
    // keeps its width and the hint its line, so nothing in the dialog moves
    const SAVE = "document.querySelector('[data-save-button]')";
    const NOTE = "document.querySelector('[data-save-preset] .k-field-error--line')";
    const look = () =>
      a.ui(
        `(() => { const b = ${SAVE}.getBoundingClientRect(), n = ${NOTE}.getBoundingClientRect(); return { text: ${SAVE}.innerText.trim(), hint: ${NOTE}.textContent, w: b.width, x: b.x, nh: n.height, ny: n.y }; })()`,
      ) as Promise<{ text: string; hint: string; w: number; x: number; nh: number; ny: number }>;
    typeText(a, "Min");
    await until(a, `${NAME}.value === "Min"`);
    // measured once the dialog has stopped moving: its opening motion shifts every box a little
    await until(
      a,
      "document.querySelector('dialog[open]').getAnimations({ subtree: true }).length === 0",
    );
    const fresh = await look();
    expect(fresh.text).toBe("Save");
    expect(fresh.hint).toBe("");
    typeText(a, "e");
    await until(a, `${SAVE}.innerText.trim() === "Replace"`);
    const same = await look();
    expect(same.hint).toBe("Replaces the saved “Mine” layout.");
    expect(same.w).toBe(fresh.w);
    expect(same.x).toBe(fresh.x);
    expect(same.nh).toBe(fresh.nh);
    expect(same.ny).toBe(fresh.ny);
    expect(await a.ui(`${SAVE}.textContent.includes("Save")`)).toBe(true); // held, not shown
    press(a, "Enter");
    await until(a, "!document.querySelector('dialog[open]')");
    await until(a, `window.__kineticTest.toasts().includes("Layout “Mine” replaced")`);

    const b = await relaunch(a);
    await b.ui(`${L}.reset()`);
    expect(await b.ui(OPEN)).toEqual(["assets", "checks", "inspector", "preview", "timeline"]);
    await chooseMenuItem(b, "Layout", "“Mine” Layout");
    await until(b, `!${L}.openPanels().includes("inspector")`);
    expect(await b.ui(OPEN)).toEqual(["assets", "checks", "preview", "timeline"]);
    expect(await presets(b)).toHaveLength(1);
  });
});
