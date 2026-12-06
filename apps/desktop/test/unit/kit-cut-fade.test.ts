/**
 * Cut text fades its end only when it is cut (owner report 2026-12-06: the palette's action line
 * faded its last 20 px even when its words fit). One measure (`cutMeasure`, behind `useIsCut`)
 * and one rule: an element says whether it is cut with `cutFade(cut)` (`data-cut-fade`), and
 * kit.css fades `[data-cut-fade="cut"]`, the one place the `--k-fade-end` mask is used.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cutFade, cutMeasure } from "../../src/ui/look/kit/use-is-cut.js";

/** A one-line text box: its content width (`scrollWidth`) and its own (`clientWidth`). */
const box = (content: number, own: number) => ({ scrollWidth: content, clientWidth: own });

/** A ResizeObserver stand-in the test fires by hand. */
function fakeObservers() {
  const made: { fire: () => void; observed: unknown[]; disconnected: boolean }[] = [];
  const make = (cb: () => void) => {
    const o = { fire: cb, observed: [] as unknown[], disconnected: false };
    made.push(o);
    return {
      observe: (el: unknown) => o.observed.push(el),
      disconnect: () => {
        o.disconnected = true;
      },
    };
  };
  return { made, make };
}

describe("cutMeasure (the one cut measure, behind useIsCut)", () => {
  it("text that fits isn't cut; text wider than its box is", () => {
    const seen: boolean[] = [];
    const { make } = fakeObservers();
    const m = cutMeasure((cut) => seen.push(cut), make);
    m.watch(box(80, 120));
    expect(m.cut).toBe(false);
    m.watch(box(200, 120));
    expect(m.cut).toBe(true);
    expect(seen).toEqual([true]);
  });

  it("text that changes from cut to fitting stops being cut (measured again after the render)", () => {
    const seen: boolean[] = [];
    const { make } = fakeObservers();
    const m = cutMeasure((cut) => seen.push(cut), make);
    const el = box(200, 120);
    m.watch(el);
    expect(m.cut).toBe(true);
    el.scrollWidth = 90; // the new words
    m.measure();
    expect(m.cut).toBe(false);
    expect(seen).toEqual([true, false]);
  });

  it("a box that grows to fit its text stops being cut (its resize is observed)", () => {
    const { made, make } = fakeObservers();
    const m = cutMeasure(() => {}, make);
    const el = box(200, 120);
    m.watch(el);
    expect(made[0]?.observed).toEqual([el]);
    el.clientWidth = 240;
    made[0]?.fire();
    expect(m.cut).toBe(false);
  });

  it("a new element is observed in place of the old; stop lets go of it", () => {
    const { made, make } = fakeObservers();
    const m = cutMeasure(() => {}, make);
    m.watch(box(10, 20));
    m.watch(box(10, 20));
    expect(made[0]?.disconnected).toBe(true);
    m.stop();
    expect(made[1]?.disconnected).toBe(true);
    m.watch(null);
    expect(m.cut).toBe(false);
  });
});

describe("cutFade (the one way cut text fades)", () => {
  it("says cut or whole: the fade applies only to cut", () => {
    expect(cutFade(true)).toEqual({ "data-cut-fade": "cut" });
    expect(cutFade(false)).toEqual({ "data-cut-fade": "whole" });
  });

  const src = fileURLToPath(new URL("../../src/ui/", import.meta.url));
  /** `f` from src/ui, with "/" on every platform. */
  const rel = (f: string) => relative(src, f).split(sep).join("/");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : [p];
    });

  it("the --k-fade-end mask is used by one rule only, the shared cut one in kit.css", () => {
    const users: string[] = [];
    for (const f of files(src).filter((p) => p.endsWith(".css"))) {
      const css = readFileSync(f, "utf8");
      // each rule that uses the mask, with its selector
      for (const m of css.matchAll(/([^{}]+)\{[^{}]*var\(--k-fade-end\)[^{}]*\}/g))
        users.push(`${rel(f)}: ${(m[1] ?? "").trim().split("\n").at(-1)}`);
    }
    expect(users).toEqual(['look/kit.css: [data-cut-fade="cut"]']);
  });

  it("no rule fades text unconditionally: every mask-image is the shared cut rule's", () => {
    const masks: string[] = [];
    for (const f of files(src).filter((p) => p.endsWith(".css"))) {
      const css = readFileSync(f, "utf8");
      for (const m of css.matchAll(/([^{}]+)\{[^{}]*mask-image[^{}]*\}/g))
        masks.push(`${rel(f)}: ${(m[1] ?? "").trim().split("\n").at(-1)}`);
    }
    expect(masks).toEqual(['look/kit.css: [data-cut-fade="cut"]']);
  });

  it("the palette's action line and a menu row's name say whether they are cut", () => {
    const read = (f: string) => readFileSync(join(src, f), "utf8");
    expect(read("palette/Palette.tsx")).toMatch(/cutFade\(/);
    expect(read("look/kit/MenuRow.tsx")).toMatch(/cutFade\(/);
    expect(read("look/kit/MenuRow.tsx")).not.toMatch(/k-menu-row-name--cut/);
  });
});
