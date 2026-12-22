/**
 * Typing in an Inspector field that a press elsewhere, a new selection or someone else's change
 * ends, in the real window: what was typed goes to the clip it was typed for, at the frame it was
 * typed at, as one Undo step; the press still selects or drags; a value dropped for a newer one
 * says so once. Apart from app-inspector.test.ts, as together they outlast a slow-disk CI job.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { oneLine } from "../../src/shared/one-line.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  press,
  slowWritesMs,
  typeText,
} from "./app-harness.js";
import {
  clipIn,
  inspectorCopies,
  numberInput,
  PANEL,
  STORE,
  section,
  select,
  T,
} from "./inspector-window.js";

const openCopy = inspectorCopies();
const clipOf = (file: string, id: string) => clipIn(readFileSync(file, "utf8"), id);

describe("typing in the Inspector, ended from elsewhere", () => {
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

  it("the press that ends typing still drags: a clip, then a keyframe", {
    // two drags, two saves each
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(4, Number(process.env.KINETIC_SLOW_IO || 0)),
  }, async () => {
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
      // the typed value's save, then the drag's
      await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(2, await a.slowIoMs()));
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
});
