/**
 * The shared look: design tokens, interface size (Electron zoom from settings), visible keyboard
 * focus, and the shell frame. Set KINETIC_LOOK_SHOTS=<folder> to also save screenshots of the
 * kit showcase (#kit) at 1280x800 and 4K, for reviewing the look.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import { FIRST_CONTROL, focusBeforeContent, MENU_ROW } from "./menu-bar.js";
import { openSettingsWindow, SETTINGS_OPEN } from "./settings-window.js";

/** Where the open tooltip is drawn, against `control` (a page expression for the element it
    labels): the gap under the control, whether it lies inside the window, whether it is visible,
    and whether any ancestor could clip it or capture its fixed position (overflow or transform). */
const TIP_PLACE = (control: string) => `(() => {
  const tip = document.querySelector('[role=tooltip]'); const c = ${control};
  if (!tip || !c) return null;
  const t = tip.getBoundingClientRect(), r = c.getBoundingClientRect();
  const clippers = [];
  for (let e = tip.parentElement; e && e !== document.body; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (s.overflow !== 'visible' || s.transform !== 'none' || s.willChange.includes('transform'))
      clippers.push(e.className || e.tagName);
  }
  return { text: tip.textContent, gap: t.top - r.bottom, visible: getComputedStyle(tip).visibility,
    inside: t.left >= 0 && t.top >= 0 && t.right <= innerWidth && t.bottom <= innerHeight && t.width > 0,
    clippers };
})()`;
type TipPlace = {
  text: string;
  gap: number;
  visible: string;
  inside: boolean;
  clippers: string[];
};
/** The kit Tooltip's gap under its control (use-anchored.ts, GAP). */
const TIP_GAP = 6;
function expectTipUnder(t: TipPlace | null, text: string): void {
  expect(t).not.toBeNull();
  const p = t as TipPlace;
  expect(p.text).toBe(text);
  expect(Math.abs(p.gap - TIP_GAP)).toBeLessThanOrEqual(1);
  expect(p).toMatchObject({ visible: "visible", inside: true, clippers: [] });
}

let app: AppHarness | undefined;
const profiles: string[] = [];
async function checkNames(a: Pick<AppHarness, "axNames">, surface: string, expected?: string) {
  const { names, problems } = await a.axNames();
  expect(names.length, surface).toBeGreaterThan(0);
  if (expected) expect(names, surface).toContain(expected);
  expect.soft(problems, surface).toEqual([]);
}

afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of profiles.splice(0)) removeTestDir(d);
});

describe("look", () => {
  it("checks names on Start, with a hidden badge, and in Keyboard Shortcuts", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.waitFor("!!document.querySelector('.k-start-actions button')");
    await checkNames(app, "Start", "New Project…");
    // A counter hidden from assistive technology must not turn the same label into a new hint.
    await app.ui(`(() => {
      const badge = document.createElement("span");
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = "2";
      document.querySelector(".k-start-actions button").append(badge);
    })()`);
    await app.settle();
    await checkNames(app, "Start with a hidden badge", "New Project…");
    await app.ui("window.__kineticTest.api.runCommand('app.shortcuts').then(() => 0)");
    await app.waitFor("!!document.querySelector('dialog[open] [data-shortcut-list]')");
    await checkNames(app, "Keyboard Shortcuts", "Done");
  });

  it("checks the dock with every registered panel shown in turn", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    await app.waitFor(DOCK_READY);
    const ids = (await app.ui("window.__kineticTest.panels().map(p => p.id)")) as string[];
    expect(ids).toEqual(expect.arrayContaining(["preview", "checks", "output"]));
    for (const id of ids) {
      await app.ui(`window.__kineticLayout.showPanel(${JSON.stringify(id)}), 0`);
      const host = `[data-panel-host="${id}"]`;
      await app.waitFor(`!!document.querySelector(${JSON.stringify(host)})?.firstElementChild`, {
        label: id,
      });
      await app.whenSettled(OPEN_WAIT_MS);
      // The panel itself receives keyboard focus unless it provides a more specific target.
      const panel = `document.querySelector(${JSON.stringify(host)})`;
      expect.soft(await app.ui("window.__kineticLayout.focusActivePanel()"), id).toBe(true);
      if (!(await app.ui(`!!${panel}.querySelector("[data-autofocus]")`))) {
        const title = await app.ui(
          `document.querySelector('.k-tab[data-panel="${id}"] .k-tab-title').textContent`,
        );
        expect.soft(await app.ui(`document.activeElement === ${panel}`), id).toBe(true);
        expect.soft(await app.axNode(host), id).toMatchObject({ ignored: false, name: title });
      }
      await checkNames(app, id);
    }
  });

  it.skipIf(!realExtraWindows())("checks names in Settings' own document", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    const settings = await openSettingsWindow(app);
    await checkNames(settings, "Settings", "Search Settings");
  });

  it("tokens are defined", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    const accent = await app.ui(
      "getComputedStyle(document.documentElement).getPropertyValue('--k-accent').trim()",
    );
    expect(accent).not.toBe("");
    const names = [
      "--k-bg",
      "--k-panel",
      "--k-panel-2",
      "--k-line",
      "--k-text",
      "--k-dim",
      "--k-faint",
      "--k-accent-fill",
      "--k-ok",
      "--k-warn",
      "--k-bad",
      "--k-space-1",
      "--k-space-6",
      "--k-text-xs",
      "--k-text-xl",
      "--k-radius",
      "--k-focus",
      "--k-dur-fast",
      "--k-dur",
    ];
    const missing = await app.ui(
      `(${JSON.stringify(names)}).filter(n => !getComputedStyle(document.documentElement).getPropertyValue(n).trim())`,
    );
    expect(missing).toEqual([]);
  });

  it("interface size applies", async () => {
    const userDataDir = newProfileDir();
    try {
      const first = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir });
      let base: number;
      try {
        base = (await first.ui("window.devicePixelRatio")) as number;
        await first.ui('window.kinetic.settings.set("user", "kinetic.appearance.uiScale", 1.5)');
      } finally {
        await first.quit();
      }
      app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir });
      const scaled = (await app.ui("window.devicePixelRatio")) as number;
      expect(scaled / base).toBeCloseTo(1.5, 1);
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(userDataDir);
    }
  });

  it("setZoom changes the interface size at once", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    const base = (await app.ui("window.devicePixelRatio")) as number;
    await app.ui("window.kinetic.window.setZoom(1.25)");
    await vi.waitFor(
      async () =>
        expect(((await app?.ui("window.devicePixelRatio")) as number) / base).toBeCloseTo(1.25, 1),
      { timeout: INPUT_WAIT_MS },
    );
    await expect(app.ui("window.kinetic.window.setZoom(9)")).rejects.toThrow();
  });

  it("focus ring visible", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    await tabInto(app, FIRST_CONTROL);
    expect(await app.ui("document.activeElement?.tagName")).toBe("BUTTON");
    const ring = (await app.ui(
      "(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth]; })()",
    )) as [string, string];
    expect(ring).toEqual(["solid", "2px"]);
  });

  it("the shell frame has a menu bar slot (not on a Mac), a dock area, a status bar and toasts", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    const parts = await app.ui(
      "['.k-menubar', '.k-dock', '.k-statusbar', '.k-toasts'].map(s => !!document.querySelector(s))",
    );
    expect(parts).toEqual([MENU_ROW, true, true, true]);
  });

  it("tooltips show the shortcut", async () => {
    app = await launchApp({ size: [1280, 800] });
    // Focus what comes before the start screen (the last menu bar button), then Tab moves on to
    // its "New Project…" button, as a keyboard user would.
    await focusBeforeContent(app);
    press(app, "Tab");
    await vi.waitFor(
      async () =>
        expect(await app?.ui("document.querySelector('[role=tooltip]')?.textContent")).toBe(
          "New Project… (Ctrl+N)",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    await app.waitFor(
      "getComputedStyle(document.querySelector('[role=tooltip]')).visibility === 'visible'",
      { label: "the tooltip is placed" },
    );
    expectTipUnder(
      (await app.ui(TIP_PLACE("document.activeElement"))) as TipPlace | null,
      "New Project… (Ctrl+N)",
    );
  });
});

