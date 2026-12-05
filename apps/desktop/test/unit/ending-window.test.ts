/**
 * The window during the ending (`endingWindow`, main/ending-window.ts): hidden once the page has
 * saved, shown again if the app runs on after all.
 */
import { describe, expect, it } from "vitest";
import { endingWindow } from "../../src/main/ending-window.js";

const fake = (visible = true) => {
  const said: string[] = [];
  const w = {
    visible,
    destroyed: false,
    isVisible: () => w.visible,
    isDestroyed: () => w.destroyed,
    hide: () => {
      w.visible = false;
      said.push("hide");
    },
    show: () => {
      w.visible = true;
      said.push("show");
    },
  };
  const bounds = {
    saveNow: () => said.push("bounds saved"),
    hold: (on: boolean) => said.push(on ? "bounds held" : "bounds released"),
  };
  return { w, bounds, said, ending: endingWindow(w, bounds) };
};

describe("endingWindow", () => {
  it("hides a visible window, its bounds saved and held first", () => {
    const { ending, said } = fake();
    ending.hide();
    expect(said).toEqual(["bounds saved", "bounds held", "hide"]);
  });

  it("leaves a window that isn't visible alone (a test's), and a resume shows nothing", () => {
    const { ending, said } = fake(false);
    ending.hide();
    ending.runOn();
    expect(said).toEqual([]);
  });

  it("a resume shows the window it hid again and releases the bounds hold, once", () => {
    const { ending, said, w } = fake();
    ending.hide();
    ending.runOn();
    ending.runOn();
    expect(said).toEqual(["bounds saved", "bounds held", "hide", "show", "bounds released"]);
    expect(w.visible).toBe(true);
  });

  it("skips a destroyed window, hiding and showing", () => {
    const gone = fake();
    gone.w.destroyed = true;
    gone.ending.hide();
    expect(gone.said).toEqual([]);
    const later = fake();
    later.ending.hide();
    later.w.destroyed = true;
    later.ending.runOn();
    expect(later.said).toEqual(["bounds saved", "bounds held", "hide"]);
  });
});
