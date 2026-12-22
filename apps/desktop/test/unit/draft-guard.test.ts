/**
 * A typed field's draft against a write made meanwhile (#663): a commit after someone else wrote
 * the value since the draft began writes nothing, keeps the draft and says so (`DraftWatch.stale`);
 * Enter again writes the person's value, Esc drops the draft. A shown value that moved with nobody
 * writing it (the playhead) is no reason to hold. A draft goes when the field edits other
 * clips than it was typed for. One helper (kit/draft-guard.ts) for every typed field kind: number, colour, text; and a
 * guard that a typed field in the Inspector can't skip it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { HEX_IDLE, settleHex, typeHex } from "../../src/ui/look/kit/color-field-logic.js";
import { type DraftWatch, draftGuard } from "../../src/ui/look/kit/draft-guard.js";
import { fieldCommits } from "../../src/ui/look/kit/InlineNumber.js";
import { typedWrite } from "../../src/ui/panels/inspector/inspector-model.js";

/** A watch whose value is written by someone else when `write()` is called (the history). */
const watcher = (target = "cap1 rotation") => {
  const said: (string | null)[] = [];
  const began = vi.fn();
  let wrote = false;
  const watch: DraftWatch = {
    target,
    began: () => {
      began();
      wrote = false; // the row notes the history's clock: writes before it no longer count
    },
    written: () => wrote,
    stale: (s) => said.push(s),
  };
  return { watch, said, began, write: () => (wrote = true) };
};

describe("draftGuard", () => {
  it("writes when nobody wrote the value since the draft began", () => {
    const { watch, said, began } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    g.begin(); // later keystrokes keep the first start
    expect(began).toHaveBeenCalledTimes(1);
    expect(g.mayWrite(() => "1")).toBe(true);
    g.end();
    expect(said).toEqual([]);
  });

  it("holds a commit over a write made meanwhile, says it, and writes on the next commit", () => {
    const { watch, said, write } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    write();
    expect(g.mayWrite(() => "Intro v2")).toBe(false);
    expect(said).toEqual(["Intro v2"]);
    // Enter again: the newer value was shown, so the person's value is written knowingly
    expect(g.mayWrite(() => "Intro v2")).toBe(true);
    g.end();
    expect(said).toEqual(["Intro v2", null]);
  });

  it("holds again when someone writes once more after the mark", () => {
    const { watch, said, write } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    write();
    expect(g.mayWrite(() => "2")).toBe(false);
    write();
    expect(g.mayWrite(() => "3")).toBe(false);
    expect(said).toEqual(["2", "3"]);
  });

  it("once held and marked, only an explicit commit writes: a blur or click away keeps it held", () => {
    const { watch, said, write } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    write();
    expect(g.mayWrite(() => "30", true)).toBe(false); // the first commit, a blur: held, marked
    expect(g.mayWrite(() => "30", true)).toBe(false); // a click away again: still held, no write
    expect(said).toEqual(["30"]); // said once: nothing new to say
    expect(g.mayWrite(() => "30")).toBe(true); // Enter: written knowingly
  });

  it("before any mark, a blur commits as Enter does", () => {
    const { watch } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    expect(g.mayWrite(() => "1", true)).toBe(true);
  });

  it("a shown value that moved with nobody writing it (an animated value in playback) writes", () => {
    const { watch, said } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    // the playhead moved: the field shows another value, but no write was made to it
    expect(g.mayWrite(() => "12.5")).toBe(true);
    expect(said).toEqual([]);
  });

  it("Esc (end) clears the mark; a new draft starts from then", () => {
    const { watch, said, write, began } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    write();
    g.mayWrite(() => "2");
    g.end();
    g.begin();
    expect(began).toHaveBeenCalledTimes(3); // the draft, the hold, the new draft
    expect(g.mayWrite(() => "2")).toBe(true);
    expect(said).toEqual(["2", null]);
  });

  it("without a watch (a field outside the Inspector) it never holds", () => {
    const g = draftGuard(() => undefined);
    g.begin();
    expect(g.mayWrite(() => "2")).toBe(true);
  });

  it("a held draft is dropped, with its mark, when the field edits other clips unfocused", () => {
    let w = watcher("cap1 rotation");
    const g = draftGuard(() => w.watch);
    g.begin();
    w.write();
    expect(g.mayWrite(() => "30")).toBe(false); // held, and the field loses the focus
    const said = w.said;
    w = watcher("cap2 rotation"); // the person selects another clip
    expect(g.retarget("cap2 rotation", false)).toBe(true);
    expect([...said, ...w.said]).toEqual(["30", null]);
    // a new draft on the other clip starts fresh
    g.begin();
    expect(g.mayWrite(() => "5")).toBe(true);
  });

  it("the same target, no draft, or typing that may go on (`keeps`): nothing is dropped", () => {
    const watch: DraftWatch = { ...watcher("a").watch, keeps: (was) => was === "b" };
    const g = draftGuard(() => watch);
    expect(g.retarget("a", false)).toBe(false);
    expect(g.retarget("b", false)).toBe(false); // no draft
    g.begin();
    expect(g.retarget("c", true)).toBe(false); // typing, for clips the draft was for
    expect(g.retarget("d", true)).toBe(true); // typing, but the draft was never for these
  });
});

describe("each typed field kind holds a commit over a write made meanwhile", () => {
  it("number (InlineNumber's typed commit)", () => {
    const { watch, said, write } = watcher();
    const g = draftGuard(() => watch);
    const onCommit = vi.fn();
    let value = 10;
    const commits = fieldCommits(
      () => ({ value, mixed: false, onCommit }),
      () => !g.mayWrite(() => String(value)),
    );
    g.begin();
    value = 30; // an agent sets it while the person types 45
    write();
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
    const { watch, said, write } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    write();
    const draft = typeHex("#0000ff");
    // the value became green meanwhile: nothing committed, the draft stays
    const held = settleHex(draft, "#00ff00", false, () => g.mayWrite(() => "#00ff00"));
    expect(held).toEqual({ state: draft, commit: undefined });
    expect(said).toEqual(["#00ff00"]);
    const again = settleHex(draft, "#00ff00", false, () => g.mayWrite(() => "#00ff00"));
    expect(again).toEqual({ state: HEX_IDLE, commit: "#0000ff" });
  });

  it("text (an Inspector text row)", () => {
    const { watch, said, write } = watcher();
    const g = draftGuard(() => watch);
    g.begin();
    write();
    const may = () => g.mayWrite(() => "Intro v2");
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
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) =>
    f.endsWith(".tsx"),
  );
  it("finds the Inspector's files", () => expect(files).toContain("fields.tsx"));
  it.each(files)("%s", (f) => {
    const src = readFileSync(join(dir, f), "utf8");
    // every kit field that keeps a typed draft gets the row's watch
    for (const tag of ["InlineNumber", "ColorField"]) {
      const opened = src.split(`<${tag}`).slice(1);
      for (const rest of opened) expect(rest.slice(0, rest.indexOf("/>")), tag).toContain("watch=");
    }
    // a draft of the row's own (a text row), of any type, goes through the guard
    if (/\[\s*\w*draft\w*\s*,/i.test(src)) expect(src).toMatch(/useDraftGuard[<(]/);
  });
});
