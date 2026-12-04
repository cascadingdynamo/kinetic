/**
 * Contract: strings through the extension API (kineticApi 0.4.0). An extension registers its own
 * text, English first, each English entry passing the copy lint, and reads only its own keys
 * (core keys under its owner prefix count as its own: the in-tree extensions keep theirs there).
 */
import { afterEach, describe, expect, expectTypeOf, it } from "vitest";
import { setLocale, type UiText } from "../../src/shared/strings/index.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiText } from "../../src/ui/extension-api/index.js";
import type { StrictText, Text } from "../../src/ui/look/kit/text.js";

const fakeDeps = { copyText: async () => {} };
const HI = { text: "Hello", slot: "toast", note: "Test toast." } as const;

afterEach(() => setLocale("en", null));

describe("api.registerStrings", () => {
  it("throws naming the rule when an English entry fails the copy lint", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(() =>
      api.registerStrings("en", { "ext.hi": { text: "Hello!", slot: "toast", note: "x" } }),
    ).toThrow("banned");
    expect(() => api.t("ext.hi")).toThrow();
  });

  it("lists every finding of every entry, and registers none of the call's entries", () => {
    const api = createKineticApi("ext", fakeDeps);
    let message = "";
    try {
      api.registerStrings("en", {
        "ext.ok": HI,
        "ext.loud": { text: "Saved!", slot: "toast", note: "x" },
        "ext.dots": { text: "Open...", slot: "menu", note: "" },
      });
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    expect(message).toContain("ext.loud");
    expect(message).toContain("banned");
    expect(message).toContain("ext.dots");
    expect(message).toContain("ellipsis");
    expect(message).toContain("note");
    expect(() => api.t("ext.ok")).toThrow();
  });

  it("registers a clean entry, and its unregister takes it away", () => {
    const api = createKineticApi("ext", fakeDeps);
    const off = api.registerStrings("en", { "ext.hi": HI });
    expect(api.t("ext.hi")).toBe("Hello");
    off();
    expect(() => api.t("ext.hi")).toThrow();
  });

  it("throws on a key that doesn't start with the owner, or isn't a strings key", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(() => api.registerStrings("en", { "other.hi": HI })).toThrow('"ext."');
    expect(() => api.registerStrings("en", { "kinetic.hi": HI })).toThrow('"ext."');
    expect(() => api.registerStrings("en", { ext: HI })).toThrow();
    expect(() => api.registerStrings("en", { "ext.a b": HI })).toThrow();
  });

  it("refuses a UK spelling in an extension's English, like Kinetic's own (US spelling)", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(() =>
      api.registerStrings("en", {
        "ext.hue": { text: "Background colour", slot: "label", note: "x" },
      }),
    ).toThrow(/spelling/);
    const off = api.registerStrings("en", {
      "ext.hue": { text: "Background Color", slot: "label", note: "x" },
    });
    off();
  });

  it("never replaces a key Kinetic or the owner already has", () => {
    const settings = createKineticApi("settings", fakeDeps);
    expect(() =>
      settings.registerStrings("en", {
        "settings.section.video": { text: "Pictures", slot: "title", note: "Hijack." },
      }),
    ).toThrow("settings.section.video");
    const api = createKineticApi("ext", fakeDeps);
    const off = api.registerStrings("en", { "ext.hi": HI });
    expect(() => api.registerStrings("en", { "ext.hi": { ...HI, text: "Bye" } })).toThrow();
    expect(api.t("ext.hi")).toBe("Hello");
    off();
  });

  it("throws on an entry that isn't text, a slot and a note, or an unknown slot", () => {
    const api = createKineticApi("ext", fakeDeps);
    const bad = (entry: unknown) => () =>
      api.registerStrings("en", { "ext.hi": entry as typeof HI });
    expect(bad({ text: 1, slot: "toast", note: "x" })).toThrow();
    expect(bad({ text: "Hello", slot: "shout", note: "x" })).toThrow();
    expect(bad(null)).toThrow();
    expect(() => api.registerStrings("en", null as unknown as Record<string, typeof HI>)).toThrow();
  });

  it("takes another language only after English, with English's keys and placeholders", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(() => api.registerStrings("de", { "ext.hi": { ...HI, text: "Hallo" } })).toThrow(
      "English",
    );
    const offEn = api.registerStrings("en", {
      "ext.hi": HI,
      "ext.clips": {
        text: "{count, plural, one {# clip} other {# clips}}",
        slot: "status",
        note: "Test count; {count} is a number of clips.",
      },
    });
    expect(() => api.registerStrings("de", { "ext.bye": { ...HI, text: "Tschüss" } })).toThrow(
      "ext.bye",
    );
    expect(() => api.registerStrings("de", { "ext.clips": { ...HI, text: "{n} Clips" } })).toThrow(
      "placeholders",
    );
    expect(() => api.registerStrings("../de", { "ext.hi": { ...HI, text: "Hallo" } })).toThrow();
    const offDe = api.registerStrings("de", {
      "ext.hi": { ...HI, text: "Hallo!" },
      "ext.clips": { ...HI, text: "{count, plural, one {# Clip} other {# Clips}}" },
    });
    setLocale("de", {});
    expect(api.t("ext.hi")).toBe("Hallo!");
    expect(api.t("ext.clips", { count: 1000 })).toBe("1.000 Clips");
    offDe();
    expect(api.t("ext.hi")).toBe("Hello");
    offEn();
  });
});

