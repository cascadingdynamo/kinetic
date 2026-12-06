/**
 * Clip content time survives split and trim (plan Task 45, ADR 0014): a clip drawn in code
 * (`time.clipFrame`, `progress`, `clipDuration`, `time.random`) draws the very same frames after
 * `splitClip`, and after `trimClip` at its start and back.
 *
 * Engine level, no window: each frame of the example's TitleSlam (and of a clip that uses
 * `time.random` every frame) is drawn by the engine's own `resolveFrame` + `renderFrame` into a
 * recording canvas, which logs every call and property write in order with its arguments. Equal
 * logs are equal pixels on the same machine (a canvas draws a given call sequence the same way
 * every time); the log is the stricter test, since it also sees differences that would happen to
 * land on the same pixels.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as engine from "@kinetic/engine";
import {
  BUILTIN_COMPONENTS,
  type ComponentDef,
  type ComponentRegistry,
  defineComponent,
  p,
  renderFrame,
  resolveFrame,
} from "@kinetic/engine";
import {
  applyOperation,
  createOperationContext,
  migrate,
  type OperationCall,
  type ProjectDoc,
} from "@kinetic/project";
import { beforeAll, describe, expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { EXAMPLE_SOURCE } from "../helpers/example.js";

/** A canvas that records what is drawn: every call and property write, in order. */
function recordingCtx(): { ctx: OffscreenCanvasRenderingContext2D; log: string[] } {
  const log: string[] = [];
  const state: Record<string, unknown> = { globalAlpha: 1 };
  const stack: Record<string, unknown>[] = [];
  const show = (v: unknown): string =>
    typeof v === "object" && v !== null && "__rec" in v
      ? String((v as { __rec: string }).__rec)
      : JSON.stringify(v);
  const object = (name: string) => {
    const tag = `${name}#${log.length}`;
    return {
      __rec: tag,
      addColorStop: (...a: unknown[]) => log.push(`${tag}.addColorStop(${a.map(show)})`),
    };
  };
  const methods: Record<string, (...a: unknown[]) => unknown> = {
    save: () => stack.push({ ...state }),
    restore: () => Object.assign(state, stack.pop()),
    measureText: (t: unknown) => {
      const w = String(t).length * 10;
      return {
        width: w,
        actualBoundingBoxLeft: w / 2,
        actualBoundingBoxRight: w / 2,
        fontBoundingBoxAscent: 30,
        fontBoundingBoxDescent: 10,
        actualBoundingBoxAscent: 25,
        actualBoundingBoxDescent: 5,
      };
    },
    createLinearGradient: () => object("linear"),
    createRadialGradient: () => object("radial"),
    createPattern: () => object("pattern"),
  };
  const ctx = new Proxy(
    {},
    {
      get(_t, k) {
        if (typeof k !== "string") return undefined;
        if (k in state) return state[k];
        return (...args: unknown[]) => {
          log.push(`${k}(${args.map(show).join(",")})`);
          return methods[k]?.(...args);
        };
      },
      set(_t, k, v) {
        state[String(k)] = v;
        log.push(`${String(k)}=${show(v)}`);
        return true;
      },
    },
  );
  return { ctx: ctx as OffscreenCanvasRenderingContext2D, log };
}

/** Draws code time and `time.random` every frame: any change to either shows in the log. */
const Noise = defineComponent<{ count: number }>({
  name: "Noise",
  props: { count: p.int({ min: 1, default: 3, animatable: false }) },
  draw(ctx, props, time) {
    for (let i = 0; i < props.count; i++) {
      ctx.fillRect(
        time.random(i) * 100,
        time.random(i + time.clipFrame) * 100,
        time.progress * 50,
        time.clipDuration - time.clipFrame,
      );
    }
  },
});

let registry: ComponentRegistry;
let example: ProjectDoc;

