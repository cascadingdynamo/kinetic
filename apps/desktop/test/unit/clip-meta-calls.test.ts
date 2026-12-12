/**
 * The clip meta edits both the Timeline's commands and the Inspector's Clip section write (plan
 * Task 37, `ui/editing/clip-meta.ts`): on/off and a colour label, as `setClipMeta` calls only for
 * the clips that change, and the state the Inspector shows for a selection (common or mixed).
 */
import { describe, expect, it } from "vitest";
import {
  clipMetaOf,
  enabledCalls,
  enabledState,
  labelCalls,
  labelState,
  toggleEnabledCalls,
} from "../../src/ui/editing/clip-meta.js";

const on = (id: string, label?: "teal" | "red") => ({
  id,
  enabled: true,
  ...(label ? { label } : {}),
});
const off = (id: string) => ({ id, enabled: false });
const meta = (clip: string, p: Record<string, unknown>) => ({
  type: "setClipMeta",
  payload: { clip, ...p },
});

describe("clip meta calls", () => {
  it("reads a clip's on/off and label from its document object (a label off the list is none)", () => {
    expect(clipMetaOf({ id: "a" })).toEqual({ id: "a", enabled: true });
    expect(clipMetaOf({ id: "a", enabled: false, label: "teal" })).toEqual({
      id: "a",
      enabled: false,
      label: "teal",
    });
    expect(clipMetaOf({ id: "a", label: "mauve" })).toEqual({ id: "a", enabled: true });
  });

  it("on or off: a call for each clip that changes", () => {
    expect(enabledCalls([on("a"), off("b")], false)).toEqual([meta("a", { enabled: false })]);
    expect(enabledCalls([on("a"), off("b")], true)).toEqual([meta("b", { enabled: true })]);
  });

  it("the toggle turns all off when all are on, else all on (a mix: on, as the mixed switch)", () => {
    expect(toggleEnabledCalls([on("a"), on("b")])).toEqual([
      meta("a", { enabled: false }),
      meta("b", { enabled: false }),
    ]);
    expect(toggleEnabledCalls([on("a"), off("b")])).toEqual([meta("b", { enabled: true })]);
    expect(toggleEnabledCalls([off("a"), off("b")])).toEqual([
      meta("a", { enabled: true }),
      meta("b", { enabled: true }),
    ]);
  });

  it("a label for each clip that differs; null takes it off", () => {
    expect(labelCalls([on("a", "teal"), on("b")], "teal")).toEqual([meta("b", { label: "teal" })]);
    expect(labelCalls([on("a", "teal"), on("b")], null)).toEqual([meta("a", { label: null })]);
  });

  it("the shown state: common, or mixed", () => {
    expect(enabledState([on("a"), on("b")])).toEqual({ on: true, mixed: false });
    expect(enabledState([on("a"), off("b")])).toEqual({ on: true, mixed: true });
    expect(labelState([on("a", "red"), on("b", "red")])).toEqual({ label: "red", mixed: false });
    expect(labelState([on("a", "red"), on("b")])).toEqual({ label: null, mixed: true });
    expect(labelState([on("a")])).toEqual({ label: null, mixed: false });
  });
});
