/**
 * The Inspector in the real window (plan Task 31; look picks I1 A, I2 A, I4 A): nothing selected
 * shows a picture; a clip shows Clip, Transform and its component's section, each field made from
 * the component's props; a typed value is one change of yours; several clips show the mixed mark
 * and are edited as one Undo step; a header folds its section (Alt folds them all, and the clicked
 * header stays where it was), each kind remembering it; a Live Checks finding at a value shows a
 * badge on its row and a count on its section's header. The Modifiers section (Task 32, I3 A):
 * one clip's modifiers as blocks in order, each with its switch and a ⋯ menu (Move Up, Move Down,
 * Reset, Remove), and Add Modifier at the end; every action one change of yours. An extension's
 * section sits among them by order and folds the same way. A typed value over a change someone
 * else made while it was typed is held and marked, until Enter keeps it or Esc drops it (#663).
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { oneLine } from "../../src/shared/one-line.js";
import { copyExample } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  launchApp,
  press,
  slowWritesMs,
  typeText,
} from "./app-harness.js";
import { dismissCompact } from "./compact-suggestion.js";
import { editingSizes, verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir } from "./electron-harness.js";
import { previewCanvas, previewPixel } from "./preview-pixel.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

const STORE = "window.__kineticPreview.store.getState()";
const T = "window.__kineticTest";
const PANEL = '[data-panel-body="inspector"]';
const section = (id: string) => `${PANEL} [data-inspector-section="${id}"]`;

// The Windows runner clamps the normal window to its desktop. Exercise that
// layout on the larger Linux display too, including physical click targets.
const inspectorWindows = [
  { width: 1024, height: 768 },
  { width: 1400, height: 1000 },
];

/** A copy of hello-short in the current format (`change` edits its document first, `components`
    adds component files by name), opened in a window of `size`. */
async function openCopy(
  change?: (doc: Record<string, unknown>) => void,
  size: [number, number] = [1400, 1000],
  components: Record<string, string> = {},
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
  for (const [name, code] of Object.entries(components))
    writeFileSync(join(proj, "components", `${name}.ts`), code);
  app = await launchApp({ size });
  const a = app;
  await a.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await a.waitFor(`!!${STORE}.project`, { label: "the project opened" });
  await a.waitFor(`!!document.querySelector(${JSON.stringify(PANEL)})`, {
    label: "the Inspector is on screen",
  });
  await dismissCompact(a);
  return { a, file };
}

/** Scrolls the element `js` finds into the middle of its panel (a small window shows only part
    of the Inspector), once the compositor has drawn it there: for a test that reads or presses
    at its place itself, as `clickOn` does on its own. */
