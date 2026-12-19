/**
 * Live Checks panel, status bar count and open-in-editor, in the real window. The editor is a tiny
 * script that records the arguments it was started with. Set KINETIC_LOOK_SHOTS=<folder> to save
 * screenshots of the panel (a schema error, a component build error and a clip error) and the
 * status bar.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RenderRecovery, recoveryFile } from "../../src/main/render-recovery.js";
import { CodedError } from "../../src/shared/coded-error.js";
import { acrossIpc } from "../helpers/across-ipc.js";
import { expectSamePx } from "../helpers/same-px.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
  press,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const STORE = "window.__kineticPreview.store.getState()";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), "kinetic-checks-"));
  temps.push(d);
  return d;
}
/** A copy of a fixture project, so a test can change its files. */
function copyFixture(name: string): string {
  const d = join(temp(), name);
  cpSync(join(fixtures, name), d, { recursive: true });
  return d;
}

async function open(
  name: string,
  dir = copyFixture(name),
): Promise<{ a: AppHarness; dir: string }> {
  const a = await launchApp({ size: [1280, 800], folder: dir });
  app = a;
  await vi.waitFor(async () => expect(await a.ui(`!!${STORE}.project`)).toBe(true), {
    timeout: OPEN_WAIT_MS,
  });
  return { a, dir };
}

