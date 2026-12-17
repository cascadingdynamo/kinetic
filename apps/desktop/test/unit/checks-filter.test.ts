/**
 * Live Checks' filters (#15): view state, never project data. By severity, by kind (project
 * data, code, design), "Selected Clips Only", and whether muted checks show. Until the user
 * chooses, suggestions are left out (#467). The registry's counts never follow the filters.
 */
import { describe, expect, it } from "vitest";
import {
  ALL_CHECKS,
  type ChecksFilter,
  DEFAULT_CHECKS,
  narrows,
  shownChecks,
  toggled,
} from "../../src/ui/checks/filter.js";
import type { CheckEntry } from "../../src/ui/checks/registry.js";
import { useStore } from "../../src/ui/store.js";

const e = (
  message: string,
  over: Partial<CheckEntry> & Pick<CheckEntry, "severity">,
): CheckEntry => ({ message, sourceId: "s", ...over });

const LIST: CheckEntry[] = [
  e("schema", { severity: "error" }),
  e("prop on c1", { severity: "warning", clip: "c1", code: "unknown-prop" }),
  e("hint", { severity: "suggestion", kind: "code" }),
  e("contrast on c2", { severity: "warning", clip: "c2", kind: "design", code: "x.contrast" }),
  e("muted on c1", { severity: "warning", clip: "c1", code: "x.safe", muted: "flies in" }),
  e("draw on c2", { severity: "error", clip: "c2", kind: "code" }),
];
const show = (f: Partial<ChecksFilter>, selected: string[] = [], held = (_: CheckEntry) => false) =>
  shownChecks(LIST, { ...ALL_CHECKS, ...f }, selected, held).map((x) => x.message);

describe("Live Checks' filters", () => {
  it("lists errors and warnings by default: suggestions and muted ones are a choice", () => {
    expect(useStore.getState().checksFilter).toBe(DEFAULT_CHECKS);
    expect(show(DEFAULT_CHECKS)).toEqual(["schema", "prop on c1", "contrast on c2", "draw on c2"]);
    expect(show({})).toEqual(["schema", "prop on c1", "hint", "contrast on c2", "draw on c2"]);
    // the funnel is tinted only while something that may be wrong is hidden
    expect(narrows(DEFAULT_CHECKS)).toBe(false);
    expect(narrows(ALL_CHECKS)).toBe(false);
  });

  it("by severity", () => {
    expect(show({ severities: ["warning"] })).toEqual(["prop on c1", "contrast on c2"]);
    expect(show({ severities: ["suggestion"] })).toEqual(["hint"]);
    expect(narrows({ ...ALL_CHECKS, severities: ["error", "suggestion"] })).toBe(true);
  });

  it("Muted Checks lists a muted suggestion while suggestions are off", () => {
    const list = [e("hint", { severity: "suggestion", kind: "code", muted: "the brand red" })];
    const run = (muted: boolean) =>
      shownChecks(list, { ...DEFAULT_CHECKS, muted }, [], () => false).length;
    expect([run(false), run(true)]).toEqual([0, 1]);
  });

  it("by kind (a check that names none is about the project)", () => {
    expect(show({ kinds: ["code"] })).toEqual(["hint", "draw on c2"]);
    expect(show({ kinds: ["project"] })).toEqual(["schema", "prop on c1"]);
    expect(show({ kinds: ["design"] })).toEqual(["contrast on c2"]);
  });

  it("selected clips only: checks of a selected clip; none with no clip selected", () => {
    expect(show({ selectedOnly: true }, ["c2"])).toEqual(["contrast on c2", "draw on c2"]);
    expect(show({ selectedOnly: true }, ["c1", "c2"])).toEqual([
      "prop on c1",
      "contrast on c2",
      "draw on c2",
    ]);
    expect(show({ selectedOnly: true }, [])).toEqual([]);
    expect(narrows({ ...ALL_CHECKS, selectedOnly: true })).toBe(true);
  });

  it("an idle muted entry has no severity to filter by: only Muted Checks, Selected Clips Only and a known kind decide", () => {
    const idleClip = e("idle c1", { severity: "suggestion", clip: "c1", muted: "r", idle: true });
    const idleFile = e("idle file", {
      severity: "suggestion",
      kind: "code",
      muted: "r",
      idle: true,
    });
    const run = (f: Partial<ChecksFilter>, selected: string[] = []) =>
      shownChecks([idleClip, idleFile], { ...ALL_CHECKS, ...f }, selected, () => false).map(
        (x) => x.message,
      );
    expect(run({})).toEqual([]);
    expect(run({ muted: true })).toEqual(["idle c1", "idle file"]);
    expect(run({ muted: true, severities: ["error"] })).toEqual(["idle c1", "idle file"]);
    expect(run({ muted: true, severities: [] })).toEqual(["idle c1", "idle file"]);
    // a clip's entry has no kind to know; a file's is code
    expect(run({ muted: true, kinds: ["design"] })).toEqual(["idle c1"]);
    expect(run({ muted: true, kinds: ["code"] })).toEqual(["idle c1", "idle file"]);
    expect(run({ muted: true, selectedOnly: true }, ["c1"])).toEqual(["idle c1"]);
  });

  it("muted checks show when asked, and still follow the other filters", () => {
    expect(show({ muted: true })).toContain("muted on c1");
    expect(show({ muted: true, severities: ["error"] })).not.toContain("muted on c1");
    // showing more is not narrowing
    expect(narrows({ ...ALL_CHECKS, muted: true })).toBe(false);
  });

  it("leaves out what the grace holds back", () => {
    expect(show({}, [], (x) => x.clip === "c2")).toEqual(["schema", "prop on c1", "hint"]);
  });

  it("toggled adds or takes out one value, keeping the order of all values", () => {
    expect(toggled(["error", "warning", "suggestion"], "warning", ALL_CHECKS.severities)).toEqual([
      "error",
      "suggestion",
    ]);
    expect(toggled(["suggestion"], "error", ALL_CHECKS.severities)).toEqual([
      "error",
      "suggestion",
    ]);
  });
});
