/**
 * The windows during the ending (`endingWindow`, main/ending-window.ts): hidden once their places
 * are saved, shown again if the app runs on after all. Every app window: the main one and the
 * extra ones (window-host.ts).
 */
import { describe, expect, it } from "vitest";
import { type EndingEntry, endingWindow } from "../../src/main/ending-window.js";

const fakeWin = (name: string, said: string[], visible = true) => {
  const w = {
    visible,
    destroyed: false,
    isVisible: () => w.visible,
    isDestroyed: () => w.destroyed,
    hide: () => {
      w.visible = false;
      said.push(`${name} hidden`);
    },
    show: () => {
      w.visible = true;
      said.push(`${name} shown`);
    },
  };
  const bounds = {
    saveNow: () => said.push(`${name} saved`),
    hold: (on: boolean) => said.push(on ? `${name} held` : `${name} released`),
  };
  return { w, entry: { win: w, bounds } as EndingEntry };
};

const fake = (visible = true) => {
  const said: string[] = [];
  const { w, entry } = fakeWin("main", said, visible);
  return { w, said, ending: endingWindow(() => [entry]) };
};

describe("endingWindow", () => {
  it("hides a visible window, its bounds saved and held first", () => {
    const { ending, said } = fake();
    ending.hide();
    expect(said).toEqual(["main saved", "main held", "main hidden"]);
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
    expect(said).toEqual(["main saved", "main held", "main hidden", "main shown", "main released"]);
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
    expect(later.said).toEqual(["main saved", "main held", "main hidden"]);
  });

  it("saves and holds every visible window's place (main and children) before hiding any", () => {
    const said: string[] = [];
    const main = fakeWin("main", said);
    const settings = fakeWin("settings", said);
    const unseen = fakeWin("unseen", said, false);
    const ending = endingWindow(() => [main.entry, settings.entry, unseen.entry]);
    ending.hide();
    expect(said).toEqual([
      "main saved",
      "main held",
      "settings saved",
      "settings held",
      "main hidden",
      "settings hidden",
    ]);
    said.length = 0;
    ending.runOn();
    expect(said).toEqual(["main shown", "main released", "settings shown", "settings released"]);
  });

  it("a child destroyed while hidden is skipped when the app runs on", () => {
    const said: string[] = [];
    const main = fakeWin("main", said);
    const child = fakeWin("child", said);
    const ending = endingWindow(() => [main.entry, child.entry]);
    ending.hide();
    child.w.destroyed = true;
    said.length = 0;
    ending.runOn();
    expect(said).toEqual(["main shown", "main released"]);
  });
});
