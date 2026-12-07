/**
 * The New Project dialog's form (ui/new-project/new-project-state.ts): what it starts with, what
 * choosing a template, typing a name, searching and a Custom size do to it, the name check, the
 * request it sends, and the words for a failed create. The real window: Task 8's
 * `test/integration/app-new-project.test.ts`.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { t } from "../../src/shared/strings/index.js";
import { BUILTIN_TEMPLATES } from "../../src/shared/templates/builtins.js";
import { listTemplates, SIZE_PRESETS, type TemplateDef } from "../../src/shared/templates/index.js";
import {
  afterTaken,
  chooseTemplate,
  initialForm,
  nameError,
  pressCreate,
  reasonMessage,
  requestOf,
  setCustomSize,
  setName,
  setParent,
  setQuery,
  setSizeChoice,
  shownTemplates,
  sizeOf,
} from "../../src/ui/new-project/new-project-state.js";

const blank = BUILTIN_TEMPLATES.find((d) => d.id === "blank") as TemplateDef;
const example = BUILTIN_TEMPLATES.find((d) => d.id === "example") as TemplateDef;
const all = [blank, example];
const DOCS = "/home/me/Documents/Kinetic";
const start = (taken: string[] = []) => initialForm(all, { parent: DOCS, taken });

describe("the form at open", () => {
  it("chooses Blank, 1920 × 1080 (the first preset), named Untitled, in the default folder", () => {
    const f = start();
    expect(f.templateId).toBe("blank");
    expect(f.size).toEqual({ preset: 0 });
    expect(sizeOf(f)).toEqual({ width: 1920, height: 1080 });
    expect(f.name).toBe("Untitled");
    expect(f.nameTyped).toBe(false);
    expect(f.parent).toBe(DOCS);
    expect(f.query).toBe("");
  });

  it("picks the next free name when Untitled is taken (in any case)", () => {
    expect(start(["untitled"]).name).toBe("Untitled 2");
    expect(start(["Untitled", "Untitled 2"]).name).toBe("Untitled 3");
  });
});

describe("choosing a template", () => {
  it("Example sets 1080 × 1920 and the name Example", () => {
    const f = chooseTemplate(start(), example);
    expect(f.templateId).toBe("example");
    expect(sizeOf(f)).toEqual({ width: 1080, height: 1920 });
    expect(f.size).toEqual({ preset: 1 });
    expect(f.name).toBe("Example");
  });

  it("keeps a name the user typed", () => {
    const f = chooseTemplate(setName(start(), "My video"), example);
    expect(f.name).toBe("My video");
    expect(f.nameTyped).toBe(true);
  });

  it("a template whose size is no preset chooses Custom at that size", () => {
    const odd: TemplateDef = {
      ...blank,
      id: "test.odd",
      defaultSize: { width: 1000, height: 500 },
    };
    const f = chooseTemplate(start(), odd);
    expect(f.size).toEqual({ custom: { width: 1000, height: 500 } });
    expect(sizeOf(f)).toEqual({ width: 1000, height: 500 });
  });

  it("typed text as a default name is used as it is", () => {
    const own: TemplateDef = { ...blank, id: "test.own", defaultName: { text: "Reel" } };
    expect(chooseTemplate(start(), own).name).toBe("Reel");
  });
});

describe("the name", () => {
  it("gives the taken error for 'untitled' when Untitled is taken", () => {
    expect(nameError(setName(start(["Untitled"]), "untitled"))).toBe(t("newProject.error.taken"));
  });

  it("gives the name check's error, before taken", () => {
    expect(nameError(setName(start(), "  "))).toBe(t("newProject.error.empty"));
    expect(nameError(setName(start(), "a/b"))).toBe(t("newProject.error.badChars"));
    expect(nameError(setName(start(), "nul"))).toBe("Windows reserves “nul” for a device.");
    expect(nameError(setName(start(), "x."))).toBe(t("newProject.error.trailing"));
    expect(nameError(setName(start(), "x".repeat(101)))).toBe(t("newProject.error.tooLong"));
    expect(nameError(setName(start(), "😀".repeat(80)))).toBe(t("newProject.error.tooLong"));
    expect(nameError(start())).toBeNull();
  });

  it("an error never stops the request; pressing Create with one goes to the name, sends nothing", () => {
    const f = setName(start(["Untitled"]), "untitled");
    expect(nameError(f)).toBe(t("newProject.error.taken"));
    expect(requestOf(f)).toEqual({
      templateId: "blank",
      width: 1920,
      height: 1080,
      name: "untitled",
      parent: DOCS,
    });
    expect(pressCreate(f)).toEqual({ fixName: t("newProject.error.taken") });
    const ok = setName(f, "Intro");
    expect(pressCreate(ok)).toEqual({ send: requestOf(ok) });
  });
});

describe("search", () => {
  it("finds by title, ignoring case and accents; an empty query shows all", () => {
    for (const q of ["exa", "EXA", "ëxa", " exa "])
      expect(shownTemplates(all, q).map((d) => d.id)).toEqual(["example"]);
    expect(shownTemplates(all, "zzz")).toEqual([]);
    expect(shownTemplates(all, "")).toEqual(all);
    expect(shownTemplates(all, "   ")).toEqual(all);
  });

  it("finds typed titles too", () => {
    const own: TemplateDef = { ...blank, id: "test.own", title: { text: "Café Reel" } };
    expect(shownTemplates([...all, own], "cafe").map((d) => d.id)).toEqual(["test.own"]);
  });

  it("a query that hides the chosen template changes nothing else: Create still uses it", () => {
    const chosen = chooseTemplate(start(), example);
    const f = setQuery(chosen, "blank");
    expect(f.query).toBe("blank");
    expect(shownTemplates(all, f.query).map((d) => d.id)).toEqual(["blank"]);
    expect(f.templateId).toBe("example");
    expect({ ...f, query: "" }).toEqual(chosen);
    expect(requestOf(f)).toEqual(requestOf(chosen));
    expect(requestOf(f).templateId).toBe("example");
  });
});

describe("size", () => {
  it("a preset by its place in the list; Custom starts at the size shown", () => {
    const f = setSizeChoice(start(), 3);
    expect(sizeOf(f)).toEqual(SIZE_PRESETS[3]);
    expect(setSizeChoice(f, "custom").size).toEqual({ custom: { width: 3840, height: 2160 } });
  });

  it("a Custom size commits rounded up to even and within bounds", () => {
    expect(sizeOf(setCustomSize(start(), 1081, 1080))).toEqual({ width: 1082, height: 1080 });
    expect(sizeOf(setCustomSize(start(), 3, 99999))).toEqual({ width: 16, height: 7680 });
    expect(requestOf(setCustomSize(start(), 1081, 1080))).toMatchObject({ width: 1082 });
  });
});

describe("the folder", () => {
  it("a new folder brings its taken names; a name not typed becomes free there", () => {
    const f = setParent(start(), "/other", ["Untitled"], blank);
    expect(f.parent).toBe("/other");
    expect(f.taken.has("Untitled")).toBe(true);
    expect(f.name).toBe("Untitled 2");
  });

  it("a typed name stays, and the taken error says so", () => {
    const f = setParent(setName(start(), "Untitled"), "/other", ["Untitled"], blank);
    expect(f.name).toBe("Untitled");
    expect(nameError(f)).toBe(t("newProject.error.taken"));
  });
});

describe("a create that failed", () => {
  it("says each reason but taken in its own words", () => {
    expect(reasonMessage("io", "Intro")).toBe("Couldn't make the folder “Intro”.");
    expect(reasonMessage("io", "My Intro")).toBe("Couldn't make the folder “My Intro”.");
    // no name to give (fix 1: M8): never "the folder ."
    expect(reasonMessage("io", "")).toBe("Couldn't make the project folder.");
    expect(reasonMessage("badName", "")).toBe("Couldn't make the project folder.");
    expect(reasonMessage("badName", "Intro")).toBe(
      t("newProject.error.badName", { folder: "Intro" }),
    );
    expect(reasonMessage("badSize", "Intro")).toBe(t("newProject.error.badSize"));
    expect(reasonMessage("noTemplate", "Intro")).toBe(t("newProject.error.noTemplate"));
  });
});

describe("the renderer's startup", () => {
  it("fills the templates registry before the shell mounts", async () => {
    const src = readFileSync(new URL("../../src/ui/main.tsx", import.meta.url), "utf8");
    const call = src.indexOf("registerBuiltInTemplates();");
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeLessThan(src.indexOf("createRoot("));
    // and what it fills is the two built-ins, in order
    const { registerBuiltInTemplates } = await import("../../src/shared/templates/index.js");
    registerBuiltInTemplates();
    expect(listTemplates().map((d) => d.id)).toEqual(["blank", "example"]);
  });
});

describe("a name main found taken after all", () => {
  it("an untyped name moves on to the next free one", () => {
    const f = afterTaken(start(), "Untitled");
    expect(f.name).toBe("Untitled 2");
    expect(f.taken.has("Untitled")).toBe(true);
  });

  it("a typed name stays, and is now known taken", () => {
    const f = afterTaken(setName(start(), "Mine"), "Mine");
    expect(f.name).toBe("Mine");
    expect(nameError(f)).not.toBeNull();
  });
});
