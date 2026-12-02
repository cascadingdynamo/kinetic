/**
 * The harness itself: `settle()` is a real barrier (it returns only after the page has handled
 * every input sent before it), its marker never reaches the app, and `waitFor` / `expectChange`
 * fail loudly instead of passing on a state that was already there.
 */
import { afterEach, describe, expect, it } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, INPUT_WAIT_MS, launchApp } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const start = async () => {
  app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
  return app;
};

/** 30 hover moves along a line, sent without waiting; returns the last point. */
function moves(a: AppHarness, n = 30): [number, number] {
  let last: [number, number] = [0, 0];
  for (let i = 1; i <= n; i++) {
    last = [100 + i * 10, 200 + i * 5];
    a.input({ type: "mouseMove", x: last[0], y: last[1] });
  }
  return last;
}

const PALETTE = "!!document.querySelector('[data-palette]')";

describe("app harness", () => {
  it("settle waits for coalesced moves", async () => {
    const a = await start();
    const last = moves(a);
    await a.settle();
    expect(await a.ui("window.__kineticTest.lastPointer")).toEqual({ x: last[0], y: last[1] });
    // Not just "by the time the frames ran": the last move had landed when the marker was handled.
    expect(await a.ui("window.__kineticTest.input.pointerAtMarker")).toEqual({
      x: last[0],
      y: last[1],
    });
  });

  it("settle waits for moves queued while the page is busy", async () => {
    // The page's main thread is blocked while the moves and the marker are sent, so they all
    // queue up (and the moves coalesce) before any is handled. The marker must still come last.
    const a = await start();
    await a.ui(
      "setTimeout(() => { const t = performance.now(); while (performance.now() - t < 300); }, 0); true",
    );
    await a.ui("window.__moves = 0; addEventListener('pointermove', () => window.__moves++); true");
    const last = moves(a);
    await a.settle();
    expect(await a.ui("window.__kineticTest.input.pointerAtMarker")).toEqual({
      x: last[0],
      y: last[1],
    });
    // the moves really were queued together (coalesced), not handled one by one
    expect(await a.ui("window.__moves")).toBeLessThan(30);
  });

  it("the marker never reaches the app", async () => {
    const a = await start();
    a.input({ type: "keyDown", keyCode: "K", modifiers: ["control"] });
    a.input({ type: "keyUp", keyCode: "K", modifiers: ["control"] });
    await a.waitFor(
      `${PALETTE} && document.activeElement === document.querySelector('[data-palette] input')`,
      { label: "palette open with its field focused" },
    );
    for (const ch of "ab") {
      a.input({ type: "keyDown", keyCode: ch });
      a.input({ type: "char", keyCode: ch });
      a.input({ type: "keyUp", keyCode: ch });
    }
    await a.waitFor("document.querySelector('[data-palette] input').value === 'ab'", {
      label: "typed into the palette",
    });
    // Listeners the app could have: on window and document, either phase, and on the field.
    await a.ui(`(() => {
      window.__seen = [];
      const note = (where) => (e) => window.__seen.push(where + ":" + e.type + ":" + e.key);
      for (const t of ["keydown", "keyup", "keypress"]) {
        window.addEventListener(t, note("window-capture"), true);
        window.addEventListener(t, note("window"));
        document.addEventListener(t, note("document-capture"), true);
        document.addEventListener(t, note("document"));
        document.querySelector("[data-palette] input").addEventListener(t, note("field"));
      }
      window.__focused = document.activeElement;
      return true;
    })()`);
    for (let i = 0; i < 5; i++) await a.settle();
    expect(await a.ui("window.__seen")).toEqual([]);
    expect(await a.ui("document.querySelector('[data-palette] input').value")).toBe("ab");
    expect(await a.ui(PALETTE)).toBe(true);
    expect(await a.ui("document.activeElement === window.__focused")).toBe(true);
  });

  it("the marker leaves no trace: no user activation, no focus ring after a click", async () => {
    // A key press would grant the page user activation and make a later programmatic focus show
    // its ring (the focus-visible heuristic); the marker must do neither.
    const a = await start();
    await a.settle();
    expect(await a.ui("navigator.userActivation.hasBeenActive")).toBe(false);
    a.input({ type: "mouseDown", x: 640, y: 400, button: "left", clickCount: 1 });
    a.input({ type: "mouseUp", x: 640, y: 400, button: "left", clickCount: 1 });
    await a.settle();
    const ring = `(() => {
      const b = document.createElement("button");
      document.body.append(b);
      b.focus();
      const ring = b.matches(":focus-visible");
      b.remove();
      return ring;
    })()`;
    expect(await a.ui(ring)).toBe(false);
    for (let i = 0; i < 3; i++) await a.settle();
    expect(await a.ui(ring)).toBe(false);
  });

  it("expectChange resolves on the change the input causes", async () => {
    const a = await start();
    const opened = a.expectChange(PALETTE, { label: "palette opens" });
    a.input({ type: "keyDown", keyCode: "K", modifiers: ["control"] });
    a.input({ type: "keyUp", keyCode: "K", modifiers: ["control"] });
    await opened;
    expect(await a.ui(PALETTE)).toBe(true);
  });

  it("a second expectChange's first check sees the input held before it", async () => {
    // a holds e1 until its first check answers; b is started meanwhile. b's first check must see
    // the page after e1, or b would pass on e1's effect instead of e2's.
    const a = await start();
    const at = (x: number) => `window.__kineticTest.lastPointer?.x === ${x}`;
    // (>= so it stays true once e2 has moved the pointer on)
    const first = a.expectChange("window.__kineticTest.lastPointer?.x >= 101", {
      label: "e1 lands",
    });
    a.input({ type: "mouseMove", x: 101, y: 101 });
    const second = a.expectChange(`window.__kineticTest.lastPointer?.y === 101`, {
      label: "e1's y, already true",
    });
    a.input({ type: "mouseMove", x: 202, y: 202 });
    await expect(first).resolves.toBeUndefined();
    await expect(second).rejects.toThrow(/expectChange\(e1's y, already true\): already true/);
    // and the ordinary chained case still works
    const third = a.expectChange(at(150), { label: "third", timeoutMs: 300 });
    const fourth = a.expectChange(at(303), { label: "fourth" });
    a.input({ type: "mouseMove", x: 303, y: 303 });
    // third never comes true (the pointer skips 150), fourth does
    await expect(fourth).resolves.toBeUndefined();
    await expect(third).rejects.toThrow(/waitFor\(third\): still false/);
  });

  it("expectChange's first check sees input sent before it, even unsettled", async () => {
    const a = await start();
    a.input({ type: "mouseMove", x: 111, y: 111 });
    await expect(
      a.expectChange("window.__kineticTest.lastPointer?.x === 111", { label: "sent before" }),
    ).rejects.toThrow(/already true before the input/);
  });

  it("expectChange throws when already true", async () => {
    const a = await start();
    await expect(a.expectChange("true", { label: "y" })).rejects.toThrow(
      /expectChange\(y\): already true before the input/,
    );
  });

  it("waitFor times out loudly", async () => {
    const a = await start();
    await expect(a.waitFor("false", { timeoutMs: 200, label: "x" })).rejects.toThrow(
      /waitFor\(x\): still false after 200ms/,
    );
  });

  it("reload makes a new page, and settle works on it (its marker count starts again)", async () => {
    const a = await start();
    await a.settle();
    await a.settle();
    const page = await a.ui("window.__kineticTest.input.page");
    await a.reload();
    await a.waitFor(`window.__kineticTest?.input?.page !== ${JSON.stringify(page)}`, {
      label: "a new page",
    });
    expect(await a.ui("window.__kineticTest.input.markers")).toBe(0);
    const last = moves(a, 5);
    await a.settle();
    expect(await a.ui("window.__kineticTest.input.pointerAtMarker")).toEqual({
      x: last[0],
      y: last[1],
    });
    expect(await a.ui("window.__kineticTest.input.markers")).toBe(1);
  });

  it("settle bounds its marker and frame waits by the harness's one wait bound", async () => {
    // A wait after settle() allows INPUT_WAIT_MS for the effect; settle itself must not give up
    // sooner on the same loaded page (each of "marker seen" and "frame drawn" gets the bound).
    const a = await start();
    await a.ui(`(() => {
      const i = window.__kineticTest.input, real = i.whenMarker.bind(i);
      window.__bounds = [];
      i.whenMarker = (n, ms) => { window.__bounds.push(ms); return real(n, ms); };
      return true; })()`);
    await a.settle();
    expect(await a.ui("window.__bounds")).toEqual([INPUT_WAIT_MS]);
  });

  it("a normal launch has no barrier listener, and settle says why", async () => {
    app = await launchApp({ size: [1280, 800], testHooks: false });
    await expect(app.settle()).rejects.toThrow(/test hooks/);
  });
});