beforeAll(async () => {
  const bundle = await bundleComponents(EXAMPLE_SOURCE);
  expect(bundle.problems).toEqual([]);
  const g = globalThis as unknown as { __KINETIC__?: unknown };
  g.__KINETIC__ = {
    defineComponent: engine.defineComponent,
    p: engine.p,
    ease: engine.ease,
    EASING_NAMES: engine.EASING_NAMES,
  };
  try {
    const mod = (await import(
      `data:text/javascript;base64,${Buffer.from(bundle.code ?? "").toString("base64")}`
    )) as { default: ComponentDef<unknown>[] };
    // biome-ignore lint/suspicious/noExplicitAny: a registry holds components of any props
    const reg = new Map<string, ComponentDef<any>>(BUILTIN_COMPONENTS);
    for (const def of mod.default) reg.set(def.name, def);
    reg.set(Noise.name, Noise);
    registry = reg;
  } finally {
    delete g.__KINETIC__;
  }
  const upgraded = migrate(JSON.parse(readFileSync(join(EXAMPLE_SOURCE, "project.json"), "utf8")));
  if ("problem" in upgraded) throw new Error(upgraded.problem.message);
  example = upgraded.json as ProjectDoc;
});

/** The example with a Noise clip on a track of its own, from frame 30 for 120 frames. */
function withNoise(): ProjectDoc {
  const doc = structuredClone(example) as { tracks: unknown[] } & ProjectDoc;
  doc.tracks = [
    ...doc.tracks,
    {
      id: "noise-track",
      name: "Noise",
      kind: "visual",
      clips: [{ id: "noise", component: "Noise", from: 30, duration: 120, props: { count: 4 } }],
    },
  ];
  return doc;
}

function run(doc: ProjectDoc, calls: OperationCall[]): ProjectDoc {
  const ctx = createOperationContext(registry);
  let d = doc;
  for (const call of calls) {
    const r = applyOperation(d, call, ctx);
    if ("problem" in r) throw new Error(`${call.type} refused: ${r.problem}`);
    d = r.doc;
  }
  return d;
}

const fonts = (doc: ProjectDoc): Map<string, string> =>
  new Map(((doc.assets ?? []) as { id: string }[]).map((a) => [a.id, `font-${a.id}`]));

/** What the engine draws at each frame of `frames`, as the recording canvas logs it. */
function drawn(doc: ProjectDoc, frames: readonly number[]): string[][] {
  return frames.map((f) => {
    const { ctx, log } = recordingCtx();
    const list = resolveFrame(doc as never, registry, f);
    const { errors } = renderFrame(list, ctx, registry, { images: new Map(), fonts: fonts(doc) });
    expect(errors, `frame ${f}`).toEqual([]);
    return log;
  });
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, i) => from + i);

function expectSameFrames(before: ProjectDoc, after: ProjectDoc, frames: readonly number[]): void {
  const a = drawn(before, frames);
  const b = drawn(after, frames);
  for (const [i, f] of frames.entries()) expect(b[i], `frame ${f}`).toEqual(a[i]);
}

