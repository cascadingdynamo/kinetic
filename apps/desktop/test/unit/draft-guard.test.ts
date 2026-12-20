/**
 * A typed field's draft against a newer value (#663): the field remembers the value it showed when
 * the draft began; a commit after someone else changed it writes nothing, keeps the draft and says
 * so (`DraftWatch.stale`); Enter again writes the person's value, Esc drops the draft. One helper
 * (kit/draft-guard.ts) for every typed field kind: number, colour, text; and a guard that a typed
 * field in the Inspector can't skip it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { HEX_IDLE, settleHex, typeHex } from "../../src/ui/look/kit/color-field-logic.js";
import { type DraftWatch, draftGuard } from "../../src/ui/look/kit/draft-guard.js";
import { fieldCommits } from "../../src/ui/look/kit/InlineNumber.js";
import { typedWrite } from "../../src/ui/panels/inspector/inspector-model.js";

const watcher = () => {
  const said: (string | null)[] = [];
  const began = vi.fn();
  const watch: DraftWatch = { began, stale: (s) => said.push(s) };
  return { watch, said, began };
};

describe("draftGuard", () => {
  it("writes when the value is still the one the draft began from", () => {
    const { watch, said, began } = watcher();
    const g = draftGuard<number>(() => watch);
    g.begin(1);
    g.begin(5); // later keystrokes keep the first base
    expect(began).toHaveBeenCalledTimes(1);
    expect(g.mayWrite(1, () => "1")).toBe(true);
    g.end();
    expect(said).toEqual([]);
  });

  it("holds a commit over a newer value, says it, and writes on the next commit", () => {
    const { watch, said } = watcher();
    const g = draftGuard<string>(() => watch);
    g.begin("Intro");
    expect(g.mayWrite("Intro v2", () => "Intro v2")).toBe(false);
    expect(said).toEqual(["Intro v2"]);
    // Enter again: the newer value was shown, so the person's value is written knowingly
    expect(g.mayWrite("Intro v2", () => "Intro v2")).toBe(true);
    g.end();
    expect(said).toEqual(["Intro v2", null]);
  });

  it("holds again when the value changes once more after the mark", () => {
    const { watch, said } = watcher();
    const g = draftGuard<number>(() => watch);
    g.begin(1);
    expect(g.mayWrite(2, () => "2")).toBe(false);
    expect(g.mayWrite(3, () => "3")).toBe(false);
    expect(said).toEqual(["2", "3"]);
  });

  it("Esc (end) clears the mark; a new draft starts from the value shown then", () => {
    const { watch, said } = watcher();
    const g = draftGuard<number>(() => watch);
    g.begin(1);
    g.mayWrite(2, () => "2");
    g.end();
    g.begin(2);
    expect(g.mayWrite(2, () => "2")).toBe(true);
    expect(said).toEqual(["2", null]);
  });

  it("without a watch (a field outside the Inspector) it never holds", () => {
    const g = draftGuard<number>(() => undefined);
    g.begin(1);
    expect(g.mayWrite(2, () => "2")).toBe(true);
  });
});

describe("each typed field kind holds a commit over a newer value", () => {
  it("number (InlineNumber's typed commit)", () => {
    const { watch, said } = watcher();
    const g = draftGuard<number | null>(() => watch);
    const onCommit = vi.fn();
    let value = 10;
    const commits = fieldCommits(
      () => ({ value, mixed: false, onCommit }),
      () => !g.mayWrite(value, () => String(value)),
    );
    g.begin(value);
    value = 30; // an agent sets it while the person types 45
    expect(commits.typed(45)).toBe(false);
    expect(onCommit).not.toHaveBeenCalled();
    expect(said).toEqual(["30"]);
    expect(commits.typed(45)).toBe(true);
    expect(onCommit).toHaveBeenCalledWith(45, "typed");
    // a step or a scrub is not a typed draft: never held
    value = 50;
    commits.step(51);
    expect(onCommit).toHaveBeenLastCalledWith(51, "step");
  });

  it("colour (the hex box's settle)", () => {
    const { watch, said } = watcher();
    const g = draftGuard<string | null>(() => watch);
    g.begin("#ff0000");
    const draft = typeHex("#0000ff");
    // the value became green meanwhile: nothing committed, the draft stays
    const held = settleHex(draft, "#00ff00", false, () => g.mayWrite("#00ff00", () => "#00ff00"));
    expect(held).toEqual({ state: draft, commit: undefined });
    expect(said).toEqual(["#00ff00"]);
    const again = settleHex(draft, "#00ff00", false, () => g.mayWrite("#00ff00", () => "#00ff00"));
    expect(again).toEqual({ state: HEX_IDLE, commit: "#0000ff" });
  });

  it("text (an Inspector text row)", () => {
    const { watch, said } = watcher();
    const g = draftGuard<string | null>(() => watch);
    g.begin("Intro");
    const may = () => g.mayWrite("Intro v2", () => "Intro v2");
    expect(typedWrite("Opening", "Intro v2", false, may)).toBe("held");
    expect(said).toEqual(["Intro v2"]);
    expect(typedWrite("Opening", "Intro v2", false, may)).toBe("write");
    // nothing typed, the value itself, or an empty mixed box: nothing to write, never held
    expect(typedWrite(null, "x", false, () => false)).toBe("none");
    expect(typedWrite("x", "x", false, () => false)).toBe("none");
    expect(typedWrite("", "x", true, () => false)).toBe("none");
  });
});

describe("a typed field in the Inspector can't skip the guard", () => {
  const dir = join(__dirname, "../../src/ui/panels/inspector");
  const files = readdirSync(dir).filter((f) => f.endsWith(".tsx"));
  it.each(files)("%s", (f) => {
    const src = readFileSync(join(dir, f), "utf8");
    // every kit field that keeps a typed draft gets the row's watch
    for (const tag of ["InlineNumber", "ColorField"]) {
      const opened = src.split(`<${tag}`).slice(1);
      for (const rest of opened) expect(rest.slice(0, rest.indexOf("/>")), tag).toContain("watch=");
    }
    // a draft of the row's own (a text row) goes through the guard
    if (/useState<string \| null>\(null\)/.test(src)) expect(src).toMatch(/useDraftGuard[<(]/);
  });
});
