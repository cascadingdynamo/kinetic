/** The Preview's Show Time Ruler setting (#178): off by default, a boolean, listed in the generated doc. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE_SETTINGS, SCRUB_BAR_ID } from "../../src/shared/settings/core.js";
import { resolveValue } from "../../src/shared/settings/define.js";
import { en } from "../../src/shared/strings/index.js";

const def = CORE_SETTINGS.find((s) => s.id === SCRUB_BAR_ID) ?? expect.fail("no scrub setting");

describe("the Show Time Ruler setting", () => {
  it("is a live, user-scope switch in the Preview section, off by default", () => {
    expect(SCRUB_BAR_ID).toBe("kinetic.preview.scrubBar.show");
    expect(def.kind).toEqual({ type: "boolean" });
    expect(def.default).toBe(false);
    expect([def.section, def.scope, def.applies]).toEqual(["preview", "user", "live"]);
  });

  it("rejects a value that is not on or off: the default is used and it is bad", () => {
    expect(resolveValue(def, true, true)).toEqual({ value: true, bad: false });
    for (const bad of ["yes", 1, null, {}])
      expect(resolveValue(def, bad, true), String(bad)).toEqual({ value: false, bad: true });
    expect(resolveValue(def, undefined, false)).toEqual({ value: false, bad: false });
  });

  it("has a plain title, no description, and translator notes", () => {
    expect(en[def.title as keyof typeof en].text).toBe("Show Time Ruler");
    // no description: the label says it (copy round, release 3)
    expect(def.description).toBeUndefined();
    expect(en[def.title as keyof typeof en].note).toBeTruthy();
  });

  it("is listed in the generated settings doc", () => {
    const doc = readFileSync(
      new URL("../../../../docs/generated/settings.md", import.meta.url),
      "utf8",
    );
    expect(doc).toMatch(
      /Show Time Ruler \| `kinetic\.preview\.scrubBar\.show` \| user \| on or off \| off \|/,
    );
  });
});