describe("clip content time survives split and trim", () => {
  it("TitleSlam split mid-shake draws the frames the whole clip drew", () => {
    // The title runs 0..89; its shake (time.random) runs from clip frame 8 to 19, and its exit
    // reads clipDuration: a cut at 12 lands in the shake, and the exit stays at frame 76..89.
    const doc = example;
    const after = run(doc, [{ type: "splitClip", payload: { clip: "title", at: 12 } }]);
    expectSameFrames(doc, after, range(0, 90));
  });

  it("a split half split again still draws the whole clip's frames", () => {
    const doc = example;
    const once = run(doc, [{ type: "splitClip", payload: { clip: "title", at: 12 } }]);
    const tracks = once.tracks as { clips: { id: string }[] }[];
    const second = tracks[1]?.clips[1]?.id as string;
    const after = run(once, [
      { type: "splitClip", payload: { clip: second, at: 40 } },
      { type: "splitClip", payload: { clip: "title", at: 5 } },
    ]);
    expectSameFrames(doc, after, range(0, 90));
  });

  it("a time.random clip split draws the frames the whole clip drew", () => {
    const doc = withNoise();
    const after = run(doc, [{ type: "splitClip", payload: { clip: "noise", at: 77 } }]);
    expectSameFrames(doc, after, range(30, 150));
  });

  it("a start trim earlier than the content: the animation moves with the edge (owner, I2)", () => {
    // a fresh Noise clip 30..150 extended to 10: its code time starts at the new start, so it
    // draws what the clip from 10 for 140 frames draws
    const doc = withNoise();
    const extended = run(doc, [
      { type: "trimClip", payload: { clip: "noise", edge: "start", frame: 10 } },
    ]);
    const fresh = structuredClone(doc) as ProjectDoc;
    const clip = (fresh.tracks as { clips: Record<string, unknown>[] }[]).at(-1)?.clips[0];
    if (clip) Object.assign(clip, { from: 10, duration: 140 });
    expectSameFrames(fresh, extended, range(10, 150));
    // a split's second half shows its hidden frames first, then moves on with the edge: the 30
    // frames it hides are the first half's, drawn the same
    const split = run(doc, [{ type: "splitClip", payload: { clip: "noise", at: 90 } }]);
    const second = (split.tracks as { clips: { id: string }[] }[]).at(-1)?.clips[1]?.id as string;
    const moved = run(split, [
      { type: "removeClip", payload: { clip: "noise" } },
      { type: "trimClip", payload: { clip: second, edge: "start", frame: 60 } },
    ]);
    expectSameFrames(doc, moved, range(60, 150));
  });

  it("an end trim of a split half changes nothing either half draws (review I1)", () => {
    // Noise 30..150, split at 90, the second half's end trimmed to 130: the frames left are the
    // whole clip's, progress included
    const doc = withNoise();
    const split = run(doc, [{ type: "splitClip", payload: { clip: "noise", at: 90 } }]);
    const tracks = split.tracks as { clips: { id: string }[] }[];
    const second = tracks.at(-1)?.clips[1]?.id as string;
    const trimmed = run(split, [
      { type: "trimClip", payload: { clip: second, edge: "end", frame: 130 } },
    ]);
    expectSameFrames(doc, trimmed, range(30, 130));
    // and the first half's end
    const firstTrimmed = run(split, [
      { type: "trimClip", payload: { clip: "noise", edge: "end", frame: 70 } },
    ]);
    expectSameFrames(doc, firstTrimmed, [...range(30, 70), ...range(90, 150)]);
  });

  it("trim then split draws as split then trim, for a clip that stores its length", () => {
    // an unsplit clip with no stored length: an end trim moves its content's end (ADR 0014), so
    // the two orders can only agree once the length is stored
    const doc = withNoise();
    const noise = (doc.tracks as { clips: Record<string, unknown>[] }[]).at(-1)?.clips[0];
    if (noise) noise.contentLength = 120;
    const trimThenSplit = run(doc, [
      { type: "trimClip", payload: { clip: "noise", edge: "end", frame: 130 } },
      { type: "splitClip", payload: { clip: "noise", at: 90 } },
    ]);
    const split = run(doc, [{ type: "splitClip", payload: { clip: "noise", at: 90 } }]);
    const second = (split.tracks as { clips: { id: string }[] }[]).at(-1)?.clips[1]?.id as string;
    const splitThenTrim = run(split, [
      { type: "trimClip", payload: { clip: second, edge: "end", frame: 130 } },
    ]);
    expectSameFrames(trimThenSplit, splitThenTrim, range(30, 130));
    expectSameFrames(doc, splitThenTrim, range(30, 130));
  });

  it("a trim at the start keeps what the rest of the clip draws, and trimming back gives it all back", () => {
    for (const [doc, clip, from, to, cut] of [
      [example, "title", 0, 90, 15],
      [withNoise(), "noise", 30, 150, 52],
    ] as const) {
      const trimmed = run(doc, [
        { type: "trimClip", payload: { clip, edge: "start", frame: cut } },
      ]);
      expectSameFrames(doc, trimmed, range(cut, to));
      const back = run(trimmed, [
        { type: "trimClip", payload: { clip, edge: "start", frame: from } },
      ]);
      expectSameFrames(doc, back, range(from, to));
    }
  });
});
