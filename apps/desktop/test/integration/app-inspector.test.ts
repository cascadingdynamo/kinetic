/**
 * The Inspector in the real window (plan Task 31; look picks I1 A, I2 A, I4 A): nothing selected
 * shows a picture; a clip shows Clip, Transform and its component's section, each field made from
 * the component's props; a typed value is one change of yours; several clips show the mixed mark
 * and are edited as one Undo step; a header folds its section (Alt folds them all, and the clicked
 * header stays where it was), each kind remembering it; a Live Checks finding at a value shows a
 * badge on its row and a count on its section's header. The Modifiers section (Task 32, I3 A):
 * one clip's modifiers as blocks in order, each with its switch and a ⋯ menu (Move Up, Move Down,
 * Reset, Remove), and Add Modifier at the end; every action one change of yours. An extension's
 * section sits among them by order and folds the same way.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, clickOn, launchApp, press, typeText } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

const STORE = "window.__kineticPreview.store.getState()";
const T = "window.__kineticTest";
const PANEL = '[data-panel-body="inspector"]';
const section = (id: string) => `${PANEL} [data-inspector-section="${id}"]`;

/** A copy of hello-short in the current format (`change` edits its document first), opened in a
    window of `size`. */
async function openCopy(
  change?: (doc: Record<string, unknown>) => void,
  size: [number, number] = [1400, 1000],
) {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-inspector-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const v = migrateText(readFileSync(file, "utf8"));
  if ("problem" in v) throw new Error(v.problem.message);
  const doc = JSON.parse(v.text);
  change?.(doc);
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  app = await launchApp({ size });
  const a = app;
  await a.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await a.waitFor(`!!${STORE}.project`, { label: "the project opened" });
  await a.waitFor(`!!document.querySelector(${JSON.stringify(PANEL)})`, {
    label: "the Inspector is on screen",
  });
  return { a, file };
}

const select = (a: AppHarness, clips: string[]) =>
  a.ui(`${T}.selection.set({ clips: ${JSON.stringify(clips)}, keyframes: [] })`);

/** The shown sections' ids, in order. */
const sections = (a: AppHarness) =>
  a.ui(
    `[...document.querySelectorAll('${PANEL} [data-inspector-section]')].map((s) => s.getAttribute("data-inspector-section"))`,
  ) as Promise<string[]>;

/** The number field named `name` in section `id`: its input. */
const numberInput = (id: string, name: string) =>
  `[...document.querySelectorAll('${section(id)} .k-inline-num')].find((f) => f.querySelector(".k-inline-num-name")?.textContent === ${JSON.stringify(name)})?.querySelector("input")`;

/** Clicks a number field's box, types `text` and presses Enter. */
async function typeInto(a: AppHarness, id: string, name: string, text: string) {
  await clickOn(a, { js: `${numberInput(id, name)}?.closest(".k-inline-num-box")` });
  await a.waitFor(`document.activeElement === ${numberInput(id, name)}`, {
    label: `typing in ${name}`,
  });
  typeText(a, text);
  press(a, "Enter");
  await a.settle();
}

const clipOf = (file: string, id: string) => {
  const doc = JSON.parse(readFileSync(file, "utf8"));
  for (const t of doc.tracks) for (const c of t.clips) if (c.id === id) return c;
  return undefined;
};