async function reveal(a: AppHarness, js: string) {
  await a.ui(`(async () => { (${js}).scrollIntoView({ block: "center", behavior: "instant" });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`);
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

/** The words of the elements that describe the element `js` finds (its aria-describedby). */
const DESCRIBED = (js: string) =>
  `(${js}).getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ") ?? ""`;

/** The props of the clips `ids`, as project.json holds them. */
const propsOf = (file: string, ids: string[]) => ids.map((id) => clipOf(file, id).props);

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
    // an animated value (w, keyframed) shows its value at the playhead and can be edited there:
    // its keyframe control is lit (Task 33)
    expect(await a.ui(`${numberInput("inspector.content", "Width")}?.disabled`)).toBe(false);
    expect(
      await a.ui(
        `${numberInput("inspector.content", "Width")}?.closest(".k-insp-row").querySelector(".k-keybutton-key").dataset.state`,
      ),
    ).not.toBe("off");
    // the Transform section holds the seven transform values
    expect(
      await a.ui(
        `document.querySelectorAll('${section("inspector.transform")} .k-inline-num').length`,
      ),
    ).toBe(7);
  });

  it.each(editingSizes)(
    "M3 acceptance $title: a typed value redraws Preview and writes one change to project.json",
    async ({ size }) => {
      const { a, file } = await openCopy(undefined, size);
      await verifyEditingSize(a, size);
      // At frame 400 the underline is fully drawn. Eight pixels below its centre
      // lies outside the original 10 px height but inside the new 24 px height.
      await a.ui(`(${STORE}.setFrame(400), 0)`);
      await a.waitFor(`${previewCanvas}?.dataset.shown === "400"`, { label: "underline drawn" });
      const edge = previewPixel(540, 1088);
      const ink = await a.ui(previewPixel(540, 1080));
      expect(ink).toEqual([255, 90, 54, 255]);
      expect(await a.ui(edge)).not.toEqual(ink);
      await select(a, ["underline"]);
      await a.waitFor(`!!${numberInput("inspector.content", "Height")}`, { label: "Height" });
      const before = ((await a.ui(`${T}.history.entries().length`)) as number) ?? 0;
      await typeInto(a, "inspector.content", "Height", "24");
      await a.waitFor(`${T}.history.entries().length === ${before + 1}`, { label: "one entry" });
      await a.whenSettled();
      await a.waitFor(
        `${previewCanvas}?.dataset.shown === "400" && JSON.stringify(${edge}) === '${JSON.stringify(ink)}'`,
        { label: "the taller underline fills the new pixel" },
      );
      expect(clipOf(file, "underline").props.h).toBe(24);
      const last = ((await a.ui(`${T}.history.entries()`)) as { by: string; track: string }[]).at(
        -1,
      );
      expect(last).toMatchObject({ by: "you", track: "you" });

      // Tab from the field to its diamond. Space belongs to that button, not playback.
      const height = numberInput("inspector.content", "Height");
      const key = `${height}.closest(".k-insp-row").querySelector(".k-keybutton-key")`;
      await clickOn(a, { js: `${height}.closest(".k-inline-num-box")` });
      await a.waitFor(`document.activeElement === ${height}`, { label: "Height focused" });
      press(a, "Tab");
      await a.waitFor(`document.activeElement === ${key}`, { label: "Height key focused by Tab" });
      expect(await a.ui(`${key}.dataset.state`)).toBe("off");
      press(a, "Space");
      await a.waitFor(`${key}.dataset.state === "on-key"`, { label: "Space keys Height" });
      await a.whenSettled();
      expect(await a.ui(`${STORE}.playback`)).toMatchObject({ playing: false, frame: 400 });
      expect(clipOf(file, "underline").props.h.keyframes).toEqual([
        expect.objectContaining({ frame: 400, value: 24 }),
      ]);
    },
  );

  it("a typed value keeps its places; a held arrow is one Undo step; a number row says what it is (I4, I6, I7)", async () => {
    const { a, file } = await openCopy();
    await select(a, ["cap1"]);
    const ROT = numberInput("inspector.transform", "Rotation");
    await a.waitFor(`!!${ROT}`, { label: "Rotation" });
    // three arrow presses in a row: one entry, each still written
    const before = (await a.ui(`${T}.history.entries().length`)) as number;
    await clickOn(a, { js: `${ROT}.closest(".k-inline-num-box")` });
    await a.waitFor(`document.activeElement === ${ROT}`, { label: "typing in Rotation" });
    press(a, "Up");
    press(a, "Up");
    press(a, "Up");
    await a.waitFor(`${ROT}.value === "3"`, { label: "three steps" });
    // each step is written: three writes, each slowed on a slow disk
    await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(3, await a.slowIoMs()));
    expect(clipOf(file, "cap1").transform.rotation).toBe(3);
    expect(await a.ui(`${T}.history.entries().length`)).toBe(before + 1);
    press(a, "Escape");
    // a whole-number row takes 12.5 as typed, then shows it
    await typeInto(a, "inspector.transform", "Rotation", "12.5");
    await a.waitFor(`${ROT}.value === "12.5"`, { label: "12.5 shown" });
    await a.whenSettled();
    expect(clipOf(file, "cap1").transform.rotation).toBe(12.5);
    // the prop's description describes its box (the name's tooltip says the same)
    const PAD = numberInput("inspector.content", "Padding");
    expect(
      await a.ui(`document.getElementById(${PAD}.getAttribute("aria-describedby"))?.textContent`),
    ).toBe("The space between the words and the edge of the box.");
  });

  it("a typed value over an agent's change made meanwhile is held, marked, then kept or dropped (#663)", async () => {
    const { a, file } = await openCopy();
    await select(a, ["cap1"]);
    const ROT = numberInput("inspector.transform", "Rotation");
    const rowOf = (input: string) => `(${input}).closest(".k-insp-row")`;
    const mark = (input: string) =>
      `(${rowOf(input)}.querySelector(".k-insp-finding")?.getAttribute("data-insp-finding") ?? null)`;
    const words = (input: string) =>
      `${rowOf(input)}.querySelector(".k-insp-finding")?.textContent ?? ""`;
    const agentSets = (path: string[], value: unknown) =>
      a.ui(
        `${T}.history.applyBatch([{ type: "setProp", payload: { clip: "cap1", path: ${JSON.stringify(path)}, value: ${JSON.stringify(value)} } }], { by: "agent:Helper" }).then(() => 0)`,
      );
    await a.waitFor(`!!${ROT}`, { label: "Rotation" });
    // a number: typing 45 while the agent sets 30; Enter writes nothing and marks the row
    await clickOn(a, { js: `${ROT}.closest(".k-inline-num-box")` });
    await a.waitFor(`document.activeElement === ${ROT}`, { label: "typing in Rotation" });
    typeText(a, "45");
    await agentSets(["transform", "rotation"], 30);
    await a.whenSettled();
    press(a, "Enter");
    await a.waitFor(`${mark(ROT)} === "stale"`, { label: "the held mark" });
    expect(await a.ui(`${ROT}.value`)).toBe("45");
    expect(await a.ui(words(ROT))).toContain("Helper set 30 as you typed");
    await a.whenSettled();
    expect(clipOf(file, "cap1").transform.rotation).toBe(30);
    // Enter again keeps the typed value, knowingly; the mark goes
    press(a, "Enter");
    await a.waitFor(`${mark(ROT)} !== "stale"`, { label: "the mark gone" });
    await a.whenSettled();
    expect(clipOf(file, "cap1").transform.rotation).toBe(45);
    press(a, "Escape");
    // text: Esc takes the agent's value
    const TEXT = `[...document.querySelectorAll('${section("inspector.content")} .k-insp-row--named')].find((r) => r.querySelector(".k-insp-name")?.textContent === "Text")?.querySelector("input")`;
    await a.waitFor(`!!${TEXT}`, { label: "the Text field" });
    await clickOn(a, { js: TEXT });
    typeText(a, "Opening");
    await agentSets(["props", "text"], "Intro v2");
    await a.whenSettled();
    press(a, "Enter");
    await a.waitFor(`${mark(TEXT)} === "stale"`, { label: "the text's held mark" });
    expect(propsOf(file, ["cap1"])[0]?.text).toBe("Intro v2");
    press(a, "Escape");
    await a.waitFor(`${TEXT}.value === "Intro v2" && ${mark(TEXT)} !== "stale"`, {
      label: "the agent's text shown, the mark gone",
    });
    await a.whenSettled();
    expect(propsOf(file, ["cap1"])[0]?.text).toBe("Intro v2");
  });

  /** Types 45 in cap1's Rotation while an agent sets 30, then commits: Enter, or a click away. */
  async function heldRotation(firstCommit: "enter" | "blur") {
    const { a, file } = await openCopy();
    await select(a, ["cap1"]);
    const ROT = numberInput("inspector.transform", "Rotation");
    // in parentheses: `??` beside `&&` unparenthesised is a SyntaxError, and `?? null === x` binds wrong
    const mark = `((${ROT}).closest(".k-insp-row").querySelector(".k-insp-finding")?.getAttribute("data-insp-finding") ?? null)`;
    await a.waitFor(`!!${ROT}`, { label: "Rotation" });
    await a.whenSettled();
    const before = clipOf(file, "cap2").transform?.rotation;
    await clickOn(a, { js: `${ROT}.closest(".k-inline-num-box")` });
    await a.waitFor(`document.activeElement === ${ROT}`, { label: "typing in Rotation" });
    typeText(a, "45");
    await a.ui(
      `${T}.history.applyBatch([{ type: "setProp", payload: { clip: "cap1", path: ["transform", "rotation"], value: 30 } }], { by: "agent:Helper" }).then(() => 0)`,
    );
    await a.whenSettled();
    if (firstCommit === "enter") press(a, "Enter");
    else await a.ui(`(${ROT}.blur(), 0)`);
    await a.waitFor(`${mark} === "stale"`, { label: "the held mark" });
    // a click away (after Enter, a second commit) writes nothing: only Enter writes a held value
    await a.ui(`(${ROT}.blur(), 0)`);
    await a.whenSettled();
    expect(await a.ui(`${ROT}.value`)).toBe("45");
    expect(await a.ui(`${mark} === "stale"`)).toBe(true);
    expect(clipOf(file, "cap1").transform.rotation).toBe(30);
    // another clip: its own value, no mark; Enter there writes nothing
    await select(a, ["cap2"]);
    await a.waitFor(`${ROT}.value !== "45" && ${mark} !== "stale"`, {
      label: "cap2's own rotation, no mark",
    });
    await clickOn(a, { js: `${ROT}.closest(".k-inline-num-box")` });
    await a.waitFor(`document.activeElement === ${ROT}`, { label: "Rotation focused" });
    press(a, "Enter");
    await a.whenSettled();
    expect(clipOf(file, "cap2").transform?.rotation).toBe(before);
    expect(clipOf(file, "cap1").transform.rotation).toBe(30);
  }

  it("held by Enter, a click away writes nothing; selecting another clip drops it and its mark (#663)", async () => {
    await heldRotation("enter");
  });

  it("held by a click away, it stays held; selecting another clip drops it and its mark (#663)", async () => {
    await heldRotation("blur");
  });

  /** The Text field of the clip's own section. */
  const TEXT_FIELD = `[...document.querySelectorAll('${section("inspector.content")} .k-insp-row--named')].find((r) => r.querySelector(".k-insp-name")?.textContent === "Text")?.querySelector("input")`;
  const ROTATION = numberInput("inspector.transform", "Rotation");
  const OPACITY = numberInput("inspector.transform", "Opacity");
  const TIMELINE = '[data-panel-body="timeline"]';

  /** Types `typed` over `field`'s text and leaves it there. */
  async function typeOnly(a: AppHarness, field: string, typed: string) {
    await a.waitFor(`!!${field}`, { label: "the field" });
    await clickOn(a, { js: field });
    await a.waitFor(`document.activeElement === ${field}`, { label: "typing" });
    await a.ui(`(${field}.select(), 0)`);
    typeText(a, typed);
    await a.waitFor(`${field}.value === ${JSON.stringify(typed)}`, { label: "typed" });
  }

  /** `clips` (cap1) selected at frame 130 with `typed` in `field`, not committed; how things were. */
  async function typedNotCommitted(
    field: string,
    typed: string,
    clips = ["cap1"],
    change?: (doc: Record<string, unknown>) => void,
  ) {
    const { a, file } = await openCopy(change);
    await a.whenSettled();
    await a.ui(`(${STORE}.setFrame(130), 0)`);
    await select(a, clips);
    await typeOnly(a, field, typed);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const entries = (await a.ui(`${T}.history.entries().length`)) as number;
    return { a, file, doc, entries };
  }

  /** A press at the ruler's first quarter, or on the lanes under the last track. */
  async function pressAt(a: AppHarness, where: "ruler" | "empty") {
    const at = (await a.ui(`(() => {
      const r = document.querySelector('${TIMELINE} ${where === "ruler" ? ".k-scrubber" : ".k-tl-lanes"}').getBoundingClientRect();
      return ${where === "ruler" ? "{ x: r.x + r.width / 4, y: r.y + r.height / 2 }" : "{ x: r.x + r.width / 2, y: r.bottom - 4 }"};
    })()`)) as { x: number; y: number };
    const z = await a.zoom();
    const p = { x: Math.round(at.x * z), y: Math.round(at.y * z), button: "left", clickCount: 1 };
    // raw-click: a place on the ruler or the empty lanes, no element's centre
    a.input({ type: "mouseDown", ...p } as never);
    a.input({ type: "mouseUp", ...p } as never);
  }

  // biome-ignore lint/suspicious/noExplicitAny: a clip as project.json holds it, of any component
  type Json = Record<string, any>;
  type TypedCase = {
    name: string;
    field: string;
    typed: string;
    press: string;
    /** cap1 as it must be on disk, from how it was. */
    wants: (cap1: Json) => void;
  };
  const text = (c: Json) => {
    c.props.text = "Typed";
  };
  const typedCases: TypedCase[] = [
    {
      name: "text, a clip of the same kind",
      field: TEXT_FIELD,
      typed: "Typed",
      press: "cap2",
      wants: text,
    },
    {
      name: "text, a clip of another kind",
      field: TEXT_FIELD,
      typed: "Typed",
      press: "chart",
      wants: text,
    },
    { name: "text, the ruler", field: TEXT_FIELD, typed: "Typed", press: "ruler", wants: text },
    {
      name: "text, empty Timeline space",
      field: TEXT_FIELD,
      typed: "Typed",
      press: "empty",
      wants: text,
    },
    {
      name: "a number, a clip of the same kind",
      field: ROTATION,
      typed: "45",
      press: "cap2",
      wants: (c) => {
        c.transform.rotation = 45;
      },
    },
    {
      name: "a colour, a clip of the same kind",
      field: `document.querySelector('${section("inspector.content")} .k-colorfield-hex')`,
      typed: "#00ff00",
      press: "cap2",
      wants: (c) => {
        c.props.color = "#00ff00";
      },
    },
    {
      name: "an animated number, the ruler: keyed where it was typed",
      field: OPACITY,
      typed: "50",
      press: "ruler",
      wants: (c) => {
        c.transform.opacity.keyframes.splice(2, 0, { frame: 130, value: 0.5 });
      },
    },
  ];

  /** Every clip by id, keyframes without the ids a write gives them. */
  const clipsById = (doc: { tracks: { clips: Json[] }[] }): Record<string, Json> => {
    const tracks: typeof doc.tracks = JSON.parse(
      JSON.stringify(doc.tracks, (k, v) => (k === "id" && /^k/.test(v) ? undefined : v)),
    );
    return Object.fromEntries(tracks.flatMap((t) => t.clips).map((c) => [c.id, c]));
  };

  it.each(typedCases)(
    "a press elsewhere writes what was typed to the clip it was typed for: $name",
    async ({ field, typed, press: target, wants }) => {
      const { a, file, doc, entries } = await typedNotCommitted(field, typed);
      if (target === "ruler" || target === "empty") await pressAt(a, target);
      else await clickOn(a, `${TIMELINE} [data-clip="${target}"]`);
      await a.settle();
      const after = (await a.ui(
        `({ clips: ${STORE}.selection.clips, frame: ${STORE}.playback.frame })`,
      )) as { clips: string[]; frame: number };
      await a.whenSettled();
      expect.soft(await a.ui(`${T}.history.entries().length`)).toBe(entries + 1);
      // typing still open would write again here
      press(a, "Tab");
      await a.settle();
      await a.whenSettled();
      const now = JSON.parse(readFileSync(file, "utf8"));
      const want = clipsById(doc);
      wants(want.cap1 as Json);
      const got = clipsById(now);
      if (target === "ruler") expect.soft(after.frame).not.toBe(130);
      else expect.soft(after.clips).toEqual(target === "empty" ? [] : [target]);
      expect.soft(got).toEqual(want);
      expect.soft(await a.ui(`${STORE}.toasts.length`)).toBe(0);
      expect.soft(await a.ui(`${T}.history.entries().length`)).toBe(entries + 1);
      await a.ui(`${T}.history.undo()`);
      await a.whenSettled();
      expect.soft(clipsById(JSON.parse(readFileSync(file, "utf8")))).toEqual(clipsById(doc));
    },
  );

  it("the press that ends typing still drags: a clip, then a keyframe", async () => {
    // one keyframe to grab, well inside cap1 (frames 105 to 165)
    const { a, file, entries } = await typedNotCommitted(ROTATION, "45", ["cap1"], (doc) => {
      for (const t of doc.tracks as { clips: Record<string, unknown>[] }[])
        for (const c of t.clips)
          if (c.id === "cap1")
            c.transform = { x: { keyframes: [{ id: "kx", frame: 140, value: 0 }] } };
    });
    /** Drags by `dx` page pixels from the place `js` gives. */
    const drag = async (js: string, dx: number) => {
      const at = (await a.ui(js)) as { x: number; y: number };
      const z = await a.zoom();
      const p = (x: number) => ({ x: Math.round(x * z), y: Math.round(at.y * z) });
      // raw-click: the press that starts a Timeline drag
      a.input({ type: "mouseDown", ...p(at.x), button: "left", clickCount: 1 });
      for (let i = 1; i <= 8; i++)
        a.input({ type: "mouseMove", ...p(at.x + (dx * i) / 8), modifiers: ["leftbuttondown"] });
      a.input({ type: "mouseUp", ...p(at.x + dx), button: "left", clickCount: 1 });
      await a.settle();
      await a.whenSettled();
    };
    await drag(
      `(() => { const r = document.querySelector('${TIMELINE} [data-clip="cap1"]').getBoundingClientRect(); return { x: r.x + r.width / 4, y: r.y + r.height / 4 }; })()`,
      -60,
    );
    const moved = clipOf(file, "cap1");
    expect(moved.transform.rotation).toBe(45);
    expect(moved.from).toBeLessThan(105);
    expect(await a.ui(`${T}.history.entries().length`)).toBe(entries + 2);
    await typeOnly(a, ROTATION, "46");
    await drag(
      `(() => { const r = document.querySelector('${TIMELINE} [data-key="kx"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      24,
    );
    const keyed = clipOf(file, "cap1");
    expect(keyed.from).toBe(moved.from);
    expect(keyed.transform.rotation).toBe(46);
    expect(keyed.transform.x.keyframes[0].frame).toBeGreaterThan(
      moved.transform.x.keyframes[0].frame,
    );
    expect(await a.ui(`${T}.history.entries().length`)).toBe(entries + 4);
  });

  it.each([
    { what: "a keyframe", at: '[data-key="kx"]', x: "r.width / 2", y: "r.height / 2", dx: 24 },
    { what: "a clip", at: '[data-clip="cap1"]', x: "r.width / 4", y: "r.height / 4", dx: -60 },
    { what: "a clip's start", at: '[data-clip="cap1"]', x: "2", y: "r.height / 4", dx: 40 },
  ])("the press that ends typing drags $what on after the typed value's save", async (c) => {
    const { a, file, doc, entries } = await typedNotCommitted(ROTATION, "45", ["cap1"], (d) => {
      for (const t of d.tracks as { clips: Json[] }[])
        for (const clip of t.clips)
          if (clip.id === "cap1")
            clip.transform = { x: { keyframes: [{ id: "kx", frame: 140, value: 0 }] } };
    });
    const from = (await a.ui(
      `(() => { const r = document.querySelector('${TIMELINE} ${c.at}').getBoundingClientRect(); return { x: r.x + ${c.x}, y: r.y + ${c.y} }; })()`,
    )) as { x: number; y: number };
    const z = await a.zoom();
    const p = (i: number) => ({
      x: Math.round((from.x + (c.dx * i) / 8) * z),
      y: Math.round(from.y * z),
    });
    const reads = (await a.ui(`${STORE}.reads`)) as number;
    // raw-click: the press that starts a Timeline drag
    a.input({ type: "mouseDown", ...p(0), button: "left", clickCount: 1 });
    for (let i = 1; i <= 8; i++) {
      a.input({ type: "mouseMove", ...p(i), modifiers: ["leftbuttondown"] });
      // half way the typed value is saved and project.json read again: the drag goes on
      if (i === 4) await a.waitFor(`${STORE}.reads > ${reads}`, { label: "the save's reload" });
      await a.settle();
    }
    a.input({ type: "mouseUp", ...p(8), button: "left", clickCount: 1 });
    await a.settle();
    await a.whenSettled();
    const was = clipsById(doc).cap1 as Json;
    const now = clipOf(file, "cap1");
    expect.soft(now.transform.rotation).toBe(45);
    const key = now.transform.x.keyframes[0].frame;
    if (c.what === "a keyframe") expect.soft(key).toBeGreaterThan(140);
    else if (c.what === "a clip") expect.soft(now.from).toBeLessThan(was.from);
    else {
      expect.soft(now.from).toBeGreaterThan(was.from);
      expect.soft(now.from + now.duration).toBe(was.from + was.duration);
    }
    expect.soft(await a.ui(`${T}.history.entries().length`)).toBe(entries + 2);
  });

  const LONG = "Ranked by the hours played on the Deck this year";
  const rotation = { field: ROTATION, typed: "45", path: ["transform", "rotation"], newer: 30 };
  const saidRotation = "Rotation changed as you typed, so “45” wasn't used";
  it.each([
    { how: "found on the press", ...rotation, says: saidRotation },
    { how: "already marked", ...rotation, marked: 20, says: saidRotation },
    { how: "a clip of another kind", ...rotation, other: "chart", says: saidRotation },
    {
      how: "several clips, the second one changed",
      ...rotation,
      clips: ["cap1", "cap2"],
      changed: "cap2",
      other: "chart",
      says: saidRotation,
    },
    {
      how: "a long text, cut short",
      field: TEXT_FIELD,
      typed: LONG,
      path: ["props", "text"],
      newer: "Intro v2",
      says: `Text changed as you typed, so “${oneLine(LONG, 40)}” wasn't used`,
    },
    {
      how: "a color's alpha",
      field: `document.querySelector('${section("inspector.content")} .k-colorfield .k-inline-num input')`,
      typed: "50",
      path: ["props", "color"],
      newer: "#00ff00",
      says: "Text Color changed as you typed, so “50%” wasn't used",
    },
  ] as {
    how: string;
    field: string;
    typed: string;
    path: string[];
    newer: unknown;
    /** An agent's value the draft is marked over (Enter) before the newer one comes. */
    marked?: unknown;
    /** The clips typed for (cap1), the one the agent changes (cap1), the one then pressed (cap2). */
    clips?: string[];
    changed?: string;
    other?: string;
    says: string;
  }[])("a typed value dropped for an agent's newer one says so once: $how", async (c) => {
    const { changed = "cap1", other = "cap2" } = c;
    const { a, file } = await typedNotCommitted(c.field, c.typed, c.clips);
    const agentSets = async (value: unknown) => {
      const call = { type: "setProp", payload: { clip: changed, path: c.path, value } };
      await a.ui(
        `${T}.history.applyBatch([${JSON.stringify(call)}], { by: "agent:Helper" }).then(() => 0)`,
      );
      await a.whenSettled();
    };
    const toasts = () => a.ui(`${STORE}.toasts.map((t) => t.text)`);
    if (c.marked !== undefined) {
      await agentSets(c.marked);
      press(a, "Enter");
      await a.waitFor(`!!document.querySelector('${PANEL} [data-insp-finding="stale"]')`, {
        label: "the held mark",
      });
    }
    await agentSets(c.newer);
    expect(await toasts()).toEqual([]);
    await clickOn(a, `${TIMELINE} [data-clip="${other}"]`);
    await a.settle();
    await a.whenSettled();
    expect.soft(await a.ui(`${STORE}.selection.clips`)).toEqual([other]);
    expect.soft(await toasts()).toEqual([c.says]);
    const [group, value] = c.path as [string, string];
    expect.soft(clipOf(file, changed)[group][value]).toBe(c.newer);
  });

  it("a press on the field's own name keeps typing; text that is no number is dropped; Space then plays", async () => {
    const { a, file, entries } = await typedNotCommitted(ROTATION, "45");
    await clickOn(a, {
      js: `${ROTATION}.closest(".k-inline-num").querySelector(".k-inline-num-name")`,
    });
    await a.settle();
    expect(await a.ui(`document.activeElement === ${ROTATION}`)).toBe(true);
    await a.whenSettled();
    expect(clipOf(file, "cap1").transform.rotation).toBe(45);
    await typeOnly(a, ROTATION, "abc");
    await clickOn(a, `${TIMELINE} [data-clip="cap2"]`);
    await a.waitFor(`${ROTATION}.value === "0"`, { label: "cap2's own rotation" });
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`, { label: "Space plays" });
    press(a, "Space");
    await a.waitFor(`!${STORE}.playback.playing`, { label: "Space stops it" });
    await a.whenSettled();
    expect(clipOf(file, "cap1").transform.rotation).toBe(45);
    expect(clipOf(file, "cap2").transform.rotation).toBeUndefined();
    expect(await a.ui(`${T}.history.entries().length`)).toBe(entries + 1);
  });

  it("a selection changed without a press writes what was typed to its own clip first", async () => {
    const { a, file, doc, entries } = await typedNotCommitted(TEXT_FIELD, "Typed");
    await select(a, ["cap2"]);
    await a.settle();
    typeText(a, "x"); // the rest of the typing reaches no field
    press(a, "Tab");
    await a.whenSettled();
    const want = clipsById(doc);
    (want.cap1 as Json).props.text = "Typed";
    expect(clipsById(JSON.parse(readFileSync(file, "utf8")))).toEqual(want);
    expect(await a.ui(`${T}.history.entries().length`)).toBe(entries + 1);
  });

  it("a press while an input method composes writes the composed text to its own clip", async () => {
    const { a, file, doc, entries } = await typedNotCommitted(TEXT_FIELD, "Typed");
    await a.ime({ compose: "か" });
    await a.waitFor(`${TEXT_FIELD}.value === "Typedか"`, { label: "composing" });
    await clickOn(a, `${TIMELINE} [data-clip="cap2"]`);
    await a.settle();
    press(a, "Tab");
    await a.whenSettled();
    const want = clipsById(doc);
    (want.cap1 as Json).props.text = "Typedか";
    expect(clipsById(JSON.parse(readFileSync(file, "utf8")))).toEqual(want);
    expect(await a.ui(`${T}.history.entries().length`)).toBe(entries + 1);
  });

  it("typing for two clips goes on when an agent deletes one of them", async () => {
    const { a, file } = await typedNotCommitted(TEXT_FIELD, "Typed", ["cap1", "cap2"]);
    await a.ui(
      `${T}.history.applyBatch([{ type: "removeClip", payload: { clip: "cap2" } }], { by: "agent:Helper" }).then(() => 0)`,
    );
    await a.whenSettled();
    expect(await a.ui(`[${STORE}.selection.clips.join(), ${TEXT_FIELD}.value]`)).toEqual([
      "cap1",
      "Typed",
    ]);
    press(a, "Enter");
    await a.whenSettled();
    expect(clipOf(file, "cap1").props.text).toBe("Typed");
    expect(clipOf(file, "cap2")).toBeUndefined();
  });

  it("Start and Duration follow the time format, as the readout does; the error says what a bare number is (M8, I8)", async () => {
    const { a, file } = await openCopy();
    await select(a, ["cap1"]);
    const START = numberInput("inspector.clip", "Start");
    await a.waitFor(`${START}?.value === "3.50"`, { label: "seconds" });
    await a.ui(`${T}.settings.setValue("kinetic.editing.timeFormat", "timecode").then(() => 0)`);
    await a.waitFor(`${START}?.value === "00:00:03:15"`, { label: "a timecode" });
    // a bare number is a frame in this format
    await typeInto(a, "inspector.clip", "Start", "100");
    await a.whenSettled();
    expect(clipOf(file, "cap1").from).toBe(100);
    expect(await a.ui(`${START}.value`)).toBe("00:00:03:10");
    // not a time: the fix line says what this format reads
    await clickOn(a, { js: `${START}.closest(".k-inline-num-box")` });
    await a.waitFor(`document.activeElement === ${START}`, { label: "typing" });
    typeText(a, "x");
    press(a, "Enter");
    await a.waitFor(`!!document.getElementById(${START}.getAttribute("aria-describedby"))`, {
      label: "the error",
    });
    expect(
      await a.ui(`document.getElementById(${START}.getAttribute("aria-describedby")).textContent`),
    ).toContain("Type a timecode (00:00:01:15), a frame number (45) or seconds (1.5s).");
    press(a, "Escape");
  });

  it("several clips show the mixed mark, and a typed value sets them all as one Undo step", async () => {
    // two different durations, so Undo must give each clip its own back
    const { a, file } = await openCopy((doc) => {
      for (const t of doc.tracks as { clips: Record<string, unknown>[] }[])
        for (const c of t.clips) if (c.id === "cap2") c.duration = 45;
    });
    await select(a, ["cap1", "cap2"]);
    await a.waitFor(`!!${numberInput("inspector.clip", "Duration")}`, { label: "Duration" });
    // different starts: the mixed mark, named so
    expect(await a.ui(`${numberInput("inspector.clip", "Start")}?.value`)).toBe("–");
    // how many clips are selected is the Timeline's one count: Clip's header shows none
    // (owner, 2026-12-06)
    expect(
      await a.ui(
        `document.querySelectorAll('${section("inspector.clip")} .k-fold [data-badge]').length`,
      ),
    ).toBe(0);
    // one name per clip: none for several (the Color Label row is the one named row left)
    expect(
      await a.ui(
        `[...document.querySelectorAll('${section("inspector.clip")} .k-insp-row--named')].filter((r) => !r.querySelector('.k-insp-color')).length`,
      ),
    ).toBe(0);
    await a.whenSettled();
    const durations = () => [clipOf(file, "cap1").duration, clipOf(file, "cap2").duration];
    const was = durations();
    expect(was[0]).not.toBe(was[1]);
    const before = (await a.ui(`${T}.history.entries().length`)) as number;
    await typeInto(a, "inspector.clip", "Duration", "1");
    await a.waitFor(`${T}.history.entries().length === ${before + 1}`, { label: "one entry" });
    await a.whenSettled();
    // one second at 30 fps, each clip from its own start
    expect(durations()).toEqual([30, 30]);
    await a.ui(`${T}.history.undo()`);
    await a.whenSettled();
    // each clip gets its own duration back, exactly (R10)
    expect(durations()).toEqual(was);
  });

  it("two captions' different text shows the mixed mark; typing sets both, one entry (C1)", async () => {
    const { a, file } = await openCopy();
    await a.whenSettled();
    const texts = () => propsOf(file, ["cap1", "cap2"]).map((p) => p.text);
    const was = texts();
    expect(was[0]).not.toBe(was[1]);
    await select(a, ["cap1", "cap2"]);
    const TEXT = `[...document.querySelectorAll('${section("inspector.content")} .k-insp-row--named')].find((r) => r.querySelector(".k-insp-name")?.textContent === "Text")?.querySelector("input")`;
    await a.waitFor(`!!${TEXT}`, { label: "the Text field" });
    // neither clip's text: an empty box with the mixed mark
    expect(await a.ui(`[${TEXT}.value, ${TEXT}.placeholder]`)).toEqual(["", "–"]);
    // and a screen reader hears Mixed, as a number field says (R5)
    expect(await a.ui(DESCRIBED(TEXT))).toContain("Mixed");
    // leaving it empty changes nothing
    await clickOn(a, { js: TEXT });
    press(a, "Tab");
    await a.whenSettled();
    expect(texts()).toEqual(was);
    const before = (await a.ui(`${T}.history.entries().length`)) as number;
    await clickOn(a, { js: TEXT });
    typeText(a, "Same words");
    press(a, "Enter");
    await a.waitFor(`${T}.history.entries().length === ${before + 1}`, { label: "one entry" });
    await a.whenSettled();
    expect(texts()).toEqual(["Same words", "Same words"]);
  });

  it.each(inspectorWindows)(
    "$width px: two clips' different switch, choice and asset show mixed; each edit sets only that value (C1)",
    async ({ width, height }) => {
      const FLAG = `import { defineComponent, p } from "kinetic";
export default defineComponent<{ on: boolean; mode: string; font: string }>({
  name: "Flag",
  props: {
    on: p.boolean({ default: false }),
    mode: p.select({ options: ["a", "b"], default: "a" }),
    font: p.asset({ kind: "font" }),
  },
  draw() {},
});
`;
      const { a, file } = await openCopy(
        (doc) => {
          const assets = doc.assets as { id: string }[];
          assets.push({ ...(assets[0] as { id: string }), id: "inter2" });
          (doc.tracks as unknown[]).push({
            id: "flags",
            name: "Flags",
            kind: "visual",
            clips: [
              {
                id: "f1",
                component: "Flag",
                from: 0,
                duration: 30,
                props: { on: true, mode: "a", font: "inter" },
              },
              {
                id: "f2",
                component: "Flag",
                from: 40,
                duration: 30,
                props: { on: false, mode: "b", font: "inter2" },
              },
            ],
          });
        },
        [width, height],
        { Flag: FLAG },
      );
      await select(a, ["f1", "f2"]);
      const row = (name: string) =>
        `[...document.querySelectorAll('${section("inspector.content")} .k-insp-row--named')].find((r) => r.querySelector(".k-insp-name")?.textContent.toLowerCase() === ${JSON.stringify(name.toLowerCase())})`;
      await a.waitFor(`!!${row("Font")}`, { label: "the Flag's rows" });
      // neither clip's value: the switch says mixed, the choices show the mark
      // a checkbox while mixed: a mixed switch would be read as off (R2)
      const ON = `${row("On")}.querySelector(".k-toggle")`;
      expect(
        await a.ui(`[${ON}.getAttribute("role"), ${ON}.getAttribute("aria-checked")]`),
      ).toEqual(["checkbox", "mixed"]);
      for (const name of ["Mode", "Font"]) {
        expect(
          await a.ui(
            `[${row(name)}.querySelector("select").value, ${row(name)}.querySelector("select").selectedOptions[0].textContent]`,
          ),
        ).toEqual(["", "–"]);
        expect(await a.ui(DESCRIBED(`${row(name)}.querySelector("select")`))).toContain("Mixed");
      }
      const entries = () => a.ui(`${T}.history.entries().length`) as Promise<number>;
      const choose = async (name: string, value: string) => {
        const n = await entries();
        await a.ui(
          `(() => { const s = ${row(name)}.querySelector("select"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event("change", { bubbles: true })); return 0; })()`,
        );
        await a.waitFor(`${T}.history.entries().length === ${n + 1}`, {
          label: `${name}: one entry`,
        });
        await a.whenSettled();
      };
      await choose("Mode", "b");
      expect(propsOf(file, ["f1", "f2"])).toEqual([
        { on: true, mode: "b", font: "inter" },
        { on: false, mode: "b", font: "inter2" },
      ]);
      await choose("Font", "inter");
      expect(propsOf(file, ["f1", "f2"]).map((p) => p.font)).toEqual(["inter", "inter"]);
      const n = await entries();
      await clickOn(a, { js: ON });
      await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "On: one entry" });
      await a.whenSettled();
      // a mixed switch turns them all on, a switch again; nothing else moves
      expect(
        await a.ui(`[${ON}.getAttribute("role"), ${ON}.getAttribute("aria-checked")]`),
      ).toEqual(["switch", "true"]);
      expect(propsOf(file, ["f1", "f2"])).toEqual([
        { on: true, mode: "b", font: "inter" },
        { on: true, mode: "b", font: "inter" },
      ]);
    },
  );

  it("several clips' colours keep each its own alpha; an arrow moves each value its own (C1)", async () => {
    const { a, file } = await openCopy((doc) => {
      for (const t of doc.tracks as { clips: { id: string; props: Record<string, unknown> }[] }[])
        for (const c of t.clips) {
          if (c.id === "cap1") Object.assign(c.props, { boxColor: "#ff000080", padding: 10 });
          if (c.id === "cap2") Object.assign(c.props, { boxColor: "#00ff00", padding: 30 });
        }
    });
    await select(a, ["cap1", "cap2"]);
    const BOX = `[...document.querySelectorAll('${section("inspector.content")} .k-colorfield')].find((f) => f.querySelector(".k-inline-num-name")?.textContent === "Box Color")`;
    await a.waitFor(`!!${BOX}`, { label: "Box Color" });
    // both parts differ: the hex and the alpha each show the mark
    expect(
      await a.ui(
        `[${BOX}.querySelector(".k-colorfield-hex").placeholder, ${BOX}.querySelector(".k-inline-num-field").value]`,
      ),
    ).toEqual(["–", "–"]);
    let n = (await a.ui(`${T}.history.entries().length`)) as number;
    await clickOn(a, { js: `${BOX}.querySelector(".k-colorfield-hex")` });
    typeText(a, "#0000ff");
    press(a, "Enter");
    await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "one entry" });
    await a.whenSettled();
    expect([clipOf(file, "cap1").props.boxColor, clipOf(file, "cap2").props.boxColor]).toEqual([
      "#0000ff80",
      "#0000ff",
    ]);
    // an arrow on mixed values moves each clip's own value by one step
    n = (await a.ui(`${T}.history.entries().length`)) as number;
    const PAD = numberInput("inspector.content", "Padding");
    await clickOn(a, { js: `${PAD}?.closest(".k-inline-num-box")` });
    await a.waitFor(`document.activeElement === ${PAD}`, { label: "Padding focused" });
    press(a, "Up");
    await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "one step" });
    await a.whenSettled();
    expect([clipOf(file, "cap1").props.padding, clipOf(file, "cap2").props.padding]).toEqual([
      11, 31,
    ]);
  });

  /** How the Inspector fits its panel: how far it scrolls sideways, what reaches past its right
      edge, and the names cut to less than about 5ch (or less than their own words). */
  const fit = (a: AppHarness) =>
    a.ui(`(() => {
      const p = document.querySelector('[data-panel-body="inspector"]');
      const right = p.getBoundingClientRect().right;
      const out = [...p.querySelectorAll(".k-insp-row, .k-insp-finding, .k-colorfield-parts > *, .k-fold > *")]
        .filter((e) => e.getBoundingClientRect().right > right + 0.5)
        .map((e) => e.className);
      const thin = [...p.querySelectorAll(".k-inline-num-name, .k-insp-name, .k-fold-title")]
        .filter((e) => e.getClientRects().length > 0 && !e.closest(".k-visually-hidden, [hidden]"))
        .filter((e) => !e.classList.contains("k-visually-hidden"))
        .filter((e) => e.clientWidth < Math.min(e.scrollWidth, 40))
        .map((e) => e.textContent + " " + e.clientWidth);
      return { scroll: p.scrollWidth - p.clientWidth, out, thin };
    })()`) as Promise<{ scroll: number; out: string[]; thin: string[] }>;
  /** cap1 with a colour and a padding, and underline with a Shadow, selected one by one. */
  const narrowCases = async (a: AppHarness) => {
    const seen: Record<string, unknown> = {};
    for (const clip of ["cap1", "underline", "chart"]) {
      await select(a, [clip]);
      await a.waitFor(`!!document.querySelector('${section("inspector.content")}')`, {
        label: clip,
      });
      await a.settle();
      seen[clip] = await fit(a);
    }
    return seen;
  };
  const withColour = (doc: Record<string, unknown>) => {
    for (const t of doc.tracks as { clips: Record<string, unknown>[] }[])
      for (const c of t.clips) {
        if (c.id === "cap1")
          Object.assign(c.props as object, { boxColor: "#ff000080", padding: 10 });
        if (c.id === "underline") c.modifiers = [{ id: "m1", type: "Shadow", props: {} }];
      }
  };
  const fits = { scroll: 0, out: [], thin: [] };

  it.each([240, 200])(
    "at %i px nothing scrolls sideways, every badge slot is in view, no name is cut away (I2, R3)",
    async (width) => {
      const { a } = await openCopy(withColour);
      // the panel's body as narrow as a docked Inspector gets (the dock's own sizing aside)
      await a.ui(
        `(() => { const p = document.querySelector('[data-panel-body="inspector"]'); p.style.width = "${width}px"; p.style.flex = "none"; return 0; })()`,
      );
      expect(await narrowCases(a)).toEqual({ cap1: fits, underline: fits, chart: fits });
      // a header's switch, badges and menu button are apart, inside the band and under the pointer
      await select(a, ["underline"]);
      const MOD = `document.querySelector('${PANEL} [data-modifier="m1"] .k-fold')`;
      await a.waitFor(`!!${MOD}`, { label: "the modifier" });
      for (const fold of [`document.querySelector('${section("inspector.clip")} .k-fold')`, MOD]) {
        await reveal(a, fold);
        expect(
          await a.ui(`(() => {
          const f = ${fold}, end = f.getBoundingClientRect().right;
          const parts = [".k-toggle", ".k-fold-badges", ".k-fold-more button"].map((s) => f.querySelector(s)).filter(Boolean);
          const at = parts.map((e) => e.getBoundingClientRect());
          const hit = (e, r) => { const x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!x && f.contains(x) && (e.matches(".k-fold-badges") || e.contains(x)); };
          return at.every((r, i) => r.right <= end + 0.5 && (i === 0 || r.left >= at[i - 1].right - 0.5) && (r.width === 0 || hit(parts[i], r)));
        })()`),
        ).toBe(true);
      }
    },
  );

  it.each(inspectorWindows)(
    "$width px: at 200% Interface Size in the default window, names stack over their values (R3)",
    async ({ width, height }) => {
      const { a } = await openCopy(withColour, [width, height]);
      // The window can grow to its scaled minimum as the page zooms.
      const base = (await a.ui("window.devicePixelRatio")) as number;
      const zoom = 2;
      await a.ui(`${T}.settings.setValue("kinetic.appearance.uiScale", ${zoom}).then(() => 0)`);
      await a.waitFor(`Math.abs(window.devicePixelRatio / ${base} - ${zoom}) < 0.05`, {
        label: "the 200% zoom",
      });
      await a.settle();
      expect(await a.zoom()).toBeCloseTo(zoom, 6);
      expect(await narrowCases(a)).toEqual({ cap1: fits, underline: fits, chart: fits });
      // a name sits over its value: the box starts on the next line
      const FONT = `[...document.querySelectorAll('${section("inspector.content")} .k-insp-row--named')].find((r) => r.querySelector(".k-insp-name")?.textContent === "Font")`;
      await select(a, ["cap1"]);
      await a.waitFor(`!!${FONT}`, { label: "Font" });
      expect(
        await a.ui(`(() => {
          const row = ${FONT};
          const name = row.querySelector(".k-insp-name").getBoundingClientRect();
          const value = row.querySelector("select").getBoundingClientRect();
          return name.width > 0 && name.height > 0 && value.width > 0 && value.height > 0 &&
            value.top >= name.bottom - 0.5;
        })()`),
      ).toBe(true);
    },
  );

  it("a list's items: Add Item appends the default, the ⋯ menu moves and removes; each one change of yours (I3)", async () => {
    const { a, file } = await openCopy();
    await select(a, ["chart"]);
    const ITEMS = `${section("inspector.content")} .k-insp-item`;
    await a.waitFor(`document.querySelectorAll('${ITEMS}').length === 5`, { label: "5 items" });
    await a.whenSettled();
    const labels = () => clipOf(file, "chart").props.items.map((x: { label: string }) => x.label);
    const was = labels();
    const step = async (js: string, label: string) => {
      const n = (await a.ui(`${T}.history.entries().length`)) as number;
      await a.ui(`(${js}).scrollIntoView({ block: "center" })`);
      await a.settle();
      await clickOn(a, { js });
      await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label });
      await a.whenSettled();
    };
    const menuItem = (words: string) =>
      `[...document.querySelectorAll('[role="menu"] .k-menu-item')].find((b) => b.textContent.includes(${JSON.stringify(words)}))`;
    const openMore = async (i: number) => {
      const btn = `document.querySelectorAll('${ITEMS}')[${i}].querySelector('[aria-haspopup="menu"]')`;
      await a.ui(`${btn}.scrollIntoView({ block: "center" })`);
      await a.settle();
      await clickOn(a, { js: btn });
      await a.waitFor(`!!document.querySelector('[role="menu"]')`, { label: "the ⋯ menu" });
    };
    await step(
      `[...document.querySelectorAll('${section("inspector.content")} button')].find((b) => b.textContent === "Add Item")`,
      "Add Item: one entry",
    );
    expect(clipOf(file, "chart").props.items.at(-1)).toEqual({ label: "", value: 0 });
    await openMore(0);
    // the first item can't move up
    expect(await a.ui(`${menuItem("Move Up")}.getAttribute("aria-disabled")`)).toBe("true");
    await step(menuItem("Move Down"), "Move Down: one entry");
    expect(labels().slice(0, 2)).toEqual([was[1], was[0]]);
    await openMore(5);
    await step(menuItem("Remove"), "Remove: one entry");
    expect(labels()).toEqual([was[1], was[0], ...was.slice(2)]);
  });

  it.each(inspectorWindows)(
    "$width px: a list item's rows keep the panel's columns; its ⋯ sits on its number line (R7)",
    async ({ width, height }) => {
      const { a } = await openCopy(undefined, [width, height]);
      await select(a, ["chart"]);
      const ITEM = `document.querySelector('${section("inspector.content")} .k-insp-item')`;
      await a.waitFor(`!!${ITEM}`, { label: "the items" });
      await reveal(a, `${ITEM}.querySelector('[aria-haspopup="menu"]')`);
      await a.settle();
      const geo = (await a.ui(`(() => {
      const r = (e) => e.getBoundingClientRect();
      const box = (e) => e.querySelector(".k-inline-num-box, .k-input");
      const title = [...document.querySelectorAll('${section("inspector.content")} .k-insp-row--named')].find((x) => x.querySelector(".k-insp-name")?.textContent === "Title");
      const item = ${ITEM};
      const label = [...item.querySelectorAll(".k-insp-row--named")].find((x) => x.querySelector(".k-insp-name")?.textContent === "Label");
      const more = item.querySelector('[aria-haspopup="menu"]');
      const legend = item.querySelector("legend");
      return {
        start: Math.round(r(box(label)).left - r(box(title)).left),
        end: Math.round(r(label).right - r(title).right),
        line: Math.abs(r(more).top + r(more).height / 2 - (r(legend).top + r(legend).height / 2)) < 2,
        // Tab reaches the ⋯ before the item's fields, as it is shown above them (m2)
        first: [...item.querySelectorAll("button, input, select, [tabindex]")].filter((e) => e.tabIndex >= 0)[0] === more,
        // and it is the ⋯ a click there finds, not the group drawn in the same cell
        hit: document.elementFromPoint(r(more).left + r(more).width / 2, r(more).top + r(more).height / 2)?.closest('[aria-haspopup="menu"]') === more,
      };
    })()`)) as { start: number; end: number; line: boolean; first: boolean; hit: boolean };
      expect(geo).toEqual({ start: 0, end: 0, line: true, first: true, hit: true });
      // Give a wrapping group room to put the first field beside its number.
      // Even here, every list row must fill the same column as the outer rows.
      const wide = await a.ui(`(() => {
        const panel = document.querySelector('[data-panel-body="inspector"]');
        panel.style.width = "640px";
        panel.style.flex = "none";
        const item = ${ITEM};
        const rect = (el) => el.getBoundingClientRect();
        const row = rect(item.querySelector(".k-insp-row"));
        const legend = rect(item.querySelector("legend"));
        const outer = rect(document.querySelector('${section("inspector.content")} .k-insp-row'));
        return { below: row.top >= legend.bottom, end: Math.round(outer.right - row.right) };
      })()`);
      expect(wide).toEqual({ below: true, end: 0 });
    },
  );

  it("an audio clip shows its Volume and Sound, each one change of yours (I3)", async () => {
    const { a, file } = await openCopy((doc) => {
      const assets = doc.assets as Record<string, unknown>[];
      assets.push({ id: "beep", type: "audio", path: "assets/beep.wav" });
      assets.push({ id: "boop", type: "audio", path: "assets/boop.wav" });
      (doc.tracks as unknown[]).push({
        id: "music",
        name: "Music",
        kind: "audio",
        clips: [{ id: "s1", asset: "beep", from: 0, duration: 30 }],
      });
    });
    await select(a, ["s1"]);
    await a.waitFor(`!!${numberInput("inspector.audio", "Volume")}`, { label: "Volume" });
    expect(await sections(a)).toEqual(["inspector.clip", "inspector.audio"]);
    expect(await a.ui(`${numberInput("inspector.audio", "Volume")}.value`)).toBe("100");
    let n = (await a.ui(`${T}.history.entries().length`)) as number;
    await typeInto(a, "inspector.audio", "Volume", "50");
    await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "one entry" });
    await a.whenSettled();
    expect(clipOf(file, "s1").volume).toBe(0.5);
    n = (await a.ui(`${T}.history.entries().length`)) as number;
    const SOUND = `document.querySelector('${section("inspector.audio")} select')`;
    expect(await a.ui(`[...${SOUND}.options].map((o) => o.value)`)).toEqual(["beep", "boop"]);
    await a.ui(
      `(() => { const s = ${SOUND}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "boop"); s.dispatchEvent(new Event("change", { bubbles: true })); return 0; })()`,
    );
    await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "one entry" });
    await a.whenSettled();
    expect(clipOf(file, "s1").asset).toBe("boop");
  });

  it("an arrow on mixed values moves every clip, though the first is at an end (R1)", async () => {
    const { a, file } = await openCopy((doc) => {
      const assets = doc.assets as Record<string, unknown>[];
      assets.push({ id: "beep", type: "audio", path: "assets/beep.wav" });
      (doc.tracks as unknown[]).push({
        id: "music",
        name: "Music",
        kind: "audio",
        clips: [
          { id: "s1", asset: "beep", from: 0, duration: 30, volume: 2 },
          { id: "s2", asset: "beep", from: 40, duration: 30, volume: 0.5 },
        ],
      });
    });
    await select(a, ["s1", "s2"]);
    const VOL = numberInput("inspector.audio", "Volume");
    await a.waitFor(`${VOL}?.value === "–"`, { label: "a mixed Volume" });
    await a.whenSettled();
    const volumes = () => [clipOf(file, "s1").volume, clipOf(file, "s2").volume];
    const n = (await a.ui(`${T}.history.entries().length`)) as number;
    await clickOn(a, { js: `${VOL}.closest(".k-inline-num-box")` });
    await a.waitFor(`document.activeElement === ${VOL}`, { label: "Volume focused" });
    /** The volumes the page shows (its document, before main has written them). */
    const shownVolumes = `${STORE}.project.load.project.tracks.flatMap((t) => t.clips).filter((c) => c.id === "s1" || c.id === "s2").map((c) => c.volume).join(",")`;
    // the first clip is at its 200% end: it stays there, the other moves one step
    press(a, "Up");
    await a.waitFor(`${shownVolumes} === "2,0.51"`, { label: "one step shown" });
    // Shift steps ten from each clip's own value, not what the first clip had room for; pressed
    // at once, as a user's next press comes, so both join one entry (merged within a second of
    // the asks, however slow the disk writes them)
    press(a, "Down", ["shift"]);
    await a.waitFor(`${shownVolumes} === "1.9,0.41"`, { label: "the Shift step shown" });
    await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(2, await a.slowIoMs()));
    expect(volumes()).toEqual([1.9, 0.41]);
    press(a, "Escape");
    // both steps were one entry: one Undo gives each clip its own value back, exactly (R10)
    expect(await a.ui(`${T}.history.entries().length`)).toBe(n + 1);
    await a.ui(`${T}.history.undo()`);
    await a.whenSettled();
    expect(volumes()).toEqual([2, 0.5]);
  });

  /** Scrubs from the centre of the element `js` finds, one step (4 px) left at a time, `steps`
      times, letting the page draw between moves (so each move sees the last one's preview). */
  async function scrubLeft(a: AppHarness, js: string, steps: number) {
    await reveal(a, js);
    const zoom = await a.zoom();
    const [x, y] = (await a.ui(
      `(() => { const r = (${js}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
    )) as [number, number];
    const at = (dx: number): [number, number] => [
      Math.round((x + dx) * zoom),
      Math.round(y * zoom),
    ];
    a.press(at(0));
    for (let i = 1; i <= steps; i++) {
      a.moveHeld(at(-4 * i));
      await a.settle();
    }
    a.release(at(-4 * steps));
    await a.settle();
  }

  it("a scrub on a mixed Volume moves each clip by the drag, once, as one entry (N1)", async () => {
    const { a, file } = await openCopy((doc) => {
      const assets = doc.assets as Record<string, unknown>[];
      assets.push({ id: "beep", type: "audio", path: "assets/beep.wav" });
      (doc.tracks as unknown[]).push({
        id: "music",
        name: "Music",
        kind: "audio",
        clips: [
          { id: "s1", asset: "beep", from: 0, duration: 30, volume: 2 },
          { id: "s2", asset: "beep", from: 40, duration: 30, volume: 0.5 },
        ],
      });
    });
    await select(a, ["s1", "s2"]);
    const VOL = numberInput("inspector.audio", "Volume");
    await a.waitFor(`${VOL}?.value === "–"`, { label: "a mixed Volume" });
    await a.whenSettled();
    const volumes = () => [clipOf(file, "s1").volume, clipOf(file, "s2").volume];
    const n = (await a.ui(`${T}.history.entries().length`)) as number;
    // three steps left from 200%/50%: each clip three steps down, not 1 + 2 + 3
    await scrubLeft(a, `${VOL}.closest(".k-inline-num").querySelector(".k-inline-num-name")`, 3);
    await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "one entry" });
    await a.whenSettled();
    expect(volumes()).toEqual([1.97, 0.47]);
    await a.ui(`${T}.history.undo()`);
    await a.whenSettled();
    expect(volumes()).toEqual([2, 0.5]);
  });

  it("a scrub on mixed alphas moves each clip's own alpha by the drag, once, as one entry (N1)", async () => {
    const { a, file } = await openCopy((doc) => {
      for (const t of doc.tracks as { clips: { id: string; props: object }[] }[])
        for (const c of t.clips) {
          if (c.id === "cap1") Object.assign(c.props, { boxColor: "#ff000080" });
          if (c.id === "cap2") Object.assign(c.props, { boxColor: "#00ff00" });
        }
    });
    await select(a, ["cap1", "cap2"]);
    const BOX = `[...document.querySelectorAll('${section("inspector.content")} .k-colorfield')].find((f) => f.querySelector(".k-inline-num-name")?.textContent === "Box Color")`;
    await a.waitFor(`${BOX}?.querySelector(".k-inline-num-field").value === "–"`, {
      label: "a mixed alpha",
    });
    await a.whenSettled();
    const boxes = () => [clipOf(file, "cap1").props.boxColor, clipOf(file, "cap2").props.boxColor];
    const n = (await a.ui(`${T}.history.entries().length`)) as number;
    // 50% and 100%, three steps down: 47% and 97%; the colours stay each clip's own
    await scrubLeft(a, `${BOX}.querySelector(".k-inline-num-box")`, 3);
    await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "one entry" });
    await a.whenSettled();
    expect(boxes()).toEqual(["#ff000078", "#00ff00f7"]);
    await a.ui(`${T}.history.undo()`);
    await a.whenSettled();
    expect(boxes()).toEqual(["#ff000080", "#00ff00"]);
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
    // a folded body takes no room at all (M1)
    expect(
      await a.ui(
        `document.querySelector('${section("inspector.transform")} .k-insp-body').offsetHeight`,
      ),
    ).toBe(0);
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

  it("a header is one band: its button fills it, the badges and switches keep one column (I1); Alt+Enter folds all (M12)", async () => {
    const { a } = await openCopy((doc) => {
      for (const t of doc.tracks as { clips: { id: string; modifiers?: unknown[] }[] }[])
        for (const c of t.clips)
          if (c.id === "underline")
            c.modifiers = [
              { id: "m1", type: "Shadow", props: {} },
              { id: "m2", type: "Blur", props: {}, enabled: false },
            ];
    });
    await select(a, ["underline"]);
    await a.waitFor(`!!document.querySelector('${PANEL} [data-modifier="m2"]')`, {
      label: "the sections",
    });
    // the fold button reaches the badges, or the section's own switch before them (Clip's
    // on/off, Task 37): it is the band, less that column
    const band = (sel: string) =>
      a.ui(
        `(() => { const f = document.querySelector('${sel}'); const r = (e) => e.getBoundingClientRect(); const x = f.querySelector(".k-fold-extra"); return { band: r(f).right, btn: r(f.querySelector(".k-fold-btn")).right, badges: r(x ?? f.querySelector(".k-fold-badges")).left, end: r(f.querySelector(".k-fold-badges")).right }; })()`,
      ) as Promise<{ band: number; btn: number; badges: number; end: number }>;
    const clip = await band(`${section("inspector.clip")} .k-fold`);
    const content = await band(`${section("inspector.content")} .k-fold`);
    for (const b of [clip, content]) expect(b.badges - b.btn).toBeLessThanOrEqual(16);
    // the badges keep one column, whatever the title's length ("Clip", "Rect")
    expect(content.end).toBe(clip.end);
    // the content section's title changes with the clip; its badges stay put
    await select(a, ["chart"]);
    await a.waitFor(
      `document.querySelector('${section("inspector.content")} .k-fold-title')?.textContent === "BarChart"`,
      { label: "the chart" },
    );
    expect((await band(`${section("inspector.content")} .k-fold`)).end).toBe(content.end);
    // two modifiers' switches line up, whatever their names' length
    await select(a, ["underline"]);
    await a.waitFor(`!!document.querySelector('${PANEL} [data-modifier="m2"]')`, {
      label: "the modifiers",
    });
    const sw = (id: string) =>
      a.ui(
        `document.querySelector('${PANEL} [data-modifier="${id}"] [role="switch"]').getBoundingClientRect().left`,
      );
    expect(await sw("m1")).toBe(await sw("m2"));
    // the keyboard's Alt+click: Alt+Enter on a focused header folds every section
    await a.ui(`document.querySelector('${section("inspector.clip")} .k-fold-btn').focus()`);
    press(a, "Enter", ["alt"]);
    await a.settle();
    expect(
      await a.ui(
        `[...document.querySelectorAll('${PANEL} [data-inspector-section] > .k-fold .k-fold-btn')].map((b) => b.getAttribute("aria-expanded"))`,
      ),
    ).toEqual(["false", "false", "false", "false"]);
  });

  it.each([640, 360, 280, 240])(
    "at %i px every switch starts one column, the diamonds keep another, and a new key moves neither",
    async (width) => {
      const FLAG = `import { defineComponent, p } from "kinetic";
export default defineComponent<{ on: boolean; size: number }>({
  name: "Flag",
  props: { on: p.boolean({ default: false }), size: p.number({ default: 4 }) },
  draw() {},
});
`;
      const { a } = await openCopy(
        (doc) => {
          (doc.tracks as unknown[]).push({
            id: "flags",
            name: "Flags",
            kind: "visual",
            clips: [
              {
                id: "f1",
                component: "Flag",
                from: 0,
                duration: 30,
                props: {},
                modifiers: [
                  { id: "m1", type: "Shadow", props: {} },
                  { id: "m2", type: "Blur", props: {}, enabled: false },
                ],
              },
            ],
          });
        },
        [1400, 1000],
        { Flag: FLAG },
      );
      await a.ui(
        `(() => { const p = document.querySelector('${PANEL}'); p.style.width = "${width}px"; p.style.flex = "none"; return 0; })()`,
      );
      await select(a, ["f1"]);
      const CONTENT = section("inspector.content");
      const KEYS = `document.querySelectorAll('${CONTENT} .k-keybutton-key')`;
      // Size's alone: an on/off value is never keyframed
      await a.waitFor(
        `${KEYS}.length === 1 && !!document.querySelector('${PANEL} [data-modifier="m2"]')`,
        { label: "the Flag's rows and the modifiers" },
      );
      await a.settle();
      // from the panel's edge, for a click may scroll a wide panel sideways; a colour's alpha
      // (compact) has no name column and sits after the colour
      const columns = () =>
        a.ui(`(() => {
          const all = (s) => [...document.querySelectorAll('${PANEL} ' + s)].map((e) => e.getBoundingClientRect());
          const left = document.querySelector('${PANEL}').getBoundingClientRect().left;
          const nums = [...document.querySelectorAll('${PANEL} .k-insp-row .k-inline-num:not(.k-inline-num--compact)')].map((f) => ({
            name: f.querySelector(".k-inline-num-name").getBoundingClientRect(),
            box: f.querySelector(".k-inline-num-box").getBoundingClientRect() }));
          return {
            switches: all(".k-toggle-track").map((r) => r.left - left),
            tops: all(".k-toggle-track").map((r) => r.top),
            keys: all(".k-keybutton-key").map((r) => r.left - left + r.width / 2),
            values: nums.filter((n) => n.box.top < n.name.bottom - 1).map((n) => n.box.left - left),
            badges: all("[data-inspector-section] > .k-fold .k-fold-badges").map((r) => r.right - left) };
        })()`) as Promise<Record<"switches" | "tops" | "keys" | "values" | "badges", number[]>>;
      const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
      const was = await columns();
      // Clip's, the two modifiers' and the On row's
      expect(was.switches).toHaveLength(4);
      expect(was.keys.length).toBeGreaterThan(4);
      expect(spread(was.switches)).toBeLessThanOrEqual(1);
      expect(spread(was.keys)).toBeLessThanOrEqual(1);
      expect(spread(was.badges)).toBeLessThanOrEqual(1);
      // a number beside its name starts there too (narrow panels stack it under its name)
      if (width === 640) expect(was.values.length).toBeGreaterThan(0);
      if (was.values.length > 0)
        expect(spread([...was.values, was.switches[0] as number])).toBeLessThanOrEqual(1);

      // a key at the playhead: its arrows and the header's count come in, nothing moves
      await clickOn(a, { js: `${KEYS}[0]` });
      await a.waitFor(
        `!!document.querySelector('${CONTENT} .k-fold [data-badge="animated"] .k-badge-count')`,
        { label: "the header counts the animated value" },
      );
      await a.whenSettled();
      const now = await columns();
      // the click may have scrolled the panel: heights are compared from the first switch
      const down = (c: { tops: number[] }) => c.tops.map((t) => t - (c.tops[0] as number));
      expect({ ...now, tops: down(now) }).toEqual({ ...was, tops: down(was) });
    },
  );

  it("the free space beside a header's switch folds the section too", async () => {
    const { a } = await openCopy();
    await select(a, ["underline"]);
    const FOLD = `document.querySelector('${section("inspector.clip")} .k-fold')`;
    await a.waitFor(`!!${FOLD}`, { label: "Clip's header" });
    await reveal(a, FOLD);
    const at = (await a.ui(`(() => {
      const s = ${FOLD}.querySelector(".k-toggle-track").getBoundingClientRect();
      const b = ${FOLD}.querySelector(".k-fold-badges").getBoundingClientRect();
      return { x: Math.round((s.right + b.left) / 2), y: Math.round(s.top + s.height / 2), room: b.left - s.right };
    })()`)) as { x: number; y: number; room: number };
    expect(at.room).toBeGreaterThan(8);
    const { x, y } = at;
    a.input({ type: "mouseMove", x, y });
    // raw-click: the free space beside the switch, which is no element's centre
    a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await a.waitFor(
      `${FOLD}.querySelector(".k-fold-btn").getAttribute("aria-expanded") === "false"`,
      { label: "the section folded" },
    );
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

    it("an open Add Modifier menu closes when another clip is selected (#277 M13)", async () => {
      const { a } = await openCopy(withModifiers);
      await select(a, ["underline"]);
      const add = `${MODS} .k-insp-modadd button`;
      await a.waitFor(`!!document.querySelector('${add}')`, { label: "Add Modifier" });
      await clickIn(a, add);
      await a.waitFor(`!!document.querySelector('[role="menu"]')`, { label: "the list" });
      // an agent (or the Timeline) selects another clip while the menu is open: it would add
      // to that clip, so it closes
      await select(a, ["cap1"]);
      await a.waitFor(`!document.querySelector('[role="menu"]')`, { label: "the menu closed" });
      expect(await a.ui(`!!document.querySelector('${add}')`)).toBe(true);
      // and closed stays closed: selecting the first clip again doesn't bring the menu back
      await select(a, ["underline"]);
      await a.waitFor(`!!document.querySelector('${add}')`, { label: "Add Modifier again" });
      await a.ui(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      expect(await a.ui(`!!document.querySelector('[role="menu"]')`)).toBe(false);
    });

    it("Add Modifier opens with a find field; typing narrows the list, Enter adds the first (I9)", async () => {
      const { a, file } = await openCopy(withModifiers);
      await select(a, ["underline"]);
      const add = `${MODS} .k-insp-modadd button`;
      await a.waitFor(`!!document.querySelector('${add}')`, { label: "Add Modifier" });
      await clickIn(a, add);
      await a.waitFor(`!!document.querySelector('[role="menu"]')`, { label: "the list" });
      const shown = () =>
        a.ui(
          `[...document.querySelectorAll('[role="menu"] .k-menu-item')].map((b) => b.textContent)`,
        );
      expect(await shown()).toEqual(["Blur", "Shadow"]);
      await a.waitFor(`document.activeElement?.placeholder === "Find a modifier"`, {
        label: "the find field has the focus",
      });
      const n = await entries(a);
      for (const k of ["h", "a"]) press(a, k);
      await a.waitFor(`document.querySelectorAll('[role="menu"] .k-menu-item').length === 1`, {
        label: "narrowed",
      });
      expect(await shown()).toEqual(["Shadow"]);
      // the count is said; nothing matching shows a line and says it (R6)
      const STATUS = `document.querySelector('.k-menu--filter [role="status"]')?.textContent`;
      await a.waitFor(`${STATUS} === "1 modifier matches"`, { label: "the count said" });
      press(a, "z");
      await a.waitFor(`document.querySelectorAll('[role="menu"] .k-menu-item').length === 0`, {
        label: "nothing matches",
      });
      expect(
        await a.ui(`document.querySelector(".k-menu--filter .k-menu-empty")?.textContent`),
      ).toBe("No modifiers match");
      await a.waitFor(`${STATUS} === "No modifiers match"`, { label: "no match said" });
      press(a, "Backspace");
      await a.waitFor(`document.querySelectorAll('[role="menu"] .k-menu-item').length === 1`, {
        label: "Shadow again",
      });
      expect(await a.ui(`!!document.querySelector(".k-menu--filter .k-menu-empty")`)).toBe(false);
      press(a, "Enter");
      await a.waitFor(`${T}.history.entries().length === ${n + 1}`, { label: "added" });
      await a.whenSettled();
      expect(ids(file)).toEqual(["Shadow", "Blur", "Shadow"]);
    });

    it("a switched-off modifier's rows are quieter but readable and still look editable (R4)", async () => {
      const { a } = await openCopy((doc) => {
        withModifiers(doc);
        for (const t of doc.tracks as { clips: Record<string, unknown>[] }[])
          for (const c of t.clips)
            if (c.id === "underline")
              (c.modifiers as Record<string, unknown>[])[1] = {
                id: "m2",
                type: "Blur",
                props: { radius: 2 },
                enabled: false,
              };
      });
      await select(a, ["underline"]);
      await a.waitFor(`!!document.querySelector('${MODS} [data-modifier="m2"] .k-inline-num')`, {
        label: "the Blur's rows",
      });
      await a.ui(`document.querySelector('${MODS}').scrollIntoView()`);
      // the pointer away from the rows, nothing focused in them
      await a.ui("document.activeElement?.blur?.() ?? 0");
      await a.settle();
      const look = (await a.ui(`(() => {
        const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number);
        const lum = (c) => {
          const [r, g, b] = rgb(c).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const bg = (e) => {
          for (let x = e; x; x = x.parentElement) {
            const c = getComputedStyle(x).backgroundColor;
            if (!/rgba\\(.*, 0\\)$|transparent/.test(c)) return c;
          }
          return "rgb(0, 0, 0)";
        };
        const ratio = (fg, back) => { const [l1, l2] = [lum(fg), lum(back)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); };
        const opacity = (e) => { let o = 1; for (let x = e; x; x = x.parentElement) o *= Number(getComputedStyle(x).opacity); return o; };
        const off = document.querySelector('${MODS} [data-modifier="m2"] .k-inline-num');
        const on = document.querySelector('${MODS} [data-modifier="m1"] .k-inline-num');
        const name = off.querySelector(".k-inline-num-name");
        const value = off.querySelector("input");
        const boxBg = (f) => getComputedStyle(f.querySelector(".k-inline-num-box")).backgroundColor;
        return {
          opacity: opacity(off),
          name: ratio(getComputedStyle(name).color, bg(name)) >= 4.5,
          value: ratio(getComputedStyle(value).color, bg(value)) >= 4.5,
          quieter: getComputedStyle(name).color !== getComputedStyle(on.querySelector(".k-inline-num-name")).color,
          box: boxBg(off) === boxBg(on),
        };
      })()`)) as Record<string, unknown>;
      expect(look).toEqual({ opacity: 1, name: true, value: true, quieter: true, box: true });
      // the pointer over its rows, then the focus in them: full strength, as a switched-on row
      // (m3; `:hover` does match on the `display: contents` Quiet in the shipped Electron)
      const full = `(() => {
        const off = document.querySelector('${MODS} [data-modifier="m2"] .k-inline-num');
        const on = document.querySelector('${MODS} [data-modifier="m1"] .k-inline-num');
        // the colours its names and values take (a hovered name has its own hover colour)
        const c = (f) => ["--k-dim", "--k-text"].map((v) => getComputedStyle(f).getPropertyValue(v)).join();
        return c(off) === c(on);
      })()`;
      const zoom = await a.zoom();
      const [x, y] = (await a.ui(
        `(() => { const r = document.querySelector('${MODS} [data-modifier="m2"] .k-inline-num-name').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
      )) as [number, number];
      a.input({ type: "mouseMove", x: Math.round(x * zoom), y: Math.round(y * zoom) });
      await a.settle();
      expect(await a.ui(full), "hovered").toBe(true);
      a.input({ type: "mouseMove", x: 2, y: 2 });
      await a.settle();
      expect(await a.ui(full), "the pointer away again").toBe(false);
      await a.ui(
        `(document.querySelector('${MODS} [data-modifier="m2"] .k-inline-num input').focus(), 0)`,
      );
      await a.settle();
      expect(await a.ui(full), "focused").toBe(true);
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

/* The keyframe control (M3 Task 33): KINETIC_KEY_SHOTS=<folder> saves the Transform section in
   each state for the owner's review. */
const keyShots = process.env.KINETIC_KEY_SHOTS;

describe("Keyframes in the Inspector", () => {
  const row = (name: string) =>
    `${numberInput("inspector.transform", name)}?.closest(".k-insp-row")`;
  const diamond = (name: string) => `${row(name)}.querySelector(".k-keybutton-key")`;
  const stateOf = (a: AppHarness, name: string) =>
    a.ui(`${diamond(name)}.dataset.state`) as Promise<string>;
  const xOf = (file: string) => clipOf(file, "underline").transform?.x;
  const at = async (a: AppHarness, frame: number) => {
    await a.ui(`(${STORE}.setFrame(${frame}), 0)`);
    await a.settle();
  };
  const shot = async (a: AppHarness, name: string) => {
    if (!keyShots) return;
    await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
    const r = (await a.ui(
      `(() => { const r = document.querySelector('${section("inspector.transform")}').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
    )) as { x: number; y: number; width: number; height: number };
    const z = await a.zoom();
    mkdirSync(keyShots, { recursive: true });
    writeFileSync(
      join(keyShots, `${await a.ui("window.innerWidth")}-${name}`),
      await a.capture({
        x: Math.round(r.x * z),
        y: Math.round(r.y * z),
        width: Math.round(r.width * z),
        height: Math.round(r.height * z),
      }),
    );
  };

  it.each(inspectorWindows)(
    "$width px: the diamond animates a value; an edit between keys adds one; arrows and Shift+J/K jump; Stop Animating is one Undo step",
    async ({ width, height }) => {
      const { a, file } = await openCopy(undefined, [width, height]);
      await select(a, ["underline"]);
      await a.waitFor(`!!${diamond("X")}`, { label: "the Transform's keyframe controls" });
      await at(a, 370);
      expect(await stateOf(a, "X")).toBe("off");
      await shot(a, "keybutton-off.png");
      const edges = () =>
        a.ui(`(() => {
      const r = ${numberInput("inspector.transform", "X")}.getBoundingClientRect();
      return [r.left, r.right];
    })()`);
      const before = await edges();
      const x0 = (await a.ui(`${numberInput("inspector.transform", "X")}.value`)) as string;
      const entries = () => a.ui(`${T}.history.entries().length`) as Promise<number>;
      const n0 = await entries();

      // off: a click makes the value animated with a key at the playhead, one change of yours
      await clickOn(a, { js: diamond("X") });
      await a.waitFor(`${diamond("X")}.dataset.state === "on-key"`, { label: "a key at 370" });
      await a.whenSettled();
      expect(await entries()).toBe(n0 + 1);
      expect(xOf(file)).toEqual({
        keyframes: [expect.objectContaining({ frame: 370, value: Number(x0) })],
      });
      expect(await edges()).toEqual(before);
      await shot(a, "keybutton-on-key.png");
      // each of the three buttons is a target at least 24×24 px (WCAG 2.2 2.5.8, owner 2026-12-07),
      // whatever the size of what it draws
      expect(
        await a.ui(`[...${row("X")}.querySelectorAll(".k-keybutton button")].map((b) => {
        const r = b.getBoundingClientRect();
        return [b.getAttribute("aria-label"), r.width >= 24 && r.height >= 24];
      })`),
      ).toEqual([
        ["Previous Keyframe", true],
        ["Keyframe", true],
        ["Next Keyframe", true],
      ]);

      // between keys (after the only one here): typing a value adds a key at the playhead
      await at(a, 400);
      expect(await stateOf(a, "X")).toBe("between");
      await shot(a, "keybutton-between.png");
      await typeInto(a, "inspector.transform", "X", "123");
      await a.waitFor(`${diamond("X")}.dataset.state === "on-key"`, { label: "a key at 400" });
      await a.whenSettled();
      expect(await entries()).toBe(n0 + 2);
      expect(
        (xOf(file) as { keyframes: { frame: number; value: number }[] }).keyframes.map((k) => [
          k.frame,
          k.value,
        ]),
      ).toEqual([
        [370, Number(x0)],
        [400, 123],
      ]);
      // typing again at the same frame changes that key, it adds none
      await typeInto(a, "inspector.transform", "X", "124");
      await a.whenSettled();
      expect((xOf(file) as { keyframes: unknown[] }).keyframes).toHaveLength(2);

      // the arrows jump between the keys; so do Shift+J and Shift+K for the focused value
      await clickOn(a, {
        js: `${row("X")}.querySelector('[aria-label="Previous Keyframe, Frame 370"]')`,
      });
      await a.settle();
      expect(await a.ui(`${STORE}.playback.frame`)).toBe(370);
      await a.ui(`(${numberInput("inspector.transform", "X")}.blur(), 0)`);
      press(a, "K", ["shift"]);
      await a.settle();
      expect(await a.ui(`${STORE}.playback.frame`)).toBe(400);
      press(a, "J", ["shift"]);
      await a.settle();
      expect(await a.ui(`${STORE}.playback.frame`)).toBe(370);

      // Stop Animating, from the diamond's menu: static again, holding what it showed; one entry
      await at(a, 400);
      await clickOn(a, { js: diamond("X") }, { button: "right" });
      await a.waitFor(`!!document.querySelector('[role="menu"]')`, { label: "the diamond's menu" });
      await clickOn(a, {
        js: `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.includes("Stop Animating"))`,
      });
      await a.waitFor(`${diamond("X")}.dataset.state === "off"`, { label: "static again" });
      await a.whenSettled();
      expect(xOf(file)).toBe(124);
      await a.ui(`${T}.history.undo()`);
      await a.whenSettled();
      expect((xOf(file) as { keyframes: unknown[] }).keyframes).toHaveLength(2);
    },
  );
});