describe("api.t", () => {
  it("returns its own text with the placeholders filled", () => {
    const api = createKineticApi("ext", fakeDeps);
    const off = api.registerStrings("en", {
      "ext.clips": {
        text: "{count, plural, one {# clip} other {# clips}}",
        slot: "status",
        note: "Test count; {count} is a number of clips.",
      },
    });
    expect(api.t("ext.clips", { count: 1 })).toBe("1 clip");
    expect(api.t("ext.clips", { count: 3 })).toBe("3 clips");
    off();
  });

  it("throws for a key of Kinetic's or another owner's", () => {
    const api = createKineticApi("ext", fakeDeps);
    expect(() => api.t("kinetic.x")).toThrow('"ext."');
    expect(() => api.t("settings.section.video")).toThrow('"ext."');
    const other = createKineticApi("other", fakeDeps);
    const off = other.registerStrings("en", { "other.hi": HI });
    expect(other.t("other.hi")).toBe("Hello");
    expect(() => api.t("other.hi")).toThrow('"ext."');
    off();
  });

  it("reads a core key under its owner prefix as its own (the in-tree extensions)", () => {
    const api = createKineticApi("check-count", fakeDeps);
    expect(api.t("check-count.status.pass")).toBe("All checks pass");
    expect(api.t("check-count.status.both", { errors: 2, warnings: 1 })).toBe(
      "2 errors, 1 warning",
    );
  });

  it("gives the sandbox badge its words from a key", () => {
    expect(createKineticApi("sandbox-status", fakeDeps).t("sandbox-status.label")).toMatch(
      /^Sandbox off/,
    );
  });
});

describe("ApiText", () => {
  it("is its own mark: api.t text goes into any kit text prop; Kinetic's text is not ApiText", () => {
    const api = createKineticApi("ext", fakeDeps);
    api.registerStrings("en", { "ext.hi": HI });
    const hi: ApiText = api.t("ext.hi");
    // a kit text prop of any slot takes it
    const title: Text<"emptyTitle"> = hi;
    const label: Text<"label"> = hi;
    expect([title, label]).toEqual(["Hello", "Hello"]);
    expectTypeOf<ApiText>().toExtend<StrictText<"toast">>();
    // Kinetic's own text of one slot can't pass as API text (and so as another slot)
    expectTypeOf<UiText<"toast">>().not.toExtend<ApiText>();
  });
});