describe("checks", () => {
  const crashRetry =
    "document.querySelector('[data-check-group=c1] [data-check=crashed] [data-retry]')";
  const resume = "document.querySelector('[data-resume-preview]')";
  const shown = "document.querySelector('[data-preview-canvas]')?.dataset.shown";
  const draw = { clipId: "c1", component: "Badge", frame: 12 };

  it("shows and clears a loss recorded by a different process", async () => {
    const { a, dir } = await open("ok");
    await a.whenSettled(OPEN_WAIT_MS);
    const memory = new RenderRecovery(a.userDataDir);
    const code = (await a.ui(`${STORE}.project.load.componentCode`)) as string;
    const file = recoveryFile(dir, code);
    memory.lost(file, draw);
    await a.waitFor(`!!${crashRetry}`, { label: "another process disabled Badge" });
    await a.ui(`${crashRetry}.click()`);
    await a.waitFor(`!${crashRetry} && ${STORE}.clipErrors.length === 0`, {
      label: "Badge retried",
    });
    await a.whenSettled(OPEN_WAIT_MS);
    expect(memory.read(file)?.crashes).toEqual([]);
    memory.lost(file, undefined, true);
    await a.waitFor(`!!${resume}`, { label: "another process paused Preview" });
    await a.ui(`${resume}.click()`);
    await a.waitFor(`!${resume} && ${shown} === '0'`, { label: "the resumed Preview" });
    expect(memory.read(file)?.unknown).toBe(0);
  }, 90000);

  it("offers a crashed component in Checks off frame, then redraws only after a user retry", async () => {
    const dir = copyFixture("ok");
    const file = join(dir, "project.json");
    const doc = JSON.parse(readFileSync(file, "utf8"));
    Object.assign(doc.tracks[0].clips[0], { from: 12, duration: 18 });
    writeFileSync(file, JSON.stringify(doc));
    const { a } = await open("ok", dir);
    await a.whenSettled(OPEN_WAIT_MS);
    const state = `${STORE}.project.load`;
    // Only this disposable page dies. No memory exhaustion or race with a running watchdog.
    await a.ui(`window.kinetic.project.slowDraw(${state}.previewId, ${JSON.stringify(draw)}), 0`);
    await a.crashRenderer();
    await vi.waitFor(async () => expect(await a.ui(`!!${crashRetry}`)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    await a.whenSettled(OPEN_WAIT_MS);
    expect(await a.ui(`${STORE}.playback.frame`)).toBe(0);
    expect(await a.ui(`${STORE}.clipErrors`)).toMatchObject([
      { clipId: "c1", component: "Badge", kind: "crashed", frame: 12 },
    ]);
    expect(await a.ui(`${crashRetry}.getAttribute("aria-label")`)).toContain("Badge");
    // Offscreen pages need focus after a reload. Tab gives the button keyboard focus:
    // after pointer focus Space would play the video.
    await a.focusMain();
    await a.ui("document.querySelector('[data-check=crashed] .k-check-row').focus(), 0");
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${crashRetry}`, { label: "Tab reaches Retry" });
    press(a, "Space");
    await a.waitFor(`!${crashRetry} && ${STORE}.clipErrors.length === 0`, {
      label: "the component is enabled again",
    });
    await a.whenSettled(OPEN_WAIT_MS);
    expect(await a.ui(`${state}.recovery.crashes`)).toEqual([]);
    expect(await a.ui("document.activeElement?.hasAttribute('data-checks-filter')")).toBe(true);
    await a.ui(`${STORE}.setFrame(12)`);
    await a.waitFor(`${shown} === '12'`, { label: "the retried clip in view" });
    expect(await a.ui(`${STORE}.clipErrors`)).toEqual([]);
  }, 90000);

  it("an unidentified loss reopens paused and Try Again draws the same project once", async () => {
    const { a } = await open("ok");
    await a.whenSettled(OPEN_WAIT_MS);
    await a.crashRenderer();
    await vi.waitFor(async () => expect(await a.ui(`!!${resume}`)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    await a.whenSettled(OPEN_WAIT_MS);
    expect(await a.ui(`${shown} ?? null`)).toBeNull();
    await a.focusMain();
    await a.ui("document.querySelector('[data-panel-body=preview] [data-viewport]').focus(), 0");
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${resume}`, { label: "Tab reaches Try Again" });
    press(a, "Enter");
    await a.waitFor(`!${resume} && ${shown} === '0'`, { label: "the resumed Preview" });
    expect(await a.ui(`${STORE}.project.name`)).toBe("ok");
  }, 90000);

  it("a component that throws shows a clip error row; clicking calls openInEditor with file and line", async () => {
    const { a } = await open("problems");
    // The editor: node running a script that writes the arguments it got, one per line (a
    // program, not a shell script, so it also starts on Windows).
    const log = join(temp(), "editor.log");
    const script = join(temp(), "editor.cjs");
    writeFileSync(
      script,
      `const fs = require("node:fs");
       const log = ${JSON.stringify(log)};
       fs.writeFileSync(log, process.argv.slice(2).map((a) => a + "\\n").join(""));
       fs.writeFileSync(log + ".done", "");`,
    );
    const editor = `"${process.execPath}" "${script}" --at {line} {file}`;
    await a.ui(
      `window.kinetic.settings.set("machine", "kinetic.editing.editorCommand", ${JSON.stringify(editor)})`,
    );

    const row = "[data-check-group=c1] [data-check=draw-threw] button";
    await vi.waitFor(
      async () => expect(await a.ui(`!!document.querySelector('${row}')`)).toBe(true),
      {
        timeout: OPEN_WAIT_MS,
      },
    );
    const text = (await a.ui(`document.querySelector('${row}').textContent`)) as string;
    expect(text).toContain("Error");
    expect(text).toContain("Boom could not draw");
    expect(text).toContain("Boom, frame 0");
    // The status bar counts it.
    expect(await a.ui("document.querySelector('[data-status=checks]')?.dataset.count")).toBe("1");

    // The separate editor signals once the argument file is closed. Observe that
    // event before reading its log, even if the child runs before the click returns.
    let published = false;
    const watcher = watch(dirname(log), (_, name) => {
      if (name === "editor.log.done") published = true;
    });
    try {
      await a.ui(`document.querySelector('${row}').click()`);
      await vi.waitFor(() => expect(published).toBe(true), { timeout: INPUT_WAIT_MS });
    } finally {
      watcher.close();
    }
    await a.whenSettled();
    const [flag, line, file] = readFileSync(log, "utf8").trim().split("\n");
    expect(flag).toBe("--at");
    expect(line).toBe("7"); // the throw inside draw(), not its declaration
    expect(file?.endsWith(join("components", "Boom.ts"))).toBe(true);
  });

  it("a row's 'Open in editor' is a kit tooltip: on keyboard focus, read as its description, row full width", async () => {
    const { a } = await open("problems");
    const row = "[data-check-group=c1] [data-check=draw-threw] button";
    await vi.waitFor(
      async () => expect(await a.ui(`!!document.querySelector('${row}')`)).toBe(true),
      { timeout: OPEN_WAIT_MS },
    );
    expect(await a.ui(`document.querySelector('${row}').hasAttribute('title')`)).toBe(false);
    const widths = (await a.ui(`(() => { const b = document.querySelector('${row}');
      return [b.getBoundingClientRect().width, b.closest('li').getBoundingClientRect().width]; })()`)) as [
      number,
      number,
    ];
    expectSamePx(widths[0], widths[1], "button vs row width");
    await a.ui(`document.querySelector('${row}').focus({ focusVisible: true })`);
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[role=tooltip]')?.textContent ?? null")).toBe(
          "Open in editor",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    const described = await a.ui(`(document.activeElement.getAttribute('aria-describedby') ?? '')
      .split(/\\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')`);
    expect(described).toBe("Open in editor");
  });

  it("refuses to open a file outside the project, and calls from anything but the UI window", async () => {
    const { a } = await open("problems");
    const call = (f: string) =>
      a.ui(
        `window.kinetic.project.openInEditor(${JSON.stringify(f)}, 1).then(() => "opened", (e) => e.message)`,
      ) as Promise<string>;
    expect(await call("/etc/passwd")).toContain("outside the project folder");
    expect(await call("../../etc/passwd")).toContain("outside the project folder");
    expect(await call("components/Missing.ts")).toContain("doesn't exist");
    const bad = (await a.ui(
      `window.kinetic.project.openInEditor("project.json", 0).then(() => "opened", (e) => e.message)`,
    )) as string;
    expect(bad).toContain("line");
  });

  it("an editor program that isn't there: the warn toast with Open Settings, no application failure (#322)", async () => {
    const { a } = await open("problems");
    // Electron's real wrapper is what the unit tests' acrossIpc builds, a class's own name kept
    const real = (await a.ui(
      `window.kinetic.project.openInEditor("components/Missing.ts", 1).then(() => "opened", (e) => e.message)`,
    )) as string;
    const english = real.slice(real.indexOf("\n") + 1);
    expect(real).toBe(
      acrossIpc(
        new CodedError("missing", { file: "components/Missing.ts" }, english),
        "project:openInEditor",
      ).message,
    );

    const missing = join(temp(), "no-such-editor");
    await a.ui(
      `window.kinetic.settings.set("machine", "kinetic.editing.editorCommand", ${JSON.stringify(`"${missing}" {file}`)})`,
    );
    const row = "[data-check-group=c1] [data-check=draw-threw] button";
    await vi.waitFor(
      async () => expect(await a.ui(`!!document.querySelector('${row}')`)).toBe(true),
      { timeout: OPEN_WAIT_MS },
    );
    // only the click's toast (the launch may have raised the Compact layout's)
    await a.ui("window.__kineticPreview.store.setState({ toasts: [] })");
    await a.ui(`document.querySelector('${row}').click()`);
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.toasts.length`)).toBe(1), {
      timeout: INPUT_WAIT_MS,
    });
    expect(
      await a.ui(
        `(({ text, tone, actions }) => ({ text, tone, actions: actions?.map((x) => x.label) }))(${STORE}.toasts[0])`,
      ),
    ).toEqual({
      text: "Couldn't find the editor (no-such-editor). Check Editor Command in Settings.",
      tone: "warn",
      actions: ["Open Settings"],
    });
    // The user's own setup, not an application failure: main's English goes to Output (the
    // failure branch, which logs "command failed" to diagnostics, adds no Output line)
    expect(await a.ui("window.__kineticTest.output()")).toContain(
      `Couldn't find ${missing}. Check the editor command in Settings.`,
    );
  });

  it("the Checks panel title, empty state and status text", async () => {
    const { a } = await open("ok");
    const COUNT = "document.querySelector('[data-status=checks]')?.dataset.count";
    await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe("0"), { timeout: OPEN_WAIT_MS });
    const button = "document.querySelector('[data-status=checks] button')";
    expect(await a.ui(`${button}.getAttribute('aria-label')`)).toBe("All checks pass");
    // The face is a badge: an icon, no words.
    expect(await a.ui(`${button}.querySelector('[data-badge=pass]') !== null`)).toBe(true);
    expect(await a.ui(`${button}.innerText.trim()`)).toBe("");
    await a.ui(`${button}.click()`);
    await vi.waitFor(
      async () =>
        expect(await a.ui("!!document.querySelector('[data-panel-body=checks]')")).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    expect(
      await a.ui("document.querySelector('.k-tab[data-panel=checks]')?.textContent"),
    ).toContain("Live Checks");
    const body = (await a.ui(
      "document.querySelector('[data-panel-body=checks]').textContent",
    )) as string;
    expect(body).toContain("All checks pass");
    // Two errors and a warning read short: "2 errors, 1 warning".
    await a.ui(
      "(window.__off = window.__kineticTest.api.registerCheckSource({ id: 'test.src', get: () => [{ severity: 'error', message: 'a' }, { severity: 'error', message: 'b' }, { severity: 'warning', message: 'c' }], subscribe: () => () => {} }), 0)",
    );
    await vi.waitFor(
      async () =>
        expect(await a.ui(`${button}.getAttribute('aria-label')`)).toBe("2 errors, 1 warning"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(
      await a.ui(
        `[...${button}.querySelectorAll('[data-badge]')].map(b => b.dataset.badge + b.textContent)`,
      ),
    ).toEqual(["error2", "warning1"]);
    // The list keeps room for its scrollbar, so rows never narrow when it starts to scroll.
    expect(
      await a.ui("getComputedStyle(document.querySelector('.k-checks-scroll')).scrollbarGutter"),
    ).toBe("stable");
    // Changes are announced politely, in words. The live region changes at most once a second
    // (ANNOUNCE_GAP_MS), and "All checks pass" was announced just before, so this can take a
    // full second by design: wait with the harness's bound, not vi.waitFor's 1 s default.
    await a.waitFor(
      `document.querySelector('[data-status=checks] [data-badge-group] [role=status]')?.textContent === "2 errors, 1 warning"`,
      { label: "the live region announcing 2 errors, 1 warning" },
    );
  });

  it("a fixed value in a component's draw is a suggestion row; the status count still passes", async () => {
    const dir = copyFixture("ok");
    writeFileSync(
      join(dir, "components", "Live.ts"),
      `import { defineComponent, p } from "kinetic";
export default defineComponent({
  name: "Live",
  props: { size: p.number({ default: 64 }) },
  draw(ctx, props) {
    ctx.fillStyle = "#ff0000";
  },
});
`,
    );
    const a = await launchApp({ size: [1280, 800], folder: dir });
    app = a;
    await vi.waitFor(async () => expect(await a.ui(`!!${STORE}.project`)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    const button = "document.querySelector('[data-status=checks] button')";
    await vi.waitFor(
      async () =>
        expect(await a.ui(`${button}.getAttribute('aria-label')`)).toBe("All checks pass"),
      { timeout: OPEN_WAIT_MS },
    );
    await a.ui(`${button}.click()`);
    const row = "[data-panel-body=checks] [data-check=literal-in-draw]";
    const summary = "document.querySelector('.k-checks-summary [data-badge-group]')";
    const badges = `[...${summary}.querySelectorAll('[data-badge]')].map(b => b.dataset.badge + b.textContent)`;
    // not listed and not counted until the user asks: the panel says that all checks pass (#467)
    await a.waitFor(
      "document.querySelector('[data-panel-body=checks]')?.textContent.includes('All checks pass')",
      { label: "the panel passes" },
    );
    expect(await a.ui(`!!document.querySelector('${row}')`)).toBe(false);
    expect(await a.ui(badges)).toEqual([]);
    const bar = await a.ui(
      "document.querySelector('[data-checks-filter]').getBoundingClientRect().x",
    );
    await clickOn(a, "[data-checks-filter]");
    await a.waitFor("!!document.querySelector('[role=menu]')", { label: "filter menu open" });
    await clickOn(a, {
      js: "[...document.querySelectorAll('[role=menuitemcheckbox]')].find((e) => e.textContent.includes('Suggestions'))",
    });
    await vi.waitFor(
      async () =>
        expect(await a.ui(`document.querySelector('${row}')?.dataset.severity`)).toBe("suggestion"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await a.ui(`document.querySelector('${row} .k-check-message').textContent`)).toBe(
      'Live has 1 fixed value clips can\'t change: "#ff0000" (line 6). Make it a prop, or keep it as a named constant at the top of the file',
    );
    expect(await a.ui(`document.querySelector('${row} .k-check-where').textContent`)).toBe(
      "components/Live.ts:6:21",
    );
    expect(await a.ui(`${summary}.querySelector('.k-visually-hidden').textContent`)).toBe(
      "1 suggestion",
    );
    expect(await a.ui(badges)).toEqual(["suggestion1"]);
    // nothing moved, and the funnel isn't tinted: nothing that may be wrong is hidden
    expect(
      await a.ui("document.querySelector('[data-checks-filter]').getBoundingClientRect().x"),
    ).toBe(bar);
    expect(
      await a.ui(
        "document.querySelector('[data-checks-filter]').classList.contains('k-iconbtn--on')",
      ),
    ).toBe(false);
  });

  it("the Live Checks summary is a badge group with the words in its label", async () => {
    const { a } = await open("ok");
    await a.ui(
      "(window.__off = window.__kineticTest.api.registerCheckSource({ id: 'test.src', get: () => [{ severity: 'error', message: 'a' }, { severity: 'error', message: 'b' }, { severity: 'warning', message: 'c' }], subscribe: () => () => {} }), 0)",
    );
    await a.ui("window.__kineticTest.api.runCommand('window.show.checks').then(() => 0)");
    const GROUP = "document.querySelector('[data-panel-body=checks] [data-badge-group]')";
    await vi.waitFor(async () => expect(await a.ui(`!!${GROUP}`)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    expect(
      await a.ui(
        `[...${GROUP}.querySelectorAll('[data-badge]')].map(b => b.dataset.badge + ':' + b.textContent)`,
      ),
    ).toEqual(["error:2", "warning:1"]);
    // The words: for assistive technology only. The status bar count is the one live voice.
    expect(await a.ui(`${GROUP}.querySelector('[role=status]')`)).toBeNull();
    expect(await a.ui(`${GROUP}.querySelector('.k-visually-hidden').textContent`)).toBe(
      "2 errors, 1 warning",
    );
    // No visible sentence: nothing that is painted spells the counts out.
    expect(
      await a.ui(`(() => {
        const panel = document.querySelector('[data-panel-body=checks]');
        const hidden = new Set(panel.querySelectorAll('.k-visually-hidden'));
        const w = document.createTreeWalker(panel.querySelector('.k-checks-summary'), NodeFilter.SHOW_TEXT);
        const seen = [];
        for (let n = w.nextNode(); n; n = w.nextNode())
          if (!hidden.has(n.parentElement) && n.textContent.trim()) seen.push(n.textContent.trim());
        return seen;
      })()`),
    ).toEqual(["2", "1"]);
    // No second count region: the panel does not repeat the bar. Its one live region speaks
    // only when a filter changes, so it is empty here.
    expect(
      await a.ui(
        "[...document.querySelectorAll('[data-panel-body=checks] [role=status]')].map(e => e.textContent)",
      ),
    ).toEqual([""]);
    expect(
      await a.ui("document.querySelectorAll('[data-status=checks] [role=status]').length"),
    ).toBe(1);
  });

  it("the count's live region is announced at most once a second, the final text last", async () => {
    const { a } = await open("ok");
    const REGION = "document.querySelector('[data-status=checks] [role=status]')";
    await vi.waitFor(
      async () => expect(await a.ui(`${REGION}?.textContent`)).toBe("All checks pass"),
      {
        timeout: OPEN_WAIT_MS,
      },
    );
    // The region was on the page before its first change.
    await a.ui(`(() => {
      window.__said = [];
      new MutationObserver(() => window.__said.push([performance.now(), ${REGION}.textContent]))
        .observe(${REGION}, { childList: true, characterData: true, subtree: true });
      let n = 0; const subs = new Set();
      window.__off = window.__kineticTest.api.registerCheckSource({ id: 'test.churn',
        get: () => Array.from({ length: n }, () => ({ severity: 'warning', message: 'w' })),
        subscribe: (f) => { subs.add(f); return () => subs.delete(f) } });
      window.__churn = (k) => { n = k; for (const f of subs) f(); };
      return 0; })()`);
    // Five changes inside one call (in the page, so test-runner load cannot stretch them).
    const churn = (await a.ui(`(async () => {
      const t0 = performance.now();
      for (const k of [1, 2, 3, 4, 5]) { window.__churn(k); await new Promise((r) => setTimeout(r, 60)); }
      return performance.now() - t0; })()`)) as number;
    await vi.waitFor(async () => expect(await a.ui(`${REGION}.textContent`)).toBe("5 warnings"), {
      timeout: INPUT_WAIT_MS,
    });
    const said = (await a.ui("window.__said")) as [number, string][];
    const GAP = 1000; // ANNOUNCE_GAP_MS
    expect(said.at(-1)?.[1]).toBe("5 warnings");
    // However long the churn took: announcements are a gap apart, and there are few of them.
    for (let i = 1; i < said.length; i++)
      expect((said[i]?.[0] ?? 0) - (said[i - 1]?.[0] ?? 0)).toBeGreaterThanOrEqual(GAP - 50);
    expect(said.length).toBeLessThanOrEqual(Math.ceil(churn / GAP) + 1);
  });

  it("the summary badges keep their width from 0 to 99+ checks", async () => {
    const { a } = await open("ok");
    await a.ui("window.__kineticTest.api.runCommand('window.show.checks').then(() => 0)");
    const MEASURE = `(() => {
      const g = document.querySelector('[data-panel-body=checks] [data-badge-group]');
      const row = document.querySelector('[data-panel-body=checks] .k-check');
      if (!g || !row) return null;
      const r = g.getBoundingClientRect();
      return [r.left, r.width, r.height, row.getBoundingClientRect().top];
    })()`;
    const seen: unknown[] = [];
    for (const [e, w] of [
      [0, 1],
      [1, 1],
      [120, 0],
    ] as const) {
      await a.ui(
        `(() => { window.__off?.(); window.__off = window.__kineticTest.api.registerCheckSource({ id: 'test.src', get: () => [...Array.from({ length: ${e} }, () => ({ severity: 'error', message: 'e' })), ...Array.from({ length: ${w} }, () => ({ severity: 'warning', message: 'w' }))], subscribe: () => () => {} }); return 0; })()`,
      );
      await vi.waitFor(async () => expect(await a.ui(`${MEASURE} !== null`)).toBe(true), {
        timeout: OPEN_WAIT_MS,
      });
      await vi.waitFor(
        async () =>
          expect(
            await a.ui("document.querySelectorAll('[data-panel-body=checks] .k-check').length"),
          ).toBe(e + w),
        { timeout: OPEN_WAIT_MS },
      );
      seen.push(await a.ui(MEASURE));
    }
    expect(
      await a.ui(
        "[...document.querySelectorAll('[data-panel-body=checks] .k-checks-summary [data-badge]')].map(b => b.textContent)",
      ),
    ).toEqual(["99+"]);
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
  });

  it("the status bar count opens the Live Checks panel", async () => {
    const { a } = await open("problems");
    // The one error is Boom's clip error: it exists only once the preview worker has bundled and
    // drawn the component (0.2-1 s at load 28 alone, longer beside other launches), so the wait
    // gets the bound this file gives that first draw everywhere else, not vi.waitFor's 1 s.
    await a.waitFor("document.querySelector('[data-status=checks]')?.dataset.count === '1'", {
      label: "the status bar counts Boom's clip error",
      timeoutMs: 15_000,
    });
    expect(
      await a.ui(
        "document.querySelector('[data-status=checks] button').getAttribute('aria-label')",
      ),
    ).toBe("1 error");
    await a.ui("document.querySelector('[data-status=checks] button').click()");
    await a.waitFor("!!document.querySelector('[data-panel-body=checks]')", {
      label: "the Live Checks panel open",
    });
  });

  it("retries only on request, keeps focus after another timeout and recovers without a code edit", async () => {
    const dir = copyFixture("hang");
    writeFileSync(
      join(dir, "components", "Spin.ts"),
      `import { defineComponent } from "kinetic";
      export default defineComponent({
        name: "Spin", props: {},
        draw(_ctx, _props, time) { if (time.frame === 20) for (;;) {} },
      });`,
    );
    const a = await launchApp({ size: [1280, 800], folder: dir });
    app = a;
    await a.waitFor(`!!${STORE}.project`, { label: "project open" });
    await a.ui(`${STORE}.setFrame(20)`);
    const row = "[data-check-group=spin] [data-check=timed-out]";
    const retry = `document.querySelector('${row} [data-retry]')`;
    await a.waitFor(`!!document.querySelector('${row}')`, {
      label: "watchdog stopped Spin",
      timeoutMs: OPEN_WAIT_MS,
    });
    expect(await a.ui(`${retry}?.getAttribute('aria-label') ?? null`)).toBe(
      "Try spin Again in Preview",
    );
    // An extension naming the same clip and check in the same group has no retry action.
    await a.ui(`window.__off = window.__kineticTest.api.registerCheckSource({
      id: 'test.timeout', subscribe: () => () => {},
      get: () => [{severity: 'error', message: 'another check', code: 'timed-out', clip: 'spin', group: { id: 'spin', title: 'Spin' }}]
    }), 0`);
    await a.waitFor(`document.querySelectorAll('${row}').length === 2`, { label: "both sources" });
    expect(await a.ui(`document.querySelectorAll('${row} [data-retry]').length`)).toBe(1);
    await a.ui("window.__off()");
    await a.waitFor(`document.querySelectorAll('${row}').length === 1`, { label: "only Preview" });
    await a.ui(`window.__kineticPreview.watchdogHold.fired = 0,
      window.__kineticPreview.watchdogHold.until = new Promise((r) => { window.__releaseWatchdog = r; }),
      window.__timeout = ${STORE}.clipErrors,
      document.querySelector('${row} .k-check-row').focus(), 0`);
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${retry}`, {
      label: "Tab reaches the retry button",
    });
    press(a, "Space");
    await a.waitFor(`${retry}?.getAttribute('aria-disabled')==='true'`, {
      label: "the button is disabled while drawing",
    });
    await a.waitFor("window.__kineticPreview.watchdogHold.fired > 0", {
      label: "the single retry timed out",
      timeoutMs: OPEN_WAIT_MS,
    });
    expect(await a.ui(`${retry}.getAttribute('aria-disabled')`)).toBe("true");
    await a.ui("window.__kineticPreview.watchdogHold.until = null, window.__releaseWatchdog(), 0");
    await a.waitFor(
      `${retry} && !${retry}.hasAttribute('aria-disabled') && document.activeElement === ${retry}`,
      {
        label: "the retry button keeps focus after a second timeout",
      },
    );
    await a.ui(`${STORE}.setFrame(21)`);
    await a.waitFor(`${STORE}.clipErrors[0]?.frame === 21`, {
      label: "the clip is still disabled on the next frame",
    });
    expect(await a.ui(`document.activeElement === ${retry}`)).toBe(true);
    await a.ui(`${retry}.click()`);
    await a.waitFor(
      `${STORE}.clipErrors.length === 0 && document.activeElement?.hasAttribute('data-checks-filter')`,
      {
        label: "redrawn without the placeholder, focus on the filter",
      },
    );
    // A reported timeout alone cannot re-enable the action.
    await a.ui(`${STORE}.setClipErrors(window.__timeout)`);
    await a.waitFor(`!!document.querySelector('${row}')`, { label: "reported timeout" });
    expect(await a.ui(`!!${retry}`)).toBe(false);
  });

  it("hanging draw() in playback: clip shows placeholder, playback continues, the UI thread keeps running", async () => {
    const { a } = await open("hang");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-preview-canvas]')?.dataset.shown")).toBe(
          "0",
        ),
      { timeout: OPEN_WAIT_MS },
    );
    // Looping, so playback cannot end during the waits below: the fixture is 450 frames (15 s),
    // and under load the steps up to the measurement can take longer than that. Without it a
    // project that had simply ended (playback stops at its last frame) read as "playback stopped".
    await a.ui(`${STORE}.setLoop(true)`);
    expect(await a.ui(`${STORE}.playback.loop`)).toBe(true);
    // The watchdog waits for the test (its hold) once it fires: the checks below run while
    // draw() hangs whatever the load, rather than racing the watchdog's 3 s timer.
    await a.ui(
      "window.__kineticPreview.watchdogHold.fired = 0, window.__kineticPreview.watchdogHold.until = new Promise((r) => { window.__releaseWatchdog = r; }), 0",
    );
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(true), {
      timeout: INPUT_WAIT_MS,
    });
    // Playback reaches the clip at frame 20 and draw() hangs there: from then on the preview asks
    // the worker for a frame of Spin (one request at a time, so the hanging one is the next).
    await a.waitFor(`${STORE}.playback.frame >= 20`, {
      label: "playback reached the hanging clip",
    });
    expect(await a.ui(`${STORE}.clipErrors.length`)).toBe(0); // still hanging, not yet stopped
    // the watchdog has fired and waits on its hold: the hang is past its timer, so the tasks
    // below run while a stop is due, not merely before the timer
    await a.waitFor("window.__kineticPreview.watchdogHold.fired > 0", {
      label: "the held watchdog fired",
      timeoutMs: OPEN_WAIT_MS,
    });
    // The UI thread never runs component code (spec: rendering runs in a worker), so it keeps
    // running tasks while draw() hangs. Counted, not timed (#121): the page runs five tasks,
    // 100 ms apart, and notes for each whether the clip had been stopped yet. All five run
    // while the hang is live: the watchdog is held, so none can see the clip stopped, whatever
    // the load. Were draw() on the UI thread, the page could run nothing until the hang ended,
    // so this call would never answer. No latency bound in ms: load delays tasks, so it would
    // judge the machine, not the code.
    const stopped = (await a.ui(`(async () => {
      const seen = [];
      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setTimeout(r, 0));
        seen.push(${STORE}.clipErrors.length > 0);
        await new Promise((r) => setTimeout(r, 100));
      }
      return seen;
    })()`)) as boolean[];
    expect(stopped, "all five tasks ran while draw() still hung").toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    await a.ui("window.__kineticPreview.watchdogHold.until = null, window.__releaseWatchdog(), 0");

    // The watchdog stops the clip: an error row appears, the picture shows the placeholder.
    await vi.waitFor(
      async () =>
        expect(await a.ui(`${STORE}.clipErrors.map((c) => c.kind + ":" + c.clipId)`)).toEqual([
          "timed-out:spin",
        ]),
      { timeout: OPEN_WAIT_MS },
    );
    // Playback keeps going, measured in the page on its own clock (whatever the display's refresh
    // rate), so test-runner load cannot stretch it. Two things are checked:
    // - The clock still moves the frame (30 fps here), over about 600 ms: by at least half what
    //   the page's clock allows, and by 5 or more. This catches playback paused, stopped or
    //   reset by the error.
    // - The drawn frame (`dataset.shown`) keeps changing: 3 different frames are shown within
    //   INPUT_WAIT_MS. The clock moves `playback.frame` whatever the worker does, so only this
    //   catches the picture freezing while the clock runs on (for example, frames that keep
    //   hanging after the watchdog). It waits for the frames rather than counting them in a
    //   fixed window, so a worker slowed by load still passes; a frozen picture fails as
    //   "drew 1".
    const [moved, ms, drawn, drawnMs] = (await a.ui(`new Promise((done) => {
      const s = () => ${STORE}.playback;
      const c = document.querySelector('[data-preview-canvas]');
      const f0 = s().frame, t0 = performance.now(), seen = new Set([c.dataset.shown]);
      let clock = null;
      const t = () => {
        seen.add(c.dataset.shown);
        const ms = performance.now() - t0;
        // modulo the length: with loop on, playback may wrap (449 -> 0) inside the window
        const d = ${STORE}.project.length;
        if (clock === null && ms >= 600) clock = [(((s().frame - f0) % d) + d) % d, ms];
        if (clock !== null && (seen.size >= 3 || ms >= ${INPUT_WAIT_MS}))
          done([...clock, seen.size, ms]);
        else requestAnimationFrame(t);
      };
      requestAnimationFrame(t); })`)) as [number, number, number, number];
    const fps = (await a.ui(`${STORE}.project.fps`)) as number;
    const said = `moved ${moved} frames in ${Math.round(ms)} ms; drew ${drawn} in ${Math.round(drawnMs)} ms`;
    expect(moved, said).toBeGreaterThanOrEqual(5);
    expect(moved, said).toBeGreaterThanOrEqual(Math.floor(((ms * fps) / 1000) * 0.5));
    expect(drawn, said).toBeGreaterThanOrEqual(3);
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(true);
    // The canvas centre is the placeholder's red (#ff2d55), read on a drawn frame inside the
    // clip (frames 20 on): with loop on, playback may have wrapped to the empty frames 0 to 19.
    const px = await a.ui(`new Promise((done) => {
      const src = document.querySelector('[data-preview-canvas]');
      const until = performance.now() + ${INPUT_WAIT_MS};
      const read = () => {
        if (Number(src.dataset.shown) < 20) {
          if (performance.now() >= until) return done(null);
          return requestAnimationFrame(read);
        }
        const c = document.createElement('canvas');
        c.width = src.width; c.height = src.height;
        const g = c.getContext('2d');
        g.drawImage(src, 0, 0);
        done(Array.from(g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data));
      };
      read(); })`);
    expect(px, "the canvas reached frame 20 and drew the red placeholder").toEqual([
      255, 45, 85, 255,
    ]);
    expect(
      await a.ui("!!document.querySelector('[data-check-group=spin] [data-check=timed-out]')"),
    ).toBe(true);
  });

  it("lists a component build error, a missing file and a clip error; then a schema error", async () => {
    const { a, dir } = await open("problems");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.clipErrors.length`)).toBe(1), {
      timeout: OPEN_WAIT_MS,
    });
    const shots = process.env.KINETIC_LOOK_SHOTS;
    const shoot = async (name: string) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
      writeFileSync(join(shots, name), await a.capture());
    };
    const codes = async () => (await a.ui(`${STORE}.problems.map((p) => p.code)`)) as string[];
    const rows = () => a.ui("document.querySelectorAll('.k-check').length");

    // A component that does not build: the open project stays, the clip error stays too.
    await a.whenSettled(); // nothing of the open is still writing
    const proj = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
    writeFileSync(
      join(dir, "components", "Broken.ts"),
      "export default {\n  name: 'Broken',\n  draw( {\n",
    );
    proj.assets = [{ id: "logo", type: "image", path: "assets/logo.png" }];
    writeFileSync(join(dir, "project.json"), JSON.stringify(proj, null, 2));
    // the two writes can land in one reload or two: wait for both effects
    await vi.waitFor(
      async () =>
        expect(await codes()).toEqual(
          expect.arrayContaining(["component-build", "missing-asset-file"]),
        ),
      { timeout: OPEN_WAIT_MS },
    );
    await a.ui("document.querySelector('[data-status=checks] button').click()");
    await vi.waitFor(async () => expect(await rows()).toBe(3), { timeout: INPUT_WAIT_MS });
    expect(
      await a.ui(
        "document.querySelector('[data-status=checks] button').getAttribute('aria-label')",
      ),
    ).toBe("3 errors");
    await shoot("task-13-problems-build.png");

    // A project.json that breaks the schema.
    rmSync(join(dir, "components", "Broken.ts"));
    proj.assets = [];
    proj.settings.fps = "fast";
    writeFileSync(join(dir, "project.json"), JSON.stringify(proj, null, 2));
    await vi.waitFor(async () => expect(await codes()).toEqual(["schema"]), {
      timeout: OPEN_WAIT_MS,
    });
    await vi.waitFor(async () => expect(await rows()).toBe(2), { timeout: INPUT_WAIT_MS });
    await shoot("task-13-problems-schema.png");
  });

  it("a mistake only the preview worker finds (an invalid prop) shows in Live Checks, the count and the title; fixing it clears them", async () => {
    const { a, dir } = await open("ok");
    const file = join(dir, "project.json");
    await a.whenSettled(); // nothing of the open is still writing
    const proj = JSON.parse(readFileSync(file, "utf8"));
    const COUNT = "document.querySelector('[data-status=checks]')?.dataset.count";
    await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe("0"), { timeout: OPEN_WAIT_MS });

    proj.tracks[0].clips[0].props.size = -5; // Badge's size has min 1
    writeFileSync(file, JSON.stringify(proj, null, 2));
    await vi.waitFor(
      async () =>
        expect(
          await a.ui(`window.__kineticPreview.store.getState().workerProblems.map((p) => p.code)`),
        ).toContain("invalid-prop"),
      { timeout: OPEN_WAIT_MS },
    );
    expect(await a.ui(`${STORE}.problems`)).toEqual([]); // main didn't find it
    await a.ui("document.querySelector('[data-status=checks] button').click()");
    await vi.waitFor(
      async () =>
        expect(
          await a.ui(
            "[...document.querySelectorAll('.k-check')].some((r) => /size/.test(r.textContent))",
          ),
        ).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    expect(Number(await a.ui(COUNT))).toBeGreaterThanOrEqual(1);
    await vi.waitFor(async () => expect(await a.title()).toContain("(Errors) – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });

    proj.tracks[0].clips[0].props.size = 300;
    writeFileSync(file, JSON.stringify(proj, null, 2));
    await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe("0"), { timeout: OPEN_WAIT_MS });
    await vi.waitFor(async () => expect(await a.title()).not.toContain("(Errors) – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui("document.querySelectorAll('.k-check').length")).toBe(0);
  });

  it("a check source registered through the API shows its rows in the Live Checks panel and in the count", async () => {
    const { a } = await open("ok");
    const COUNT = "document.querySelector('[data-status=checks]')?.dataset.count";
    await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe("0"), { timeout: OPEN_WAIT_MS });
    await a.ui(
      "(window.__off = window.__kineticTest.api.registerCheckSource({ id: 'test.src', get: () => [{ severity: 'warning', message: 'From a test source', code: 'test' }], subscribe: () => () => {} }), 0)",
    );
    await a.ui("document.querySelector('[data-status=checks] button').click()");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-check=test]')?.textContent")).toContain(
          "From a test source",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await a.ui(COUNT)).toBe("1");
    await a.ui("(window.__off(), 0)");
    await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe("0"), { timeout: INPUT_WAIT_MS });
  });
  it("the count appearing, changing or disappearing does not move the version label", async () => {
    // The version label is the last item on the right; the count sits to its left.
    const VERSION = `(() => {
      const r = document.querySelector('.k-statusbar-right').lastElementChild.getBoundingClientRect();
      return [r.left, r.right, r.top, r.height];
    })()`;
    const COUNT = "document.querySelector('[data-status=checks]')?.dataset.count";

    const SLOT = `(() => { const r = document.querySelector('[data-status=checks]')?.getBoundingClientRect(); return r ? [r.left, r.width] : null; })()`;
    // No project and no checks: the count's slot is there, empty.
    const bare = await launchApp({ size: [1280, 800] });
    app = bare;
    await vi.waitFor(
      async () =>
        expect(await bare.ui("!!document.querySelector('.k-statusbar-right')")).toBe(true),
      { timeout: OPEN_WAIT_MS },
    );
    expect(await bare.ui(COUNT)).toBeUndefined();
    expect(await bare.ui("document.querySelector('[data-status=checks] button')")).toBeNull();
    const hidden = await bare.ui(VERSION);
    const emptySlot = await bare.ui(SLOT);
    expect(emptySlot).not.toBeNull();
    await bare.quit();
    app = undefined;

    // A project is open: the count shows "All checks pass", then "1 warning".
    const { a } = await open("ok");
    await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe("0"), { timeout: OPEN_WAIT_MS });
    expect(await a.ui(VERSION)).toEqual(hidden);
    await a.ui(
      "(window.__off = window.__kineticTest.api.registerCheckSource({ id: 'test.src', get: () => [{ severity: 'warning', message: 'x' }], subscribe: () => () => {} }), 0)",
    );
    await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe("1"), { timeout: INPUT_WAIT_MS });
    expect(await a.ui(VERSION)).toEqual(hidden);
    expect(await a.ui(SLOT)).toEqual(emptySlot);
    // 0, 1, 12 and 99+ of each: nothing beside the badges moves, and each badge keeps its place.
    const OUTPUT = `document.querySelector('[data-status=output]').getBoundingClientRect().left`;
    const BADGES = `[...document.querySelectorAll('[data-status=checks] [data-badge-slot]')].map(s => s.getBoundingClientRect().left)`;
    const outputAt = await a.ui(OUTPUT);
    let badgesAt: unknown;
    for (const [e, w] of [
      [1, 0],
      [12, 1],
      [150, 150],
      [0, 12],
      [0, 0],
    ] as const) {
      await a.ui(
        `(() => { window.__off?.(); window.__off = window.__kineticTest.api.registerCheckSource({ id: 'test.src', get: () => [...Array.from({ length: ${e} }, () => ({ severity: 'error', message: 'e' })), ...Array.from({ length: ${w} }, () => ({ severity: 'warning', message: 'w' }))], subscribe: () => () => {} }); return 0; })()`,
      );
      await vi.waitFor(async () => expect(await a.ui(COUNT)).toBe(String(e + w)), {
        timeout: INPUT_WAIT_MS,
      });
      expect(await a.ui(VERSION)).toEqual(hidden);
      expect(await a.ui(SLOT)).toEqual(emptySlot);
      expect(await a.ui(OUTPUT)).toBe(outputAt);
      badgesAt ??= await a.ui(BADGES);
      expect(await a.ui(BADGES)).toEqual(badgesAt);
    }
    expect(
      await a.ui(
        "[...document.querySelectorAll('[data-status=checks] [data-badge]')].map(b => b.textContent)",
      ),
    ).toEqual([""]);
  });
});

