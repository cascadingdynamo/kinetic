/** The one decision of how an agent's request runs (#401): directly or as a draft. */
import { describe, expect, it } from "vitest";
import { WORK_MODE_ID, workModeOf } from "../../src/main/agent-work-mode.js";
import { CORE_SETTINGS } from "../../src/shared/settings/core.js";
import { resolveValue } from "../../src/shared/settings/define.js";

const stored = (mode?: unknown) => ({ values: mode === undefined ? {} : { [WORK_MODE_ID]: mode } });
const code = (r: ReturnType<typeof workModeOf>) => ("code" in r ? r.code : r.mode);

describe("the work mode setting", () => {
  const def = CORE_SETTINGS.find((d) => d.id === WORK_MODE_ID);
  it("starts with Edit Directly, kept for the user, out of agents' reach", () => {
    expect(def).toMatchObject({
      section: "agents",
      scope: "user",
      default: "direct",
      agent: "blocked",
    });
  });
  it("takes only its two choices", () => {
    if (!def) throw new Error("no setting");
    expect(resolveValue(def, "draft", true)).toEqual({ value: "draft", bad: false });
    expect(resolveValue(def, "live", true)).toEqual({ value: "direct", bad: true });
    expect(resolveValue(def, undefined, false)).toEqual({ value: "direct", bad: false });
  });
});

describe("a request's mode", () => {
  it("follows the saved default when the agent names none", () => {
    expect(code(workModeOf({ stored: stored() }))).toBe("direct");
    expect(code(workModeOf({ stored: stored("draft") }))).toBe("draft");
  });
  it("is a draft whenever the agent asks for one", () => {
    expect(code(workModeOf({ asked: "draft", stored: stored() }))).toBe("draft");
    expect(code(workModeOf({ asked: "draft", stored: stored("draft") }))).toBe("draft");
  });
  it("never turns the creator's draft choice into a direct edit", () => {
    expect(code(workModeOf({ asked: "direct", stored: stored("draft") }))).toBe(
      "workMode.creatorOnly",
    );
    expect(code(workModeOf({ asked: "direct", stored: stored() }))).toBe("direct");
  });
  it("keeps the mode a request started in, whatever the default is now", () => {
    expect(code(workModeOf({ stored: stored("draft"), bound: "direct" }))).toBe("direct");
    expect(code(workModeOf({ stored: stored(), bound: "draft" }))).toBe("draft");
    expect(code(workModeOf({ asked: "direct", stored: stored(), bound: "draft" }))).toBe(
      "workMode.bound",
    );
    expect(code(workModeOf({ asked: "draft", stored: stored(), bound: "direct" }))).toBe(
      "workMode.bound",
    );
  });
  it("refuses when the creator's choice can't be told, and never edits directly then", () => {
    expect(code(workModeOf({ stored: stored("live") }))).toBe("workMode.unreadable");
    expect(code(workModeOf({ stored: { problem: "settings.json is damaged" as never } }))).toBe(
      "workMode.unreadable",
    );
    // the agent's own draft needs no default
    expect(code(workModeOf({ asked: "draft", stored: stored("live") }))).toBe("draft");
  });
  it("says what to do in every refusal", () => {
    for (const r of [
      workModeOf({ asked: "direct", stored: stored("draft") }),
      workModeOf({ asked: "direct", stored: stored(), bound: "draft" }),
      workModeOf({ stored: stored("live") }),
    ])
      expect(r).toMatchObject({ message: expect.any(String), fix: expect.any(String) });
  });
});
