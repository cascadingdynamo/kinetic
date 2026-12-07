/**
 * Kinetic's own Inspector sections are titled in the language shown when they are drawn, not the
 * one when they were registered (#277 M11): their titles are read through `titleOf`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../../src/shared/strings/index.js";
import { inspectorSections } from "../../src/ui/inspector/sections.js";
import { registerBuiltInInspectorSections } from "../../src/ui/panels/inspector/builtin-sections.js";

let off: (() => void) | undefined;
afterEach(() => {
  off?.();
  setLocale("en", null);
});

describe("the built-in sections' titles", () => {
  it("follow a language set after they were registered", () => {
    off = registerBuiltInInspectorSections({} as never);
    setLocale("de", {
      "inspector.section.clip": "Clip-DE",
      "inspector.section.transform": "Transform-DE",
      "inspector.section.audio": "Audio-DE",
      "inspector.section.modifiers": "Modifiers-DE",
    });
    const none = { clips: [], keyframes: [] };
    const titles = inspectorSections()
      .filter((s) => s.id !== "inspector.content")
      .map((s) => s.host?.titleOf?.(none));
    expect(titles).toEqual(["Clip-DE", "Transform-DE", "Audio-DE", "Modifiers-DE"]);
  });
});