describe("the check count in the status bar", () => {
  const L = "window.__kineticLayout";
  const BUTTON = "document.querySelector('[data-status=checks] button')";
  const HOST = `document.querySelector('[data-panel-body=checks]')?.closest('.k-panel-host')`;
  /** Clicks the check count with the mouse, then: Live Checks is open, docked, its tab shown, and
      the keyboard is in it (a pointer-started move: no focus ring). */
  async function clickOpens(a: AppHarness) {
    await clickOn(a, { js: BUTTON });
    await a.waitFor(`!!${HOST} && ${HOST}.contains(document.activeElement)`, {
      label: "Live Checks is shown with the keyboard in it",
    });
    expect(
      await a.ui(`(() => { const tab = document.querySelector('[data-dock] .k-tab[data-panel="checks"]').closest('.dv-tab');
        return [!!${HOST}.closest('[data-dock]'), tab.classList.contains('dv-active-tab'),
          document.activeElement.matches(':focus-visible')]; })()`),
    ).toEqual([true, true, false]);
  }

  it("opens Live Checks from closed, docked, and puts the keyboard in it", async () => {
    const { a } = await open("ok");
    await a.waitFor(`!!${BUTTON}`, { label: "the check count is a button" });
    await a.ui(`${L}.closePanel('checks'), 0`);
    await a.waitFor(`!${L}.openPanels().includes('checks')`, { label: "Live Checks is closed" });
    await clickOpens(a);
  });

  it("shows Live Checks from behind another tab, and puts the keyboard in it", async () => {
    const { a } = await open("ok");
    await a.waitFor(`!!${BUTTON}`, { label: "the check count is a button" });
    // Compact stacks Live Checks and Inspector in one group: bring Inspector to the front
    expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
    await a.ui(`${L}.showPanel('inspector'), 0`);
    await a.waitFor(
      `!document.querySelector('[data-dock] .k-tab[data-panel="checks"]').closest('.dv-tab').classList.contains('dv-active-tab')`,
      { label: "Live Checks is behind Inspector" },
    );
    await a.settle();
    await clickOpens(a);
  });
});