describe("the Inspector", () => {
  it("shows a picture with nothing selected, and a clip's sections made from its props", async () => {
    const { a } = await openCopy();
    expect(
      await a.ui(`document.querySelector('${PANEL} [role="img"]')?.getAttribute("aria-label")`),
    ).toBe("Nothing Selected");
    await select(a, ["underline"]);
    await a.waitFor(`!!document.querySelector('${section("inspector.content")}')`, {
      label: "the clip's sections",
    });
    expect(await sections(a)).toEqual([
      "inspector.clip",
      "inspector.transform",
      "inspector.content",
      "inspector.modifiers",
    ]);
    // the content section is titled by its component, a row per prop (Rect: fill, w, h, radius…)
    expect(
      await a.ui(
        `document.querySelector('${section("inspector.content")} .k-fold-title').textContent`,
      ),
    ).toBe("Rect");
    expect(await a.ui(`!!${numberInput("inspector.content", "Height")}`)).toBe(true);
    expect(
      await a.ui(`!!document.querySelector('${section("inspector.content")} .k-colorfield')`),
    ).toBe(true);
    // an animated value (w, keyframed) shows its value at the playhead, greyed
    expect(await a.ui(`${numberInput("inspector.content", "Width")}?.disabled`)).toBe(true);
    // the Transform section holds the seven transform values
    expect(
      await a.ui(
        `document.querySelectorAll('${section("inspector.transform")} .k-inline-num').length`,
      ),
    ).toBe(7);
  });

  it("a typed value is one change of yours, written to project.json", async () => {
    const { a, file } = await openCopy();
    await select(a, ["underline"]);
    await a.waitFor(`!!${numberInput("inspector.content", "Height")}`, { label: "Height" });
    const before = ((await a.ui(`${T}.history.entries().length`)) as number) ?? 0;
    await typeInto(a, "inspector.content", "Height", "24");
    await a.waitFor(`${T}.history.entries().length === ${before + 1}`, { label: "one entry" });
    await a.whenSettled();
    expect(clipOf(file, "underline").props.h).toBe(24);
    const last = ((await a.ui(`${T}.history.entries()`)) as { by: string; track: string }[]).at(-1);
    expect(last).toMatchObject({ by: "you", track: "you" });
  });

  it("several clips show the mixed mark, and a typed value sets them all as one Undo step", async () => {
    const { a, file } = await openCopy();
    await select(a, ["cap1", "cap2"]);
    await a.waitFor(`!!${numberInput("inspector.clip", "Duration")}`, { label: "Duration" });
    // different starts: the mixed mark, named so
    expect(await a.ui(`${numberInput("inspector.clip", "Start")}?.value`)).toBe("–");
    // one name per clip: none for several
    expect(
      await a.ui(
        `document.querySelectorAll('${section("inspector.clip")} .k-insp-row--named').length`,
      ),
    ).toBe(0);
    const before = (await a.ui(`${T}.history.entries().length`)) as number;
    await typeInto(a, "inspector.clip", "Duration", "1");
    await a.waitFor(`${T}.history.entries().length === ${before + 1}`, { label: "one entry" });
    await a.whenSettled();
    // one second at 30 fps, each clip from its own start
    expect([clipOf(file, "cap1").duration, clipOf(file, "cap2").duration]).toEqual([30, 30]);
    await a.ui(`${T}.history.undo()`);
    await a.whenSettled();
    expect([clipOf(file, "cap1").duration, clipOf(file, "cap2").duration]).not.toEqual([30, 30]);
  });

  it("folds: a header folds its section; Alt folds them all, the clicked header stays put; each kind remembers", async () => {
    // a short window: the sections overflow the panel, so the list can scroll
    const { a } = await openCopy(undefined, [1400, 640]);
    await select(a, ["underline"]);
    await a.waitFor(`!!document.querySelector('${section("inspector.content")}')`, {
      label: "the sections",
    });
    const head = (id: string) => `${section(id)} .k-fold-btn`;
    const open = (id: string) =>
      a.ui(`document.querySelector('${head(id)}').getAttribute("aria-expanded")`);
    await clickOn(a, head("inspector.transform"));
    await a.settle();
    expect(await open("inspector.transform")).toBe("false");
    expect(
      await a.ui(`document.querySelector('${section("inspector.transform")} .k-insp-body').hidden`),
    ).toBe(true);
    // Alt+click on the content header: every section folds (it was open)
    const folds = () =>
      Promise.all(["inspector.clip", "inspector.transform", "inspector.content"].map(open));
    await clickOn(a, head("inspector.content"), { modifiers: ["alt"] });
    await a.settle();
    expect(await folds()).toEqual(["false", "false", "false"]);
    // Alt+click on the Transform header: every section opens, and that header stays where it
    // was, though the Clip section above it grew (the list scrolls by as much)
    const top = `document.querySelector('${head("inspector.transform")}').getBoundingClientRect().top`;
    const was = (await a.ui(top)) as number;
    await clickOn(a, head("inspector.transform"), { modifiers: ["alt"] });
    await a.settle();
    expect(await folds()).toEqual(["true", "true", "true"]);
    expect(Math.abs(((await a.ui(top)) as number) - was)).toBeLessThan(1);
    expect(await a.ui(`document.querySelector('${PANEL}').scrollTop`)).toBeGreaterThan(0);
    // the Transform section folded, for the next selection
    await clickOn(a, head("inspector.transform"));
    await a.settle();
    // another clip: the folds are the kinds', so they are still folded
    await select(a, ["outro"]);
    await a.waitFor(
      `document.querySelector('${section("inspector.content")} .k-fold-title')?.textContent === "Text"`,
      {
        label: "the other clip",
      },
    );
    expect(await open("inspector.transform")).toBe("false");
  });

  it("a Live Checks finding at a value: a badge on its row, a count on its section's header", async () => {
    const { a } = await openCopy((doc) => {
      const tracks = doc.tracks as { clips: { id: string; props: Record<string, unknown> }[] }[];
      for (const t of tracks)
        for (const c of t.clips) if (c.id === "underline") c.props.radius = "round";
    });
    await select(a, ["underline"]);
    await a.waitFor(
      `!!document.querySelector('${section("inspector.content")} [data-insp-finding]')`,
      {
        label: "the finding's badge",
      },
    );
    expect(
      await a.ui(
        `document.querySelector('${section("inspector.content")} .k-fold [data-badge="findings"] .k-badge-count')?.textContent`,
      ),
    ).toBe("1");
    // the row's badge is the Radius row's
    expect(
      await a.ui(
        `document.querySelector('${section("inspector.content")} [data-insp-finding]').closest(".k-insp-row").textContent.includes("Radius")`,
      ),
    ).toBe(true);
  });

  describe("Modifiers", () => {
    /** underline with a Shadow (m1) and a Blur (m2) of `radius`. A change that leaves an error in
        a clip is refused, so the edit tests give a good one. */
    const withModifiers = (doc: Record<string, unknown>, radius: unknown = 2) => {
      const tracks = doc.tracks as { clips: Record<string, unknown>[] }[];
      for (const t of tracks)
        for (const c of t.clips)
          if (c.id === "underline")
            c.modifiers = [
              { id: "m1", type: "Shadow", props: { blur: 4 } },
              { id: "m2", type: "Blur", props: { radius } },
            ];
    };
    const MODS = section("inspector.modifiers");
    const order = (a: AppHarness) =>
      a.ui(
        `[...document.querySelectorAll('${MODS} [data-modifier]')].map((m) => m.getAttribute("data-modifier"))`,
      ) as Promise<string[]>;
    const ids = (file: string) =>
      ((clipOf(file, "underline").modifiers ?? []) as { id: string; type: string }[]).map(
        (m) => m.type,
      );
    /** Opens modifier `id`'s ⋯ menu and chooses `item`. */
    async function choose(a: AppHarness, id: string, item: string) {
      await clickIn(a, `${MODS} [data-modifier="${id}"] [aria-haspopup="menu"]`);
      await a.waitFor(`!!document.querySelector('[role="menu"]')`, { label: "the ⋯ menu" });
      await clickOn(a, {
        js: `[...document.querySelectorAll('[role="menu"] .k-menu-item')].find((b) => b.textContent.includes(${JSON.stringify(item)}))`,
      });
      await a.settle();
    }
    /** Clicks `sel` after scrolling it into the Inspector's view (the section sits low). */
    async function clickIn(a: AppHarness, sel: string) {
      await a.ui(
        `document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`,
      );
      await a.settle();
      await clickOn(a, sel);
    }
    const entries = (a: AppHarness) => a.ui(`${T}.history.entries().length`) as Promise<number>;

    it("blocks in order; Move Up, the switch and Remove are each one change of yours", async () => {
      const { a, file } = await openCopy(withModifiers);
      await select(a, ["underline"]);
      await a.waitFor(`!!document.querySelector('${MODS} [data-modifier="m2"]')`, {
        label: "the modifier blocks",
      });
      expect(await order(a)).toEqual(["m1", "m2"]);
      let n = await entries(a);
      await choose(a, "m2", "Move Up");
      await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "moved" });
      await a.whenSettled();
      expect(ids(file)).toEqual(["Blur", "Shadow"]);
      expect(await order(a)).toEqual(["m2", "m1"]);
      n = await entries(a);
      await clickIn(a, `${MODS} [data-modifier="m1"] [role="switch"]`);
      await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "switched off" });
      await a.whenSettled();
      expect(clipOf(file, "underline").modifiers[1].enabled).toBe(false);
      n = await entries(a);
      await choose(a, "m1", "Remove");
      await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "removed" });
      await a.whenSettled();
      expect(ids(file)).toEqual(["Blur"]);
      const last = ((await a.ui(`${T}.history.entries()`)) as { by: string }[]).at(-1);
      expect(last).toMatchObject({ by: "you" });
    });

    it("Add Modifier lists the types; a typed letter finds one, Enter adds it last", async () => {
      const { a, file } = await openCopy(withModifiers);
      await select(a, ["underline"]);
      const add = `${MODS} .k-insp-modadd button`;
      await a.waitFor(`!!document.querySelector('${add}')`, { label: "Add Modifier" });
      await clickIn(a, add);
      await a.waitFor(`!!document.querySelector('[role="menu"]')`, { label: "the list" });
      expect(
        await a.ui(
          `[...document.querySelectorAll('[role="menu"] .k-menu-item')].map((b) => b.textContent)`,
        ),
      ).toEqual(["Blur", "Shadow"]);
      const n = await entries(a);
      press(a, "s");
      await a.waitFor(`document.activeElement?.textContent === "Shadow"`, {
        label: "the type-ahead",
      });
      press(a, "Enter");
      await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "added" });
      await a.whenSettled();
      expect(ids(file)).toEqual(["Shadow", "Blur", "Shadow"]);
    });

    it("a modifier value's finding is on its row; an extension's section sits among Kinetic's and folds the same way", async () => {
      const { a } = await openCopy((doc) => withModifiers(doc, "lots"));
      await a.ui(`(() => {
        const api = ${T}.api;
        api.registerStrings("en", {
          "test.section.title": { text: "Notes", slot: "title", note: "Inspector section." },
        });
        api.registerInspectorSection({
          id: "test.notes",
          title: api.t("test.section.title"),
          order: 350,
          appliesTo: (sel) => sel.clips.length === 1,
          component: () => null,
        });
        return 0;
      })()`);
      await select(a, ["underline"]);
      await a.waitFor(`!!document.querySelector('${section("test.notes")}')`, {
        label: "the extension's section",
      });
      // the Blur's radius is not a number: a badge on its row (findings name it by place)
      await a.waitFor(
        `!!document.querySelector('${MODS} [data-modifier="m2"] [data-insp-finding]')`,
        { label: "the Blur radius's finding" },
      );
      expect(await sections(a)).toEqual([
        "inspector.clip",
        "inspector.transform",
        "inspector.content",
        "test.notes",
        "inspector.modifiers",
      ]);
      await clickIn(a, `${section("test.notes")} .k-fold-btn`);
      await a.settle();
      expect(
        await a.ui(
          `document.querySelector('${section("test.notes")} .k-fold-btn').getAttribute("aria-expanded")`,
        ),
      ).toBe("false");
    });

    it("shows for one visual clip only", async () => {
      const { a } = await openCopy(withModifiers);
      await select(a, ["cap1", "cap2"]);
      await a.waitFor(`!!document.querySelector('${section("inspector.clip")}')`, {
        label: "the sections",
      });
      expect(await sections(a)).not.toContain("inspector.modifiers");
    });
  });
});