describe("kit behaviour", () => {
  const openKit = async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    await app.ui("location.hash = '#kit'");
    await vi.waitFor(
      async () =>
        expect(await app?.ui("!!document.querySelector('.k-dock [aria-haspopup=menu]')")).toBe(
          true,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    return app;
  };
  const focused = (a: AppHarness) =>
    a.ui(
      "(() => { const e = document.activeElement; const s = getComputedStyle(e); return { role: e.getAttribute('role'), text: e.textContent, outline: s.outlineStyle + ' ' + s.outlineWidth }; })()",
    ) as Promise<{ role: string | null; text: string; outline: string }>;

  // The shell's focus fallback puts the keyboard in the topmost open dialog (focusTopDialog,
  // kit/Dialog.tsx), on real dialogs in the page: the one shown last, its autofocus control, else
  // its first control that can take the focus other than the close X, else the X, else itself.
  it("the focus fallback's topmost dialog: shown last; a real control before the X; else the dialog", async () => {
    const a = await openKit();
    // Dialogs built in the page: each holds `html`, is shown in turn, and is closed by `clear()`.
    await a.ui(`(() => {
      window.__dialogs = [];
      window.__show = (html, order, first = false) => {
        const d = document.createElement('dialog');
        d.innerHTML = html;
        if (first) document.body.prepend(d);
        else document.body.append(d);
        d.showModal();
        d.dataset.openOrder = String(order);
        window.__dialogs.push(d);
        return d;
      };
      window.__clear = () => { for (const d of window.__dialogs.splice(0)) { d.close(); d.remove(); } return true; };
      return true;
    })()`);
    const top = (setup: string) =>
      a.ui(`(() => {
        window.__clear();
        ${setup}
        document.activeElement?.blur(); // showModal's own focus: the fallback starts from the page
        const took = window.__kineticTest.kit.focusTopDialog();
        const at = document.activeElement;
        return { took, at: at?.id || at?.tagName.toLowerCase() || null };
      })()`) as Promise<{ took: boolean; at: string | null }>;
    // shown last, not last in the page (the top layer is not page order); in it the autofocus
    // control
    expect(
      await top(`window.__show('<button id=a1>A</button>', 1);
        window.__show('<button id=b1>B</button><button id=b2 data-autofocus>B2</button>', 2, true);`),
    ).toEqual({ took: true, at: "b2" });
    // no autofocus: a hidden input and a control that can't take the focus are passed over, and
    // the close X comes after any other control
    expect(
      await top(`window.__show('<header><button id=x data-dialog-close>X</button></header>' +
        '<input id=h type=hidden><button id=gone style="display:none">Gone</button>' +
        '<button id=ok>OK</button>', 1);`),
    ).toEqual({ took: true, at: "ok" });
    // the X alone: it takes it
    expect(
      await top(
        `window.__show('<button id=x data-dialog-close>X</button><input type=hidden>', 1);`,
      ),
    ).toEqual({ took: true, at: "x" });
    // nothing that takes the focus: the dialog itself, even with no tabindex of its own
    expect(await top(`window.__show('<p>Words</p>', 1).id = 'plain';`)).toEqual({
      took: true,
      at: "plain",
    });
    // none open (or none modal): nothing takes it
    expect(
      await top(`const d = window.__show('<button id=n>N</button>', 1); d.close(); d.show();`),
    ).toMatchObject({ took: false });
    await a.ui("window.__clear()");
  });

  it("a menu opened from the keyboard focuses its first item; arrows move; Esc returns focus", async () => {
    const a = await openKit();
    await checkNames(a, "kit showcase", "Play");
    // The showcase's View menu (the MoreButton before it opens nothing there), reached by keyboard:
    // Space opens a control's menu only when the keyboard put the focus there.
    await tabInto(a, ".k-dock .k-kit-menu [aria-haspopup=menu]");
    press(a, "Space");
    await vi.waitFor(async () => expect((await focused(a)).role).toBe("menuitem"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await focused(a)).toEqual({
      role: "menuitem",
      text: "Zoom to FitShift+Z",
      outline: "solid 2px",
    });
    await checkNames(a, "View menu", "Zoom to Fit");
    press(a, "Down");
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("Actual SizeCtrl+1"), {
      timeout: INPUT_WAIT_MS,
    });
    press(a, "Down");
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("Full ScreenF11"), {
      timeout: INPUT_WAIT_MS,
    });
    press(a, "Down"); // the disabled "Reset Layout" takes focus too (aria-disabled), so it is heard
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("Reset Layout"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui("document.activeElement.getAttribute('aria-disabled')")).toBe("true");
    press(a, "Enter"); // does nothing: the menu stays open on it
    await a.settle();
    expect((await focused(a)).text).toBe("Reset Layout");
    press(a, "Down"); // wraps
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("Zoom to FitShift+Z"), {
      timeout: INPUT_WAIT_MS,
    });
    press(a, "Escape");
    await vi.waitFor(async () => expect((await focused(a)).text).toBe("View menu"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui("document.querySelectorAll('.k-menu:not(.k-menu--inline)').length")).toBe(0);
  });

  /** The segments of the showcase's segmented control `name`: text, width, checked, focused. */
  const segments = (a: AppHarness, name: string) =>
    a.ui(`[...document.querySelectorAll('[data-kit-seg=${name}] [role=radio]')].map(b => ({
      text: b.textContent, w: b.getBoundingClientRect().width,
      checked: b.getAttribute('aria-checked'), focused: b === document.activeElement }))`) as Promise<
      { text: string; w: number; checked: string; focused: boolean }[]
    >;
  const pointAt = async (a: AppHarness, js: string) => {
    const c = (await a.ui(`(() => { const r = (${js}).getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    return { x: c[0] as number, y: c[1] as number };
  };

  it("a colour field: Enter keeps a typed code, a bad one keeps its draft and shows a floating tip until Esc; a dimmed arrow keeps the focus", async () => {
    const a = await openKit();
    const FIELD = "[data-kit-colorkey] .k-colorfield:nth-child(1)";
    const hex = `document.querySelector(${JSON.stringify(`${FIELD} .k-colorfield-hex`)})`;
    const field = `document.querySelector(${JSON.stringify(FIELD)})`;
    const replaceWith = async (text: string) => {
      await a.ui(`(${hex}.focus(), ${hex}.select(), true)`);
      typeText(a, text);
    };
    const hexValue = () => a.ui(`${hex}.value`);
    const invalid = () => a.ui(`${hex}.getAttribute('aria-invalid')`);
    // this field's own tip (the showcase holds another field in its error, so not "the alert")
    const tip = () =>
      a.ui(
        `document.getElementById(${hex}.getAttribute('aria-describedby') ?? '')?.textContent ?? ''`,
      );
    const tipCount = () => a.ui("document.querySelectorAll('.k-inline-num-error').length");
    const baseTips = await tipCount();
    const rowBox = () => a.ui(`JSON.stringify(${field}.getBoundingClientRect())`);
    const before = await rowBox();
    // the row is as tall as a number row (the parts are --k-num-field-h)
    expect(await a.ui(`${hex}.getBoundingClientRect().height`)).toBe(
      await a.ui(
        "document.querySelector('[data-kit-fields] .k-inline-num-box').getBoundingClientRect().height",
      ),
    );

    await replaceWith("00FF00"); // a missing # is added
    press(a, "Enter");
    await vi.waitFor(async () => expect(await hexValue()).toBe("#00ff00"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await invalid()).toBeNull();

    await replaceWith("#12");
    press(a, "Enter");
    await vi.waitFor(async () => expect(await invalid()).toBe("true"), { timeout: INPUT_WAIT_MS });
    expect(await hexValue()).toBe("#12"); // the draft stays
    await vi.waitFor(async () => expect(await tip()).toContain("Not a color."), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await tip()).toContain("Type 6 digits, like #ff6a4d.");
    expect(await rowBox()).toBe(before); // the tip floats: nothing moved
    press(a, "Escape");
    await vi.waitFor(async () => expect(await hexValue()).toBe("#00ff00"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await invalid()).toBeNull();
    expect(await tip()).toBe("");

    // leaving the box with a bad code drops the draft quietly: no flag, no tip (Enter tells)
    await replaceWith("#12");
    await a.ui("(document.activeElement.blur(), true)");
    await vi.waitFor(async () => expect(await hexValue()).toBe("#00ff00"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await invalid()).toBeNull();
    expect(await tip()).toBe("");
    expect(await tipCount()).toBe(baseTips);

    // leaving the box keeps a good code too
    await replaceWith("#0000ff");
    await a.ui("(document.activeElement.blur(), true)");
    await vi.waitFor(async () => expect(await hexValue()).toBe("#0000ff"), {
      timeout: INPUT_WAIT_MS,
    });

    // the first diamond's previous arrow is dimmed (aria-disabled), not disabled: Enter on it
    // changes nothing and the focus stays
    const prev = "document.querySelector('[data-kit-colorkey] .k-keybutton button')";
    await a.ui(`(${prev}.focus(), true)`);
    expect(await a.ui(`${prev}.getAttribute('aria-disabled')`)).toBe("true");
    press(a, "Enter");
    await a.settle();
    expect(await a.ui(`document.activeElement === ${prev}`)).toBe(true);
  });

  it("the playhead never changes which ruler labels are hidden (they would blink in playback)", async () => {
    const a = await openKit();
    // the showcase's second scrubber (timecode labels, a range): labels under a bracket are hidden
    const RULER = "[data-kit-scrubbers] .k-scrubber:nth-child(2)";
    const hidden = () =>
      a.ui(
        `[...document.querySelectorAll(${JSON.stringify(`${RULER} .k-scrubber-label--under:not(.k-scrubber-probe)`)})].map((l) => l.textContent).join('|')`,
      ) as Promise<string>;
    const shown = () =>
      a.ui(
        `[...document.querySelectorAll(${JSON.stringify(`${RULER} .k-scrubber-label:not(.k-scrubber-label--under):not(.k-scrubber-probe)`)})].map((l) => l.textContent).join('|')`,
      ) as Promise<string>;
    // Leave room for multiple timecodes regardless of how the showcase wraps.
    // Put the in bracket one frame into the first label. Later tick positions
    // depend on the system font, so a bracket at two seconds may miss every label.
    const bracket = JSON.stringify(`${RULER} .k-scrubber-handle--in`);
    await a.ui(`(document.querySelector('[data-kit-scrubbers]').style.flex = '0 0 960px',
      document.querySelector(${bracket}).focus(), true)`);
    press(a, "Home");
    await a.waitFor(`document.querySelector(${bracket}).getAttribute("aria-valuenow") === "0"`);
    press(a, "Right");
    await a.waitFor(`document.querySelector(${bracket}).getAttribute("aria-valuenow") === "1"`);
    await a.settle();
    const before = [await hidden(), await shown()];
    expect(before[0]).not.toBe(""); // something is hidden under a bracket
    expect(before[1]).not.toBe(""); // and something is shown
    await a.ui(
      `(document.querySelector(${JSON.stringify(`${RULER} [role=slider]`)}).focus(), true)`,
    );
    for (const k of ["Right", "Right", "Right", "End", "Home", "Right"]) {
      press(a, k);
      await a.settle();
      expect([await hidden(), await shown()], k).toEqual(before);
    }
    // a big move: the playhead crosses labels and brackets
    press(a, "PageDown");
    await a.settle();
    expect([await hidden(), await shown()]).toEqual(before);
  });

  it("a segmented control: equal segments; arrows choose, and only focus a disabled one", async () => {
    const a = await openKit();
    const quality = await segments(a, "quality");
    expect(quality.map((s) => s.text)).toEqual(["Draft", "Half", "Full Quality"]);
    // the widest option sets every segment's width
    expect(new Set(quality.map((s) => Math.round(s.w))).size).toBe(1);
    const scope = await segments(a, "scope");
    expect(scope.map((s) => [s.text, s.checked])).toEqual([
      ["App", "true"],
      ["Project", "false"],
    ]);
    expect(Math.round(scope[0]?.w ?? 0)).toBe(Math.round(scope[1]?.w ?? 1));
    // one Tab stop, the chosen segment ("Half")
    await tabInto(a, "[data-kit-seg=quality]");
    expect((await segments(a, "quality")).map((s) => [s.checked, s.focused])).toEqual([
      ["false", false],
      ["true", true],
      ["false", false],
    ]);
    press(a, "Right");
    await vi.waitFor(
      async () =>
        expect((await segments(a, "quality"))[2]).toMatchObject({ checked: "true", focused: true }),
      { timeout: INPUT_WAIT_MS },
    );
    press(a, "Right"); // wraps to the first
    await vi.waitFor(
      async () =>
        expect((await segments(a, "quality"))[0]).toMatchObject({ checked: "true", focused: true }),
      { timeout: INPUT_WAIT_MS },
    );
    press(a, "Left"); // wraps back to the last
    await vi.waitFor(
      async () =>
        expect((await segments(a, "quality"))[2]).toMatchObject({ checked: "true", focused: true }),
      { timeout: INPUT_WAIT_MS },
    );
    // the widths never moved
    expect((await segments(a, "quality")).map((s) => s.w)).toEqual(quality.map((s) => s.w));
    // App | Project: Project is disabled. An arrow focuses it without choosing it, and its
    // reason shows as its tooltip (a keyboard user hears and sees why)
    await tabInto(a, "[data-kit-seg=scope]");
    press(a, "Right");
    await vi.waitFor(
      async () =>
        expect((await segments(a, "scope")).map((s) => [s.checked, s.focused])).toEqual([
          ["true", false],
          ["false", true],
        ]),
      { timeout: INPUT_WAIT_MS },
    );
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[role=tooltip]')?.textContent")).toBe(
          "Open a project to change its settings.",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    press(a, "Space"); // does nothing on a disabled segment
    press(a, "Right"); // wraps back to App
    await vi.waitFor(
      async () =>
        expect((await segments(a, "scope")).map((s) => [s.checked, s.focused])).toEqual([
          ["true", true],
          ["false", false],
        ]),
      { timeout: INPUT_WAIT_MS },
    );
    // an arrow with a modifier is left alone
    press(a, "Right", ["shift"]);
    await a.settle();
    expect((await segments(a, "scope")).map((s) => s.focused)).toEqual([true, false]);
    // hovering the disabled segment shows why
    const SECOND_SCOPE_SEGMENT =
      "document.querySelectorAll('[data-kit-seg=scope] [role=radio]')[1]";
    const at = await pointAt(a, SECOND_SCOPE_SEGMENT);
    a.input({ type: "mouseMove", ...at });
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[role=tooltip]')?.textContent")).toBe(
          "Open a project to change its settings.",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    // and a screen reader hears it as the segment's description
    expect(
      await a.ui(`(() => { const b = document.querySelectorAll('[data-kit-seg=scope] [role=radio]')[1];
        return (b.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent).join(); })()`),
    ).toBe("Open a project to change its settings.");
    // a click on it changes nothing
    await clickOn(a, { js: SECOND_SCOPE_SEGMENT });
    await a.settle();
    expect((await segments(a, "scope")).map((s) => s.checked)).toEqual(["true", "false"]);
  });

  it("a checked menu item (Full Screen) toggles its check without changing its width", async () => {
    const a = await openKit();
    const ITEM =
      "[...document.querySelectorAll('.k-kit-menu .k-menu--inline [role=menuitemcheckbox]')].find(b => b.textContent.startsWith('Full Screen'))";
    const read = () =>
      a.ui(`(() => { const b = ${ITEM}; return { checked: b.getAttribute('aria-checked'),
        w: b.getBoundingClientRect().width, check: !!b.querySelector('.k-menu-check svg') }; })()`) as Promise<{
        checked: string;
        w: number;
        check: boolean;
      }>;
    const before = await read();
    expect(before).toMatchObject({ checked: "true", check: true });
    await clickOn(a, { js: ITEM });
    await vi.waitFor(async () => expect((await read()).checked).toBe("false"), {
      timeout: INPUT_WAIT_MS,
    });
    const after = await read();
    expect(after.check).toBe(false);
    expect(after.w).toBe(before.w);
  });

  it("text on every surface meets 4.5:1 (focus ring and icons 3:1), as rendered", async () => {
    const a = await openKit();
    const S = [["--k-bg"], ["--k-panel"], ["--k-panel-2"]];
    const pairs: [string, string[][], number][] = [
      ["--k-text,--k-dim,--k-faint,--k-accent,--k-ok,--k-warn,--k-bad", S, 4.5],
      ["--k-text,--k-dim,--k-accent,--k-bad", [["--k-raised"]], 4.5], // menus, tooltips, toasts
      ["--k-text", [["--k-raised", "--k-press"]], 4.5], // highlighted menu item (shortcut too)
      ["--k-bad", [["--k-panel-2", "--k-bad-fill"]], 4.5], // danger button, hovered
      ["--k-on-accent", [["--k-accent"], ["--k-accent-hover"]], 4.5], // primary button
      ["--k-accent", [...S, ["--k-raised"]], 3], // focus ring
      ["--k-accent", [["--k-panel", "--k-accent-fill"]], 3], // pressed icon button
      ["--k-text", [["--k-panel", "--k-accent-fill"]], 4.5], // a chosen segment's words
      ["--k-dim", [["--k-panel"], ["--k-panel", "--k-accent-fill"]], 3], // a chosen segment's ring
    ];
    const rows = (await a.ui(`(() => {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const probe = document.createElement('div'); document.body.append(probe);
      const col = (v) => { probe.style.color = 'var(' + v + ')'; return getComputedStyle(probe).color; };
      const px = (layers) => {
        ctx.clearRect(0, 0, 1, 1);
        for (const l of layers) { ctx.fillStyle = col(l); ctx.fillRect(0, 0, 1, 1); }
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const f = (x) => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      const lum = ([r, g, b]) => 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      const ratio = (p, q) => { const [x, y] = [lum(p), lum(q)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      const out = [];
      for (const [fgs, bgs, min] of ${JSON.stringify(pairs)})
        for (const fg of fgs.split(','))
          for (const bg of bgs)
            out.push({ fg, bg: bg.join(' over '), ratio: Math.round(ratio(px([...bg, fg]), px(bg)) * 100) / 100, min });
      // Reuse the kit's real tint rules, including the hover fill and the off hatch.
      const tokens = getComputedStyle(document.documentElement);
      const tints = [...tokens].filter(n => n.startsWith('--k-label-')).map(n => n.slice('--k-label-'.length));
      if (tints.length < 9) throw new Error('Missing clip tint tokens');
      for (const tint of ["", ...tints]) {
        probe.className = 'k-tlclip' + (tint ? ' k-tlclip--tint-' + tint : '');
        for (const fill of ['--k-tlclip-fill','--k-tlclip-fill-hover']) {
          for (const bg of [[fill], [fill,'--k-tlclip-hatch-line']]) {
            const fg = '--k-tlclip-wave';
            out.push({fg, bg: tint + ' ' + bg.join(' over '), ratio: ratio(px([...bg,fg]),px(bg)), min: 3});
          }
        }
      }
      probe.remove();
      return out;
    })()`)) as { fg: string; bg: string; ratio: number; min: number }[];
    expect(rows.length).toBeGreaterThan(30);
    expect(rows.filter((r) => !(r.ratio >= r.min))).toEqual([]);
  });
});

describe("palette contrast", () => {
  it("every palette row's text meets 4.5:1 on its row, the highlighted one included", async () => {
    app = await launchApp({ size: [1280, 800] });
    press(app, "K", ["control"]);
    await app.waitFor("!!document.querySelector('[data-palette] .k-menu-row--active')", {
      label: "the palette with a highlighted row",
    });
    await checkNames(app, "Command Palette", "Search Commands");
    // Composites each text's colour over every background from the window down to it, as drawn.
    const rows = (await app.ui(`(() => {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const px = (layers) => { ctx.clearRect(0, 0, 1, 1);
        for (const l of layers) { ctx.fillStyle = l; ctx.fillRect(0, 0, 1, 1); }
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const f = (x) => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      const lum = ([r, g, b]) => 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      const ratio = (p, q) => { const [x, y] = [lum(p), lum(q)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      const bgs = (e) => { const out = []; for (let n = e; n; n = n.parentElement) {
        const b = getComputedStyle(n).backgroundColor; if (b !== 'rgba(0, 0, 0, 0)') out.unshift(b); } return out; };
      // the rows that can be picked (a dimmed, unavailable row is exempt, WCAG 1.4.3), their
      // section headers, the key caps and the dim marks
      const items = [...document.querySelectorAll('[data-palette] .k-menu-row:not(.k-menu-row--dimmed), [data-palette] .k-palette-head')];
      return items.slice(0, 8).flatMap(item =>
        [...(item.matches('.k-palette-head') ? [item] : item.querySelectorAll('.k-menu-row-name, .k-menu-row-value, .k-menu-row-source, .k-kbd'))].map(t => {
          const under = bgs(t);
          return { text: t.className + (item.classList.contains('k-menu-row--active') ? ' (highlighted)' : ''),
            ratio: Math.round(ratio(px([...under, getComputedStyle(t).color]), px(under)) * 100) / 100 };
        }));
    })()`)) as { text: string; ratio: number }[];
    expect(rows.some((r) => r.text.includes("k-menu-row-name (highlighted)"))).toBe(true);
    expect(rows.some((r) => r.text.includes("k-palette-head"))).toBe(true);
    expect(rows.some((r) => r.text.includes("k-kbd"))).toBe(true);
    expect(rows.filter((r) => !(r.ratio >= 4.5))).toEqual([]);
  });
});

// the row's own menus: on a Mac the system draws them
describe.skipIf(!MENU_ROW)("menu highlight", () => {
  const FIRST = `(() => { const b = document.querySelector('[role=menu] [role=menuitem]');
    return b ? { focused: document.activeElement === b, bg: getComputedStyle(b).backgroundColor } : null; })()`;
  // A fresh userData folder per launch (the harness's default), so no real profile leaks in. The
  // open project is added to "recent" a moment after it shows; wait for that, so the File menu is
  // the same on every machine and no longer changes while a test reads it.
  const open = async () => {
    const userDataDir = newProfileDir();
    profiles.push(userDataDir);
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800], userDataDir });
    await app.whenSettled(OPEN_WAIT_MS);
    const file = join(userDataDir, "state.json");
    expect(JSON.parse(readFileSync(file, "utf8")).recent).toEqual([EXAMPLE_PROJECT]);
    return app;
  };
  /** The open menu's items, in order, as the user sees them. */
  const ITEMS = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b => ({ text: b.textContent, disabled: b.getAttribute('aria-disabled') === 'true' }))`;
  type Item = { text: string; disabled: boolean };
  const shot = async (a: AppHarness, name: string) => {
    const dir = process.env.MENU_SHOTS;
    if (!dir) return;
    await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), await a.capture());
  };

  const FILE_BUTTON =
    "[...document.querySelectorAll('.k-menubar-btn')].find((b) => b.textContent === 'File')";

  it("opened by click: focus moves into the menu, nothing is selected until hover", async () => {
    const a = await open();
    await clickOn(a, { js: FILE_BUTTON });
    await vi.waitFor(
      async () => expect(await a.ui("document.activeElement?.getAttribute('role')")).toBe("menu"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await a.ui(FIRST)).toEqual({ focused: false, bg: "rgba(0, 0, 0, 0)" });
    await checkNames(a, "File menu", "New Project…");
    // The pointer is on the title, not an item: hovering an item still highlights it.
    await shot(a, "after-menu-click.png");
    const r =
      (await a.ui(`(() => { const r = document.querySelector('[role=menu] [role=menuitem]').getBoundingClientRect();
      return [Math.round(r.left + 20), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: r[0] as number, y: r[1] as number });
    await vi.waitFor(
      async () => expect(await a.ui(FIRST)).not.toMatchObject({ bg: "rgba(0, 0, 0, 0)" }),
      { timeout: INPUT_WAIT_MS },
    );
  });

  const clickFile = async (a: AppHarness) => {
    await clickOn(a, { js: FILE_BUTTON });
    await vi.waitFor(
      async () => expect(await a.ui("document.activeElement?.getAttribute('role')")).toBe("menu"),
      { timeout: INPUT_WAIT_MS },
    );
  };
  const ACTIVE = "document.activeElement?.textContent";

  it("a move over the item under the pointer selects it, even with no enter (keys moved away)", async () => {
    // Windows found it: a menu that opens under a resting pointer, or arrow keys that move the
    // selection off the hovered item, leave the pointer inside an item it never entered again
    const a = await open();
    await clickFile(a);
    const items = (await a.ui(ITEMS)) as Item[];
    const r =
      (await a.ui(`(() => { const r = document.querySelector('[role=menu] [role=menuitem]').getBoundingClientRect();
      return [Math.round(r.left + 20), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    const [x, y] = [r[0] as number, r[1] as number];
    a.input({ type: "mouseMove", x, y });
    await a.waitFor(`${ACTIVE} === ${JSON.stringify(items[0]?.text)}`, { label: "first by hover" });
    press(a, "Down");
    await a.waitFor(`${ACTIVE} === ${JSON.stringify(items[1]?.text)}`, { label: "second by key" });
    a.input({ type: "mouseMove", x: x + 6, y });
    await a.waitFor(`${ACTIVE} === ${JSON.stringify(items[0]?.text)}`, {
      label: "the item under the pointer selected again by a move within it",
    });
  });

  it("opened by click, ArrowDown selects the first item (a disabled one too: it takes focus)", async () => {
    const a = await open();
    await clickFile(a);
    const items = (await a.ui(ITEMS)) as Item[];
    const first = items[0];
    expect(first).toBeDefined();
    press(a, "Down");
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(first?.text), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui(FIRST)).toMatchObject({ focused: true });
  });

  it("opened by click, ArrowUp selects the last item", async () => {
    const a = await open();
    await clickFile(a);
    const items = (await a.ui(ITEMS)) as Item[];
    const last = items.at(-1);
    expect(last).toBeDefined();
    press(a, "Up");
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(last?.text), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("opened by click, Enter and Space do nothing", async () => {
    const a = await open();
    await clickFile(a);
    press(a, "Enter");
    press(a, "Space");
    await a.settle(); // both keys handled, and whatever they did has rendered
    expect(await a.ui("document.querySelectorAll('[role=menu]').length")).toBe(1);
    expect(await a.ui("document.activeElement?.getAttribute('role')")).toBe("menu");
    expect(await a.ui(SETTINGS_OPEN)).toBe(false);
  });

  it("hover moves the selection; the arrow keys go on from the hovered item", async () => {
    const a = await open();
    await clickFile(a);
    // Hover the first enabled item that is not the first and is followed by another enabled item.
    const items = (await a.ui(ITEMS)) as Item[];
    const at = items.findIndex(
      (it, i) => i > 0 && !it.disabled && items[i + 1]?.disabled === false,
    );
    expect(at).toBeGreaterThan(0);
    const p =
      (await a.ui(`(() => { const b = document.querySelectorAll('[role=menu] [role=menuitem]')[${at}].getBoundingClientRect();
      return [Math.round(b.left + 20), Math.round(b.top + b.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: (p[0] as number) + 1, y: p[1] as number });
    a.input({ type: "mouseMove", x: p[0] as number, y: p[1] as number });
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(items[at]?.text), {
      timeout: INPUT_WAIT_MS,
    });
    press(a, "Down");
    await vi.waitFor(async () => expect(await a.ui(ACTIVE)).toBe(items[at + 1]?.text), {
      timeout: INPUT_WAIT_MS,
    });
    // The pointer still rests on the hovered item, but only the focused (next) one looks selected.
    const bgs = (await a.ui(
      "[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b => getComputedStyle(b).backgroundColor)",
    )) as string[];
    expect(bgs.filter((c) => c !== "rgba(0, 0, 0, 0)")).toHaveLength(1);
    expect(bgs[at + 1]).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("opened by keyboard: the first item is highlighted", async () => {
    const a = await open();
    await tabInto(a, ".k-menubar-btn");
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(FIRST)).toMatchObject({ focused: true }), {
      timeout: INPUT_WAIT_MS,
    });
    const lit = (await a.ui(FIRST)) as { bg: string };
    expect(lit.bg).not.toBe("rgba(0, 0, 0, 0)");
    await shot(a, "after-menu-keyboard.png");
  });

  it("a held Enter's repeats don't choose the focused item", async () => {
    const a = await open();
    await tabInto(a, ".k-menubar-btn");
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(FIRST)).toMatchObject({ focused: true }), {
      timeout: INPUT_WAIT_MS,
    });
    // the keyboard on an item that would run (and close the menu) if chosen
    for (let i = 0; i < 20; i++) {
      if ((await a.ui("document.activeElement?.getAttribute('aria-disabled')")) !== "true") break;
      press(a, "Down");
      await a.settle();
    }
    expect(await a.ui("document.activeElement?.getAttribute('aria-disabled')")).not.toBe("true");
    const item = await a.ui(ACTIVE);
    // raw-key: only the repeats of a held Enter (with the keypress each one makes), no first press
    a.input({ type: "keyDown", keyCode: "Return", modifiers: ["isautorepeat"] });
    a.input({ type: "char", keyCode: "\r", modifiers: ["isautorepeat"] });
    await a.settle();
    expect(await a.ui("document.querySelectorAll('[role=menu]').length")).toBe(1);
    expect(await a.ui(ACTIVE)).toBe(item);
    press(a, "Escape");
  });

  it("labels start at one x in every menu; a check sits in the item's leading padding", async () => {
    const a = await open();
    // Full Screen on, so Window has a checked item (its check drawn) beside unchecked ones
    press(a, "F11");
    await vi.waitFor(
      async () => expect(await a.ui("window.kinetic.window.isFullScreen()")).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    /** Opens a menu bar menu by its title and reads each item: its label's left edge, its
        check's box (when drawn), and the menu's left edge. */
    const read = async (title: string) => {
      await a.ui(
        `[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === ${JSON.stringify(title)}).click()`,
      );
      await a.waitFor("!!document.querySelector('[role=menu]')", { label: `${title} menu open` });
      await a.waitFor(ANIMATIONS_DONE, { label: "the menu's fade finished" });
      const r =
        (await a.ui(`(() => { const m = document.querySelector('[role=menu]').getBoundingClientRect();
        return [...document.querySelectorAll('[role=menu] [role^=menuitem]')].map(b => {
          const l = b.querySelector('.k-menu-label').getBoundingClientRect();
          const c = b.querySelector('.k-menu-check svg')?.getBoundingClientRect();
          return { text: b.querySelector('.k-menu-label').textContent, checked: b.getAttribute('aria-checked'),
            menu: m.left, label: l.left - m.left, check: c ? { left: c.left - m.left, right: c.right - m.left } : null };
        }); })()`)) as {
          text: string;
          checked: string | null;
          menu: number;
          label: number;
          check: { left: number; right: number } | null;
        }[];
      return r;
    };
    const win = await read("Window");
    await shot(a, "menu-window-checked.png");
    press(a, "Escape");
    await a.waitFor("!document.querySelector('[role=menu]')", { label: "Window menu closed" });
    const help = await read("Help");
    await shot(a, "menu-help.png");
    press(a, "Escape");
    const on = win.find((i) => i.checked === "true");
    const off = win.find((i) => i.checked !== "true");
    expect(on, "a checked item in Window").toBeDefined();
    expect(off, "an unchecked item in Window").toBeDefined();
    // Window (with checks) and Help (none) start their labels at the same x
    expect(win[0]?.label).toBe(help[0]?.label);
    // a checked label sits where an unchecked one does
    expect(on?.label).toBe(off?.label);
    // the check lies inside the menu, left of its label, and only the checked item draws one
    expect(on?.check).not.toBeNull();
    expect(on?.check?.left).toBeGreaterThanOrEqual(0);
    expect(on?.check?.right).toBeLessThanOrEqual(on?.label ?? 0);
    expect(win.filter((i) => i.check).map((i) => i.text)).toEqual([on?.text]);
    press(a, "F11");
  });
});

const shots = process.env.KINETIC_LOOK_SHOTS;
describe.skipIf(!shots).each([
  [1280, 800, 1],
  [2259, 1271, 1], // a 4K screen at the OS's 1.7 scale
  [2259, 1271, 1.7], // the same, with the interface size at 170%
] as const)("kit showcase screenshot at %ix%i, interface size %d", (width, height, scale) => {
  it("captures", async () => {
    const userDataDir = newProfileDir();
    try {
      const first = await launchApp({
        folder: EXAMPLE_PROJECT,
        size: [width, height],
        userDataDir,
      });
      await first.ui(`window.kinetic.settings.set("user", "kinetic.appearance.uiScale", ${scale})`);
      await first.quit();
      app = await launchApp({ folder: EXAMPLE_PROJECT, size: [width, height], userDataDir });
      await app.ui("location.hash = '#kit'");
      await vi.waitFor(
        async () => expect(await app?.ui("!!document.querySelector('.k-kit')")).toBe(true),
        { timeout: INPUT_WAIT_MS },
      );
      // Keyboard focus on the first control of the showcase (Play; the menu bar comes before it): shows the focus ring and its tooltip.
      await tabInto(app, ".k-kit");
      await vi.waitFor(
        async () => expect(await app?.ui("!!document.querySelector('[role=tooltip]')")).toBe(true),
        { timeout: INPUT_WAIT_MS },
      );
      await app.waitFor(ANIMATIONS_DONE, { label: "the tooltip's fade finished" });
      mkdirSync(shots as string, { recursive: true });
      writeFileSync(
        join(
          shots as string,
          `kit-${width}x${height}${scale === 1 ? "" : `-interface-${Math.round(scale * 100)}`}.png`,
        ),
        await app.capture(),
      );
    } finally {
      await app?.quit("cleanup");
      app = undefined;
      removeTestDir(userDataDir);
    }
  });
});

/* ===== The Quiet dock (design §3, the drag-and-dock plan's Task 5) ===== */

/** Resolves a CSS value through a probe element, so a test compares what is rendered with what
    the design says, both as the browser computes them. */
const RESOLVE = `((prop, value) => { const p = document.createElement('div'); document.body.append(p);
  p.style[prop] = value; const v = getComputedStyle(p)[prop]; p.remove(); return v; })`;
const DOCK_READY = "document.querySelectorAll('[data-dock] .dv-groupview').length > 0";

describe("the Preview's toolbar buttons answer a real pointer, off and on", () => {
  const STORE = "window.__kineticPreview.store.getState()";
  it.each([
    [
      "Loop",
      `document.querySelector('.k-transport [aria-label="Loop Playback"]')`,
      `${STORE}.setLoop(false)`,
      `${STORE}.setLoop(true)`,
    ],
    [
      "Safe Zones",
      `document.querySelector('[aria-haspopup=menu][aria-label^="Safe Zones"]')`,
      null, // off in a new profile
      "reels",
    ],
  ] as const)("%s: pointing and pressing each change it", async (name, button, off, on) => {
    const a = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    app = a;
    await a.waitFor(`!!${button} && !${button}.disabled`, { label: `the ${name} button` });
    await a.settle();
    // the button's fill, its picture's colour and its caption's, once every fade has ended
    const look = async () => {
      await a.settle();
      await a.waitFor(ANIMATIONS_DONE, { label: "the fades ended" });
      return (await a.ui(`(() => { const b = ${button}, c = b.querySelector(".k-iconbtn-caption");
        return [getComputedStyle(b).backgroundColor, getComputedStyle(b).color, c && getComputedStyle(c).color].join(" | "); })()`)) as string;
    };
    const at = (await a.ui(`(() => { const r = ${button}.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`)) as {
      x: number;
      y: number;
    };
    const away = { x: 640, y: 790 };
    const three = async () => {
      a.input({ type: "mouseMove", ...away });
      await a.waitFor(`!${button}.matches(":hover")`, { label: "the pointer is away" });
      const rest = await look();
      a.input({ type: "mouseMove", ...at });
      await a.waitFor(`${button}.matches(":hover")`, { label: "pointed at" });
      const over = await look();
      // raw-click: held down to read the pressed look, then let go elsewhere
      a.input({ type: "mouseDown", ...at, button: "left", clickCount: 1 });
      await a.waitFor(`${button}.matches(":active")`, { label: "pressed" });
      const down = await look();
      // let go elsewhere: a press that ends off the button does nothing
      a.input({ type: "mouseMove", ...away });
      a.input({ type: "mouseUp", ...away, button: "left", clickCount: 1 });
      await a.waitFor(`!${button}.matches(":active")`, { label: "let go" });
      return new Set([rest, over, down]).size;
    };
    if (off) await a.ui(`(${off}, 0)`);
    expect(await three(), `${name} off`).toBe(3);
    if (on === "reels") {
      await clickOn(a, { js: button });
      const ITEM = `[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((i) => i.querySelector(".k-menu-label")?.textContent === "Reels")`;
      await a.waitFor(`!!${ITEM}`, { label: "the Safe Zones menu" });
      await clickOn(a, { js: ITEM });
      await a.waitFor("!document.querySelector('[role=menu]')", { label: "the menu closed" });
    } else await a.ui(`(${on}, 0)`);
    expect(await three(), `${name} on`).toBe(3);
    // the caption fades with the rest of the button instead of jumping
    expect(
      await a.ui(`(() => { const c = ${button}.querySelector(".k-iconbtn-caption");
        return !c || getComputedStyle(c).transitionProperty.split(", ").includes("color"); })()`),
    ).toBe(true);
  });
});

describe.each([
  [1280, 800],
  [2259, 1271], // a 4K screen at the OS's 1.7 scale
] as const)("the Quiet dock at %ix%i", (width, height) => {
  const start = async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [width, height] });
    await app.waitFor(DOCK_READY, { label: "the dock shows its groups" });
    await app.settle();
    return app;
  };

  it("groups sit 4 px apart and 4 px in from the dock edge, rounded, with an inset ring", async () => {
    const a = await start();
    const r = (await a.ui(`(() => {
      const R = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; };
      const host = R(document.querySelector('[data-dock]'));
      const groups = [...document.querySelectorAll('[data-dock] .dv-groupview')].map(R);
      const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k-dock-gap'));
      const between = [];
      for (const g of groups) {
        const right = groups.filter(o => o.x >= g.r - 1 && o.y < g.b && o.b > g.y).map(o => o.x - g.r);
        const below = groups.filter(o => o.y >= g.b - 1 && o.x < g.r && o.r > g.x).map(o => o.y - g.b);
        if (right.length) between.push(Math.min(...right));
        if (below.length) between.push(Math.min(...below));
      }
      const edges = [Math.min(...groups.map(g => g.x)) - host.x, Math.min(...groups.map(g => g.y)) - host.y,
        host.r - Math.max(...groups.map(g => g.r)), host.b - Math.max(...groups.map(g => g.b))];
      const first = document.querySelector('[data-dock] .dv-groupview');
      const ring = getComputedStyle(first, '::after');
      const resolve = ${RESOLVE};
      return { gap, between, edges, count: groups.length,
        radius: [...document.querySelectorAll('[data-dock] .dv-groupview')].map(g => getComputedStyle(g).borderTopLeftRadius),
        wantRadius: resolve('borderTopLeftRadius', 'var(--k-radius-dock)'),
        ring: ring.boxShadow, ringContent: ring.content,
        wantRing: resolve('boxShadow', 'inset 0 0 0 var(--k-line-w) color-mix(in oklab, var(--k-line) 80%, transparent)') };
    })()`)) as {
      gap: number;
      between: number[];
      edges: number[];
      count: number;
      radius: string[];
      wantRadius: string;
      ring: string;
      ringContent: string;
      wantRing: string;
    };
    expect(r.gap).toBe(4);
    expect(r.count).toBeGreaterThanOrEqual(3);
    expect(r.between.length).toBeGreaterThanOrEqual(2);
    // getBoundingClientRect snaps to 1/64 px
    for (const g of [...r.between, ...r.edges])
      expect(Math.abs(g - r.gap)).toBeLessThanOrEqual(1 / 32);
    expect(r.wantRadius).toBe("2px");
    expect(new Set(r.radius)).toEqual(new Set([r.wantRadius]));
    expect(r.ringContent).not.toBe("none");
    expect(r.ring).toBe(r.wantRing);
  });

  it("tabs are text on the panel's surface; the active one is underlined, accent only in the focused group", async () => {
    const a = await start();
    // Compact stacks Live Checks and Inspector, so one group has a hidden tab
    expect(await a.ui("window.__kineticLayout.applyPreset('Compact')")).toBe(true);
    await a.settle();
    const r = (await a.ui(`(() => {
      const resolve = ${RESOLVE};
      const tabs = [...document.querySelectorAll('[data-dock] .dv-tab')].map(t => ({
        active: t.classList.contains('dv-active-tab'),
        focusedGroup: !!t.closest('.dv-groupview.dv-active-group'),
        color: getComputedStyle(t.querySelector('.k-tab-title')).color,
        shadow: getComputedStyle(t).boxShadow,
      }));
      return {
        tabs,
        strips: [...document.querySelectorAll('[data-dock] .dv-tabs-and-actions-container')].map(s => getComputedStyle(s).backgroundColor),
        panel: resolve('backgroundColor', 'var(--k-panel)'),
        faint: resolve('color', 'var(--k-faint)'),
        text: resolve('color', 'var(--k-text)'),
        under: resolve('boxShadow', 'inset 0 calc(var(--k-line-w-strong) * -1) 0 color-mix(in oklab, var(--k-text) 30%, transparent)'),
        accent: resolve('boxShadow', 'inset 0 calc(var(--k-line-w-strong) * -1) 0 var(--k-accent)'),
      };
    })()`)) as {
      tabs: { active: boolean; focusedGroup: boolean; color: string; shadow: string }[];
      strips: string[];
      panel: string;
      faint: string;
      text: string;
      under: string;
      accent: string;
    };
    expect(new Set(r.strips)).toEqual(new Set([r.panel]));
    const hidden = r.tabs.filter((t) => !t.active);
    expect(hidden.length).toBeGreaterThanOrEqual(1);
    for (const t of hidden) expect([t.color, t.shadow]).toEqual([r.faint, "none"]);
    const shown = r.tabs.filter((t) => t.active);
    for (const t of shown) {
      expect(t.color).toBe(r.text);
      expect(t.shadow).toBe(t.focusedGroup ? r.accent : r.under);
    }
    // the only accent in the dock at rest: one underline, and no top-edge accent bar anywhere
    expect(shown.filter((t) => t.shadow === r.accent)).toHaveLength(1);
  });

  it("a tab reached with the keyboard shows a solid 2 px accent ring inside its own box", async () => {
    const a = await start();
    await focusBeforeContent(a);
    await tabInto(a, "[data-dock]");
    const r = (await a.ui(`(() => {
      const t = document.activeElement;
      const s = getComputedStyle(t);
      const R = (e) => e.getBoundingClientRect();
      const tr = R(t), clip = R(t.closest('.dv-tabs-container'));
      const out = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth);
      const box = { l: tr.left - out, t: tr.top - out, r: tr.right + out, b: tr.bottom + out };
      const inside = (o, i) => o.l >= i.left - 1 / 64 && o.t >= i.top - 1 / 64 && o.r <= i.right + 1 / 64 && o.b <= i.bottom + 1 / 64;
      const after = getComputedStyle(t, '::after');
      return {
        first: t === document.querySelector('[data-dock] .dv-tab'),
        visible: t.matches(':focus-visible'),
        style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor,
        accent: (${RESOLVE})('color', 'var(--k-accent)'),
        inTab: inside(box, tr), inStrip: inside(box, clip),
        otherRing: after.content !== 'none' && after.outlineStyle !== 'none',
        // the shown tab's underline: its height, and the room between it and the ring's band
        under: Math.abs(parseFloat((s.boxShadow.match(/-?[0-9.]+px/g) || [])[1] || '0')),
        ringBottom: tr.bottom - box.b,
      };
    })()`)) as Record<string, unknown>;
    expect(r).toMatchObject({
      first: true,
      visible: true,
      style: "solid",
      inTab: true,
      inStrip: true,
    });
    expect(r.width as number).toBeGreaterThanOrEqual(2);
    expect(r.color).toBe(r.accent);
    expect(r.otherRing).toBe(false); // Dockview's own 1 px ring does not draw over it
    // the ring never touches the underline (on the focused group's tab both are the accent)
    expect(r.under as number).toBeGreaterThan(0);
    expect((r.ringBottom as number) - (r.under as number)).toBeGreaterThanOrEqual(1);
  });

  it("tabs and their close buttons hold their boxes on hover, focus, showing a tab and the close reveal", async () => {
    const a = await start();
    // Compact stacks Live Checks and Inspector, so one group has a hidden tab
    expect(await a.ui("window.__kineticLayout.applyPreset('Compact')")).toBe(true);
    await a.settle();
    const MEASURE = `(() => [...document.querySelectorAll('[data-dock] .dv-tab')].map(t => {
      const R = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
      const b = t.querySelector('.k-tab-close button');
      return { id: t.querySelector('.k-tab').dataset.panel, tab: R(t), close: R(b),
        label: b.getAttribute('aria-label'), kit: b.matches('.k-iconbtn.k-iconbtn--sm'),
        shown: getComputedStyle(t.querySelector('.k-tab-close')).opacity }; }))()`;
    type Tab = {
      id: string;
      tab: number[];
      close: number[];
      label: string;
      kit: boolean;
      shown: string;
    };
    const boxes = (ts: Tab[]) => ts.map(({ id, tab, close }) => ({ id, tab, close }));
    const rest = (await a.ui(MEASURE)) as Tab[];
    const hidden = (await a.ui(
      "[...document.querySelectorAll('[data-dock] .dv-tab:not(.dv-active-tab) .k-tab')].map(t => t.dataset.panel)",
    )) as string[];
    expect(hidden.length).toBeGreaterThanOrEqual(1);
    const target = hidden[0] as string;
    const titles = (await a.ui(
      "Object.fromEntries([...document.querySelectorAll('[data-dock] .k-tab')].map(t => [t.dataset.panel, t.querySelector('.k-tab-title').textContent]))",
    )) as Record<string, string>;
    for (const t of rest) {
      // the kit's small icon button, named for its panel; its target is no smaller than before
      expect(t.kit, t.id).toBe(true);
      expect(t.label).toBe(`Close ${titles[t.id]}`);
      expect(t.shown, t.id).toBe(hidden.includes(t.id) ? "0" : "1");
    }
    const minTarget = (await a.ui(
      `parseFloat((${RESOLVE})('width', 'var(--k-control-h-sm)'))`,
    )) as number;
    expect(minTarget).toBeGreaterThanOrEqual(22);
    for (const t of rest) {
      expect(t.close[2], t.id).toBeGreaterThanOrEqual(minTarget - 1 / 64);
      expect(t.close[3], t.id).toBeGreaterThanOrEqual(minTarget - 1 / 64);
    }

    // a hidden tab's close button can't be hit: a press on its spot lands on the tab itself
    const tabOf = `document.querySelector('[data-dock] .k-tab[data-panel="${target}"]').closest('.dv-tab')`;
    const hit =
      (await a.ui(`(() => { const t = ${tabOf}; const b = t.querySelector('.k-tab-close button').getBoundingClientRect();
      const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { inTab: !!e && e.closest('.dv-tab') === t, onClose: !!e?.closest('.k-tab-close') }; })()`)) as {
        inTab: boolean;
        onClose: boolean;
      };
    expect(hit).toEqual({ inTab: true, onClose: false });

    // hover a hidden tab: its close button fades in where it already was
    const [x, y] = (await a.ui(`(() => { const r = ${tabOf}.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    const revealed = a.expectChange(
      `getComputedStyle(${tabOf}.querySelector('.k-tab-close')).opacity === '1'`,
      { label: "the hovered tab's close button is shown" },
    );
    a.input({ type: "mouseMove", x: x as number, y: y as number });
    await revealed;
    expect(boxes((await a.ui(MEASURE)) as Tab[])).toEqual(boxes(rest));

    // show it with a click
    await clickOn(a, { js: tabOf });
    await a.waitFor(`${tabOf}.classList.contains('dv-active-tab')`, { label: "the tab is shown" });
    await a.settle();
    expect(boxes((await a.ui(MEASURE)) as Tab[])).toEqual(boxes(rest));

    // move away, then reach a tab with the keyboard (the focus ring and the close reveal)
    a.input({ type: "mouseMove", x: 1, y: 1 });
    // input-read: the move only takes the pointer away; this sets the focus and reads nothing
    await focusBeforeContent(a);
    await tabInto(a, "[data-dock]");
    expect(await a.ui("document.activeElement?.matches('.dv-tab:focus-visible')")).toBe(true);
    await a.settle();
    expect(boxes((await a.ui(MEASURE)) as Tab[])).toEqual(boxes(rest));

    // keyboard focus on a tab that isn't shown reveals its close button, still in place
    const other = (await a.ui(
      "document.querySelector('[data-dock] .dv-tab:not(.dv-active-tab) .k-tab')?.dataset.panel",
    )) as string;
    expect(other).toBeTruthy();
    const otherTab = `document.querySelector('[data-dock] .k-tab[data-panel="${other}"]').closest('.dv-tab')`;
    const closeOf = `getComputedStyle(${otherTab}.querySelector('.k-tab-close'))`;
    // it was the shown tab a moment ago: its close button finishes fading out first
    await a.waitFor(`${closeOf}.opacity === '0' && ${closeOf}.visibility === 'hidden'`, {
      label: "the hidden tab's close button has faded out",
    });
    await a.ui(`${otherTab}.focus(), 0`);
    await a.waitFor(`${closeOf}.opacity === '1'`, {
      label: "the focused hidden tab's close button is shown",
    });
    expect(await a.ui(`${closeOf}.visibility`)).toBe("visible");
    expect(boxes((await a.ui(MEASURE)) as Tab[])).toEqual(boxes(rest));
  });

  it("a kit tooltip inside a transformed, clipping container still shows under its control, whole", async () => {
    const a = await start();
    // Preview's panel host becomes what Dockview's tab strip is: transformed and clipping (a
    // fixed-position child of it would be placed against it and cut off)
    const PLAY = `document.querySelector('[data-dock] button[aria-label="Play"]')`;
    await a.ui(`(() => { const h = ${PLAY}.closest('.k-panel-host');
      h.style.transform = 'translate(0px, 0px)'; h.style.overflow = 'hidden'; return 0; })()`);
    const [x, y] = (await a.ui(`(() => { const r = ${PLAY}.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: x as number, y: y as number });
    await a.waitFor(
      "!!document.querySelector('[role=tooltip]') && getComputedStyle(document.querySelector('[role=tooltip]')).visibility === 'visible'",
      { label: "Play's tooltip is shown" },
    );
    const t = (await a.ui(TIP_PLACE(PLAY))) as TipPlace | null;
    expectTipUnder(t, "Play (Space)");
  });

  it("a kit tooltip for a control inside an open modal dialog draws on top of it", async () => {
    const a = await start();
    // A modal dialog sits in the browser's top layer. Put Play's button (with its tooltip anchor)
    // in one, inside Preview's panel host: the panel's own React root, so its events still reach
    // React.
    await a.ui(`(() => { const anchor = document.querySelector('[data-dock] button[aria-label="Play"]').closest('.k-tip-anchor');
      const d = document.createElement('dialog'); d.id = 'k-test-modal';
      anchor.closest('.k-panel-host').append(d);
      d.append(anchor); d.showModal(); return 0; })()`);
    // Keyboard focus opens a kit tooltip at once. A key press makes the keyboard the last input,
    // so the focus that follows counts as keyboard focus (:focus-visible).
    press(a, "Shift");
    await a.settle();
    await a.ui(`document.querySelector('#k-test-modal button[aria-label="Play"]').focus(), 0`);
    await a.waitFor(
      "!!document.querySelector('[role=tooltip]') && getComputedStyle(document.querySelector('[role=tooltip]')).visibility === 'visible'",
      { label: "Play's tooltip is shown" },
    );
    expect(await a.ui("document.activeElement?.getAttribute('aria-label')")).toBe("Play");
    // a tooltip takes no pointer events; let it, just to ask what is drawn on top at its centre
    const top =
      (await a.ui(`(() => { const t = document.querySelector('[role=tooltip]'); t.style.pointerEvents = 'auto';
      const r = t.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      t.style.pointerEvents = ''; return { text: t.textContent, onTop: !!e && t.contains(e) }; })()`)) as {
        text: string;
        onTop: boolean;
      };
    expect(top).toEqual({ text: "Play (Space)", onTop: true });
  });

  it("a tooltip opened while a kit dialog rises in is placed under its control, on top", async () => {
    const a = await start();
    // Where the tooltip is first drawn, measured at that moment (the dialog still animating):
    // a transformed dialog would place it against itself, off its control.
    await a.ui(`(() => { window.__first = null;
      new MutationObserver((_, obs) => {
        const t = document.querySelector('[role=tooltip]');
        if (!t || getComputedStyle(t).visibility !== 'visible') return;
        obs.disconnect();
        const d = t.closest('dialog');
        const c = d?.querySelector('[data-autofocus]')?.closest('.k-tip-anchor');
        if (!d || !c) { window.__first = { parent: t.parentElement?.tagName }; return; }
        const r = t.getBoundingClientRect(), b = c.getBoundingClientRect();
        t.style.pointerEvents = 'auto';
        const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        t.style.pointerEvents = '';
        window.__first = { text: t.textContent, gap: r.top - b.bottom,
          dx: (r.left + r.width / 2) - (b.left + b.width / 2), onTop: !!e && t.contains(e),
          rising: [d, ...d.children].some((x) => x.getAnimations().some((n) => n.playState === 'running')) };
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
      return 0; })()`);
    // a kit Dialog whose autofocused control has a tooltip, in a test panel; keyboard last, so
    // the autofocus counts as keyboard focus and opens the tooltip at once
    await a.ui(`(() => { const { h, Dialog, Button } = window.__kineticTest.kit;
      window.__kineticTest.registerPanel({ id: 't.dialog', title: 'Dialog', defaultPlacement: 'right',
        component: () => h(Dialog, { open: true, title: 'Rising', onClose() {} },
          h(Button, { tooltip: 'Tip under me', 'data-autofocus': true }, 'Go')) });
      return 0; })()`);
    press(a, "Shift");
    await a.settle();
    await a.ui(`window.__kineticLayout.showPanel('t.dialog'), 0`);
    await a.waitFor("window.__first !== null", { label: "the tooltip is drawn" });
    const first = (await a.ui("window.__first")) as Record<string, unknown>;
    expect(first.text).toBe("Tip under me");
    expect(first.rising).toBe(true);
    expect(first.onTop).toBe(true);
    expect(Math.abs((first.gap as number) - TIP_GAP)).toBeLessThanOrEqual(1);
    expect(Math.abs(first.dx as number)).toBeLessThanOrEqual(1);
  });

  it("hovering a tab's close button shows no tooltip (a close X needs none); it keeps its name", async () => {
    const a = await start();
    const BUTTON = `document.querySelector('[data-dock] .k-tab[data-panel="preview"] .k-tab-close button')`;
    // record every tooltip that appears from now on
    await a.ui(`(() => { window.__tips = [];
      new MutationObserver(() => { for (const t of document.querySelectorAll('[role=tooltip]')) window.__tips.push(t.textContent); })
        .observe(document.body, { childList: true, subtree: true }); return 0; })()`);
    const [x, y] = (await a.ui(`(() => { const r = ${BUTTON}.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: x as number, y: y as number });
    await a.waitFor(`${BUTTON}.matches(':hover')`, { label: "the close button is hovered" });
    await a.settle();
    // an absence check: a tooltip comes only from the kit's anchor (or a native title), and the
    // button has neither, so none can appear however long the hover lasts; none has so far
    expect(await a.ui("window.__tips")).toEqual([]);
    expect(
      await a.ui(
        `[${BUTTON}.getAttribute('aria-label'), !!${BUTTON}.closest('.k-tip-anchor'), ${BUTTON}.hasAttribute('title')]`,
      ),
    ).toEqual(["Close Preview", false, false]);
  });

  /** Every dock tab's box, by panel: equal before and after means no tab moved or resized. */
  const TAB_BOXES = `JSON.stringify([...document.querySelectorAll('[data-dock] .dv-tab')].map((t) => {
    const r = t.getBoundingClientRect(); return [t.querySelector('.k-tab')?.dataset.panel, r.left, r.top, r.width, r.height]; }))`;
  const dvTab = (id: string) =>
    `document.querySelector('[data-dock] .k-tab[data-panel="${id}"]').closest('.dv-tab')`;
  const BADGED = dvTab("test.badged");
  /**
   * A plugin panel ("Badged", on the left) whose tab badge draws what `window.__badge.n` says:
   * n > 0 an error badge with n, 0 an empty slot, -1 nothing at all (null), -2 a far too wide
   * span, -3 a throw. Shown docked beside Live Checks.
   */
  async function showBadged(a: AppHarness) {
    await a.ui(`(() => { const { h, useSyncExternalStore, Badge, BadgeGroup, ErrorIcon } = window.__kineticTest.kit;
      const s = window.__badge = { n: 0, ls: new Set(), set(n) { this.n = n; for (const l of this.ls) l(); } };
      const sub = (l) => (s.ls.add(l), () => s.ls.delete(l));
      window.__kineticTest.api.registerPanel({ id: 'test.badged', title: 'Badged', defaultPlacement: 'left',
        component: () => null,
        tabBadge: () => {
          const n = useSyncExternalStore(sub, () => s.n);
          if (n === -1) return null;
          if (n === -2) return h('span', { 'data-wide': '' }, 'W'.repeat(40));
          if (n === -3) throw new Error('badge on purpose');
          return h(BadgeGroup, { place: 'tab', label: n > 0 ? n + (n === 1 ? ' error' : ' errors') : '',
            badges: [n > 0 ? h(Badge, { name: 'error', tone: 'bad', icon: h(ErrorIcon), count: n }) : null] });
        } });
      window.__kineticLayout.showPanel('test.badged'); return 0; })()`);
    await a.waitFor(`!!${BADGED}`, { label: "the badged panel has a tab" });
    await a.settle();
  }
  const setBadge = (a: AppHarness, n: number) => a.ui(`window.__badge.set(${n}), 0`);
  const FACE = `${BADGED}.querySelector('.k-tab-slot').textContent`;

  it("a plugin tab badge keeps its tab's width for 0, 3, 120 and nothing; the name says the count", async () => {
    const a = await start();
    await showBadged(a);
    const rest = await a.ui(TAB_BOXES);
    expect(await a.ui(`${BADGED}.getAttribute('aria-label')`)).toBe("Badged");
    expect(
      await a.ui(`${BADGED}.querySelector('.k-tab-slot').getBoundingClientRect().width > 0`),
    ).toBe(true);
    for (const [n, face, name] of [
      [3, "3", "Badged, 3 errors"],
      [120, "99+", "Badged, 120 errors"],
      [-1, "", "Badged"], // the badge returns null: the slot keeps its room
      [1, "1", "Badged, 1 error"],
      [0, "", "Badged"],
    ] as const) {
      await setBadge(a, n);
      await a.waitFor(
        `${FACE} === '${face}' && ${BADGED}.getAttribute('aria-label') === '${name}'`,
        {
          label: `the tab shows "${face}", named "${name}"`,
        },
      );
      await a.settle();
      expect(await a.ui(TAB_BOXES), `n = ${n}`).toBe(rest);
    }
  });

  it("a plugin tab badge that draws too much is clipped to its slot, clear of the close button", async () => {
    const a = await start();
    await showBadged(a);
    const rest = await a.ui(TAB_BOXES);
    await setBadge(a, -2);
    await a.waitFor(`!!${BADGED}.querySelector('[data-wide]')`, {
      label: "the wide badge is drawn",
    });
    await a.settle();
    expect(await a.ui(TAB_BOXES)).toBe(rest);
    // what is under the gap after the slot, the close button and the space past it: never the badge
    const hits =
      (await a.ui(`(() => { const s = ${BADGED}.querySelector('.k-tab-slot').getBoundingClientRect();
      const c = ${BADGED}.querySelector('.k-tab-close button').getBoundingClientRect(); const y = c.top + c.height / 2;
      return [(s.right + c.left) / 2, c.left + c.width / 2, c.right + 2].map((x) => !!document.elementFromPoint(x, y)?.closest('[data-wide]')); })()`)) as boolean[];
    expect(hits).toEqual([false, false, false]);
    expect(
      await a.ui(`(() => { const c = ${BADGED}.querySelector('.k-tab-close button').getBoundingClientRect();
        return document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2)?.closest('button') === ${BADGED}.querySelector('.k-tab-close button'); })()`),
    ).toBe(true);
  });

  it("a plugin tab badge that throws keeps its slot and is logged; the tab and the dock go on", async () => {
    const a = await start();
    await showBadged(a);
    await setBadge(a, 4);
    await a.waitFor(`${FACE} === '4'`, { label: "the tab shows 4" });
    await a.settle();
    const rest = await a.ui(TAB_BOXES);
    await setBadge(a, -3);
    await a.waitFor(`${FACE} === ''`, { label: "the slot is blank" });
    await a.settle();
    expect(await a.ui(TAB_BOXES)).toBe(rest);
    expect(await a.ui(`${BADGED}.getAttribute('aria-label')`)).toBe("Badged");
    expect(await a.ui(`${BADGED}.querySelector('.k-tab-title').textContent`)).toBe("Badged");
    const log = () =>
      readdirSync(join(a.diagnosticsDir, "logs"))
        .map((f) => readFileSync(join(a.diagnosticsDir, "logs", f), "utf8"))
        .join("");
    await vi.waitFor(
      () => expect(log()).toMatch(/panel tab crashed.*test\.badged.*badge on purpose/),
      {
        timeout: INPUT_WAIT_MS,
      },
    );
  });

  it("a tab's name keeps the badge's words when Dockview rebuilds the tab (a move)", async () => {
    const a = await start();
    await showBadged(a);
    await setBadge(a, 2);
    await a.waitFor(`${BADGED}.getAttribute('aria-label') === 'Badged, 2 errors'`, {
      label: "the name has the words",
    });
    const group = (await a.ui(
      `(() => { const j = window.__kineticLayout.serialize(); const find = (n) => n.type === 'leaf' ? (n.data.views.includes('preview') ? n.data.id : null) : n.data.map(find).find(Boolean) ?? null; return find(j.grid.root); })()`,
    )) as string;
    expect(group).toBeTruthy();
    expect(
      await a.ui(
        `window.__kineticLayout.applyDrop('test.badged', window.__kineticLayout.targets('test.badged').filter((t) => t.drop.k === 'tab' && t.drop.group === ${JSON.stringify(group)}).at(-1).drop)`,
      ),
    ).toBe(true);
    await a.waitFor(
      `${BADGED}?.closest('.dv-groupview')?.querySelector('.k-tab[data-panel="preview"]') != null`,
      { label: "Badged is a tab beside Preview" },
    );
    await a.settle();
    expect(await a.ui(`${BADGED}.getAttribute('aria-label')`)).toBe("Badged, 2 errors");
    expect(await a.ui(`${dvTab("preview")}.getAttribute('aria-label')`)).toBe("Preview");
    // and it still follows the count afterwards
    await setBadge(a, 5);
    await a.waitFor(`${BADGED}.getAttribute('aria-label') === 'Badged, 5 errors'`, {
      label: "the moved tab's name follows the count",
    });
  });

  it("hovering a tab badge shows its words in a tooltip under it", async () => {
    const a = await start();
    await showBadged(a);
    await setBadge(a, 2);
    const ANCHOR = `${BADGED}.querySelector('.k-tab-slot .k-tip-anchor')`;
    await a.waitFor(`!!${ANCHOR}`, { label: "the badge has a tooltip" });
    const [x, y] = (await a.ui(`(() => { const r = ${ANCHOR}.getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: x as number, y: y as number });
    await a.waitFor(
      "!!document.querySelector('[role=tooltip]') && getComputedStyle(document.querySelector('[role=tooltip]')).visibility === 'visible'",
      { label: "the badge's tooltip is shown" },
    );
    expectTipUnder((await a.ui(TIP_PLACE(ANCHOR))) as TipPlace | null, "2 errors");
  });

  it("built-in tabs have no badge: Live Checks and Output leave their slot out", async () => {
    const a = await start();
    await a.ui("window.__kineticLayout.showPanel('output'), 0");
    await a.waitFor(`!!${dvTab("output")}`, { label: "Output has a tab" });
    expect(
      await a.ui(
        `[${dvTab("checks")}, ${dvTab("output")}].map((t) => getComputedStyle(t.querySelector('.k-tab-slot')).display)`,
      ),
    ).toEqual(["none", "none"]);
  });

  it("a mouse click on a tab leaves the focus where it was", async () => {
    const a = await start();
    await a.ui(`document.querySelector(${JSON.stringify(FIRST_CONTROL)}).focus()`);
    await clickOn(a, { js: "[...document.querySelectorAll('[data-dock] .dv-tab')].at(-1)" });
    await a.settle();
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(FIRST_CONTROL)})`)).toBe(
      true,
    );
  });
});

/* Screenshots for the owner's review of the look (KINETIC_LOOK_SHOTS=<folder>): the dock at rest at
   both sizes, a tab's focus ring, a menu, a dialog and the start screen. */
describe.skipIf(!shots)("look review screenshots", () => {
  const save = async (a: Pick<AppHarness, "waitFor" | "capture">, name: string) => {
    await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    mkdirSync(shots as string, { recursive: true });
    writeFileSync(join(shots as string, name), await a.capture());
  };
  for (const [w, h] of [
    [1280, 800],
    [2259, 1271],
  ] as const) {
    it(`the dock at rest at ${w}x${h}`, async () => {
      app = await launchApp({ folder: EXAMPLE_PROJECT, size: [w, h] });
      await app.waitFor(DOCK_READY, { label: "the dock shows its groups" });
      await app.settle();
      await save(app, `dock-${w}x${h}.png`);
    });
  }
  it("a tab's focus ring, a menu and a dialog", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    await app.waitFor(DOCK_READY, { label: "the dock shows its groups" });
    await focusBeforeContent(app);
    await tabInto(app, "[data-dock]");
    await save(app, "tab-focus.png");
    if (MENU_ROW) {
      await app.ui("document.querySelector('.k-menubar-btn').focus()");
      press(app, "Space");
      await app.waitFor("!!document.querySelector('[role=menu] [role=menuitem]')", {
        label: "menu",
      });
      await save(app, "menu.png");
      press(app, "Escape");
    }
    // Settings is its own window: on a private display only (extra-windows.ts)
    if (realExtraWindows()) await save(await openSettingsWindow(app), "settings-window.png");
  });
  it("the status bar counts, and a click on one opening its panel with the keyboard in it", async () => {
    app = await launchApp({ folder: EXAMPLE_PROJECT, size: [1280, 800] });
    await app.waitFor(DOCK_READY, { label: "the dock shows its groups" });
    await app.ui(`(() => { window.__kineticTest.api.registerCheckSource({ id: 'test.src', subscribe: () => () => {},
      get: () => [...Array.from({ length: 2 }, () => ({ severity: 'error', message: 'Title.tsx failed to build' })),
        ...Array.from({ length: 3 }, () => ({ severity: 'warning', message: 'An image is larger than the video' }))] });
      window.__kineticLayout.closePanel('checks');
      window.__kineticTest.api.registerCommand({ id: 'test.fail', title: 'Render', category: 'View', run: () => { throw new Error('[project] Title.tsx: x is not defined'); } });
      return 0; })()`);
    for (let i = 0; i < 2; i++)
      await app.ui("window.__kineticTest.api.runCommand('test.fail').then(() => 0)");
    await app.settle();
    await save(app, "status-counts.png");
    const click = (sel: string) => (app ? clickOn(app, sel) : Promise.resolve());
    await click("[data-status=checks] button");
    await app.waitFor(
      "!!document.activeElement?.closest('.k-panel-host')?.querySelector('[data-panel-body=checks]')",
      { label: "Live Checks has the keyboard" },
    );
    app.input({ type: "mouseMove", x: 640, y: 300 });
    await app.settle();
    await save(app, "status-opens-checks.png");
    await click("[data-status=output] button");
    await app.waitFor("document.activeElement?.classList.contains('k-output-scroll')", {
      label: "Output's log has the keyboard",
    });
    app.input({ type: "mouseMove", x: 640, y: 300 });
    await app.settle();
    await save(app, "status-opens-output.png");
  });
  it("the start screen", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.waitFor("!!document.querySelector('.k-start')", { label: "start screen" });
    await app.settle();
    await save(app, "start.png");
  });
});
