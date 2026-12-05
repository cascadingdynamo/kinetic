import { afterEach, describe, expect, it, vi } from "vitest";
import { en, type StringKey } from "../../src/shared/strings/index.js";
import {
  evenSize,
  getTemplate,
  listTemplates,
  registerBuiltInTemplates,
  registerTemplate,
  SEARCH_AFTER,
  SIZE_MAX,
  SIZE_MIN,
  SIZE_PRESETS,
  subscribeTemplates,
  type TemplateDef,
  templateText,
} from "../../src/shared/templates/index.js";

registerBuiltInTemplates();

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

const card = (id: string, over: Partial<TemplateDef> = {}): TemplateDef => ({
  id,
  title: "newProject.template.blank",
  defaultName: "newProject.name.untitled",
  defaultSize: { width: 1280, height: 720 },
  source: { kind: "generated" },
  ...over,
});

const add = (def: TemplateDef) => {
  const dispose = registerTemplate(def);
  cleanups.push(dispose);
  return dispose;
};

describe("built-in templates", () => {
  it("are blank then example, ids unique", () => {
    const ids = listTemplates().map((t) => t.id);
    expect(ids).toEqual(["blank", "example"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("have the agreed sizes, names and sources", () => {
    expect(getTemplate("blank")).toMatchObject({
      title: "newProject.template.blank",
      defaultName: "newProject.name.untitled",
      defaultSize: { width: 1920, height: 1080 },
      source: { kind: "generated" },
    });
    expect(getTemplate("example")).toMatchObject({
      title: "newProject.template.example",
      defaultName: "newProject.name.example",
      defaultSize: { width: 1080, height: 1920 },
      source: { kind: "resource", path: "templates/example" },
    });
  });

  it("have default sizes within bounds and even", () => {
    for (const t of listTemplates()) {
      for (const n of [t.defaultSize.width, t.defaultSize.height]) {
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(SIZE_MIN);
        expect(n).toBeLessThanOrEqual(SIZE_MAX);
        expect(n % 2).toBe(0);
      }
    }
  });

  it("have every title and default-name key in the English strings", () => {
    for (const t of listTemplates()) {
      expect(typeof t.title).toBe("string");
      expect(typeof t.defaultName).toBe("string");
      expect(en).toHaveProperty([t.title as string]);
      expect(en).toHaveProperty([t.defaultName as string]);
    }
  });

  it("registering them again changes nothing", () => {
    const before = listTemplates();
    const cb = vi.fn();
    cleanups.push(subscribeTemplates(cb));
    registerBuiltInTemplates();
    expect(listTemplates()).toBe(before);
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("registerTemplate", () => {
  it("accepts an <owner>.<name> id and its dispose removes it", () => {
    const dispose = add(card("acme.cards"));
    expect(getTemplate("acme.cards")?.id).toBe("acme.cards");
    expect(listTemplates().map((t) => t.id)).toEqual(["blank", "example", "acme.cards"]);
    dispose();
    expect(getTemplate("acme.cards")).toBeUndefined();
    expect(listTemplates().map((t) => t.id)).toEqual(["blank", "example"]);
  });

  it("throws on an id already registered", () => {
    add(card("acme.cards"));
    expect(() => registerTemplate(card("acme.cards"))).toThrow(/already/);
    expect(() => registerTemplate(card("blank"))).toThrow();
  });

  it("refuses bare ids and ids not of the form <owner>.<name>, even with a built-in's shape", () => {
    const blank = getTemplate("blank");
    const example = getTemplate("example");
    if (!blank || !example) throw new Error("built-ins missing");
    for (const id of ["foo", ".x", "x.", "Acme.cards", "acme..cards", "", "acme.cards/x"]) {
      expect(() => registerTemplate({ ...blank, id })).toThrow();
      expect(() => registerTemplate({ ...example, id })).toThrow();
    }
    expect(listTemplates().map((t) => t.id)).toEqual(["blank", "example"]);
  });

  it("refuses a size outside 16–7680, odd, or not whole", () => {
    for (const [width, height] of [
      [14, 720],
      [7682, 720],
      [1281, 720],
      [1280, 721],
      [1280.5, 720],
      [Number.NaN, 720],
    ] as const) {
      expect(() =>
        registerTemplate(card("acme.bad", { defaultSize: { width, height } })),
      ).toThrow();
    }
    expect(getTemplate("acme.bad")).toBeUndefined();
  });

  it("refuses a resource path that is not relative and /-separated inside the resource root", () => {
    for (const path of ["", "/abs", "C:/x", "a\\b", "../up", "a/../../b", "a//b", "a/"]) {
      expect(() =>
        registerTemplate(card("acme.res", { source: { kind: "resource", path } })),
      ).toThrow();
    }
    add(card("acme.res", { source: { kind: "resource", path: "templates/cards" } }));
    expect(getTemplate("acme.res")?.source).toEqual({ kind: "resource", path: "templates/cards" });
  });

  it("tells subscribers on add and remove, and stops after unsubscribe", () => {
    const cb = vi.fn();
    const off = subscribeTemplates(cb);
    const dispose = registerTemplate(card("acme.cards"));
    expect(cb).toHaveBeenCalledTimes(1);
    dispose();
    expect(cb).toHaveBeenCalledTimes(2);
    dispose(); // a second dispose is a no-op
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    add(card("acme.more"));
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("an old dispose never removes a newer registration of the same id", () => {
    const old = registerTemplate(card("acme.cards"));
    old();
    add(card("acme.cards", { defaultSize: { width: 1080, height: 1080 } }));
    old();
    expect(getTemplate("acme.cards")?.defaultSize).toEqual({ width: 1080, height: 1080 });
  });

  it("keeps a registered entry unchanged when the caller mutates its object", () => {
    const def = card("acme.cards");
    add(def);
    def.defaultSize.width = 3;
    expect(getTemplate("acme.cards")?.defaultSize.width).toBe(1280);
  });

  it("one throwing subscriber doesn't stop the others or the registration; it is reported", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    cleanups.push(() => vi.unstubAllGlobals());
    const boom = new Error("boom");
    const good = vi.fn();
    cleanups.push(
      subscribeTemplates(() => {
        throw boom;
      }),
    );
    cleanups.push(subscribeTemplates(good));
    add(card("acme.cards"));
    expect(good).toHaveBeenCalledTimes(1);
    expect(getTemplate("acme.cards")).toBeDefined();
    expect(reportError).toHaveBeenCalledWith(boom);
  });
});

describe("typed text (user-saved and imported templates)", () => {
  it("takes typed words for the title and the default name", () => {
    add(card("acme.cards", { title: { text: "My Intro" }, defaultName: { text: "Intro" } }));
    const def = getTemplate("acme.cards");
    expect(def?.title).toEqual({ text: "My Intro" });
    expect(templateText(def?.title ?? { text: "" })).toBe("My Intro");
    expect(templateText(def?.defaultName ?? { text: "" })).toBe("Intro");
  });

  it("templateText gives a key's English words", () => {
    expect(templateText("newProject.template.blank")).toBe(en["newProject.template.blank"].text);
  });

  it("keeps typed text unchanged when the caller mutates its object", () => {
    const title = { text: "Mine" };
    add(card("acme.cards", { title }));
    title.text = "changed";
    expect(getTemplate("acme.cards")?.title).toEqual({ text: "Mine" });
  });

  it("refuses a key that isn't in the English strings", () => {
    const bad = "newProject.template.nope" as StringKey;
    expect(() => registerTemplate(card("acme.cards", { title: bad }))).toThrow(/title/);
    expect(() => registerTemplate(card("acme.cards", { defaultName: bad }))).toThrow(/defaultName/);
    expect(getTemplate("acme.cards")).toBeUndefined();
  });

  it("refuses typed text that is empty or not a string", () => {
    expect(() => registerTemplate(card("acme.cards", { title: { text: " " } }))).toThrow(/title/);
    const notText = { text: 3 } as unknown as { text: string };
    expect(() => registerTemplate(card("acme.cards", { defaultName: notText }))).toThrow(
      /defaultName/,
    );
  });
});

describe("listTemplates", () => {
  it("lists the built-ins first even when another template was registered before them", async () => {
    vi.resetModules();
    const fresh = await import("../../src/shared/templates/index.js");
    const dispose = fresh.registerTemplate(card("acme.first"));
    fresh.registerBuiltInTemplates();
    expect(fresh.listTemplates().map((t) => t.id)).toEqual(["blank", "example", "acme.first"]);
    fresh.registerTemplate(card("acme.second"));
    expect(fresh.listTemplates().map((t) => t.id)).toEqual([
      "blank",
      "example",
      "acme.first",
      "acme.second",
    ]);
    dispose();
    expect(fresh.listTemplates().map((t) => t.id)).toEqual(["blank", "example", "acme.second"]);
  });

  it("returns the same array between changes and a new one after", () => {
    const a = listTemplates();
    expect(listTemplates()).toBe(a);
    const dispose = add(card("acme.cards"));
    const b = listTemplates();
    expect(b).not.toBe(a);
    expect(listTemplates()).toBe(b);
    dispose();
    expect(listTemplates()).not.toBe(b);
  });
});

describe("sizes", () => {
  it("SIZE_PRESETS are the five sizes in order", () => {
    expect(SIZE_PRESETS).toEqual([
      { width: 1920, height: 1080 },
      { width: 1080, height: 1920 },
      { width: 1080, height: 1080 },
      { width: 3840, height: 2160 },
      { width: 1280, height: 720 },
    ]);
  });

  it("evenSize clamps and rounds up to even", () => {
    expect(evenSize(1081)).toBe(1082);
    expect(evenSize(1080)).toBe(1080);
    expect(evenSize(3)).toBe(16);
    expect(evenSize(99999)).toBe(7680);
    expect(evenSize(7679)).toBe(7680);
    expect(evenSize(100.2)).toBe(102);
  });

  it("search shows past six templates", () => {
    expect(SEARCH_AFTER).toBe(6);
  });
});
