import { describe, expect, it } from "vitest";
import {
  audibleAudioClips,
  type ComponentRegistry,
  defineComponent,
  exportWarnings,
  lerpColor,
  NO_SOUND_YET,
  p,
  type ResolvableProject,
  resolveFrame,
} from "../src/index.js";

const Box = defineComponent<unknown>({
  name: "Box",
  props: {
    size: p.int({ min: 0, default: 100 }),
    w: p.number({ min: 0, default: 10 }),
    fill: p.color({ default: "#000000" }),
    label: p.text({ default: "hi" }),
  },
  draw: () => {},
});
const registry: ComponentRegistry = new Map([["Box", Box]]);

function proj(clips: ResolvableProject["tracks"] = []): ResolvableProject {
  return {
    settings: { width: 1080, height: 1920, fps: 30, durationFrames: 300, background: "#111111" },
    tracks: clips,
  };
}
const vt = (clips: object[]) => ({ kind: "visual" as const, clips }) as never;
const c = (id: string, from: number, duration: number, extra: object = {}) => ({
  id,
  component: "Box",
  from,
  duration,
  props: {},
  ...extra,
});
const ids = (pr: ResolvableProject, f: number) =>
  resolveFrame(pr, registry, f).items.map((i) => i.clipId);

describe("resolveFrame", () => {
  it("activates clips with exclusive end", () => {
    const pr = proj([vt([c("a", 30, 60)])]);
    expect(ids(pr, 29)).toEqual([]);
    expect(ids(pr, 30)).toEqual(["a"]);
    expect(ids(pr, 89)).toEqual(["a"]);
    expect(ids(pr, 90)).toEqual([]);
  });

  it("orders tracks and ignores audio", () => {
    const pr = proj([
      vt([c("t0", 0, 10)]),
      { kind: "audio", clips: [{ id: "au", from: 0, duration: 10 }] } as never,
      vt([c("t1", 0, 10)]),
    ]);
    const dl = resolveFrame(pr, registry, 0);
    expect(dl.items.map((i) => i.clipId)).toEqual(["t0", "t1"]);
    expect(dl).toMatchObject({ frame: 0, width: 1080, height: 1920, background: "#111111" });
  });

  it("resolves transform keyframes and defaults", () => {
    const pr = proj([
      vt([
        c("a", 0, 100, {
          transform: {
            x: {
              keyframes: [
                { frame: 30, value: -200, easing: "linear" },
                { frame: 45, value: 0 },
              ],
            },
          },
        }),
      ]),
    ]);
    const t = resolveFrame(pr, registry, 40).items[0]?.transform;
    if (!t) throw new Error("no item");
    expect(t.x).toBeCloseTo(-66.667, 2);
    expect(t.anchorX).toBe(540);
    expect(t.anchorY).toBe(960);
    expect(t.scale).toBe(1);
  });

  it("flags invalid transform values", () => {
    const pr = proj([vt([c("a", 0, 10, { transform: { x: "bad" } })])]);
    const it = resolveFrame(pr, registry, 0).items[0];
    expect(it?.transform.x).toBe(0);
    expect(it?.propIssues).toContain("transform.x");
  });

  it("resolves int and color props", () => {
    const kf = (a: unknown, b: unknown) => ({
      keyframes: [
        { frame: 0, value: a },
        { frame: 10, value: b },
      ],
    });
    const pr = proj([
      vt([c("a", 0, 100, { props: { size: kf(0, 15), fill: kf("#000000", "#ffffff") } })]),
    ]);
    const it = resolveFrame(pr, registry, 5).items[0];
    expect(it?.props.size).toBe(8);
    expect(it?.props.fill).toBe(lerpColor("#000000", "#ffffff", 0.5));
  });

  it("falls back to defaults, flagging only invalid props", () => {
    const pr = proj([vt([c("a", 0, 10, { props: { w: "oops", extra: 1 } })])]);
    const it = resolveFrame(pr, registry, 0).items[0];
    expect(it?.props).toEqual({ size: 100, w: 10, fill: "#000000", label: "hi" });
    expect(it?.propIssues).toEqual(["w"]);
  });

  it("keeps unknown components with empty props", () => {
    const pr = proj([vt([c("a", 0, 10, { component: "Nope", props: { z: 1 } })])]);
    const it = resolveFrame(pr, registry, 0).items[0];
    expect(it).toMatchObject({ component: "Nope", props: {}, propIssues: [] });
  });

  it("computes time", () => {
    const pr = proj([vt([c("a", 20, 40)])]);
    const t = resolveFrame(pr, registry, 30).items[0]?.time;
    expect(t).toEqual({
      frame: 30,
      clipFrame: 10,
      clipDuration: 40,
      progress: 0.25,
      fps: 30,
      width: 1080,
      height: 1920,
    });
  });

  it("rejects bad frames", () => {
    const pr = proj([]);
    expect(() => resolveFrame(pr, registry, -1)).toThrow(RangeError);
    expect(() => resolveFrame(pr, registry, 300)).toThrow(RangeError);
    expect(() => resolveFrame(pr, registry, 1.5)).toThrow(/0.*299/);
  });

  it("a length that ends with the last clip: its frames; with no clips, frame 0 is the background (#273)", () => {
    const fit = (tracks: ResolvableProject["tracks"]): ResolvableProject => ({
      ...proj(tracks),
      settings: { ...proj().settings, durationFrames: "fit" },
    });
    const empty = resolveFrame(fit([]), registry, 0);
    expect(empty.items).toEqual([]);
    expect(empty.background).toBe("#111111");
    expect(() => resolveFrame(fit([]), registry, 1)).toThrow(RangeError);
    const one = fit([vt([c("a", 10, 20)])]);
    expect(resolveFrame(one, registry, 29).items).toHaveLength(1);
    expect(() => resolveFrame(one, registry, 30)).toThrow(/0.*29/);
  });
});

describe("resolveFrame leftover keys", () => {
  const Card = defineComponent<unknown>({
    name: "Card",
    props: {
      box: p.object({ w: p.number({ default: 1 }) }),
      items: p.list(p.object({ w: p.number() }), { default: [{ w: 9 }] }),
      size: p.number({ default: 5 }),
    },
    draw: () => {},
  });
  const cards: ComponentRegistry = new Map([["Card", Card]]);
  const card = (props: object, transform?: object) => ({
    id: "k",
    component: "Card",
    from: 0,
    duration: 10,
    props,
    ...(transform ? { transform } : {}),
  });

  it("keeps an object or list value with a stray key and drops only the key", () => {
    const pr = proj([
      vt([card({ box: { w: 3, extra: 1 }, items: [{ w: 1 }, { w: 2, zz: true }] })]),
    ]);
    const item = resolveFrame(pr, cards, 0).items[0];
    expect(item?.props.box).toEqual({ w: 3 });
    expect(item?.props.items).toEqual([{ w: 1 }, { w: 2 }]);
    expect(item?.propIssues).toEqual([]);
  });

  it("still falls back for a keyframe with an unknown key (validation reports it as an error)", () => {
    const pr = proj([
      vt([
        card(
          { size: { keyframes: [{ frame: 0, value: 0, ease: "easeInCubic" }] } },
          { x: { keyframes: [{ frame: 0, value: 7, extra: 1 }] } },
        ),
      ]),
    ]);
    const item = resolveFrame(pr, cards, 0).items[0];
    expect(item?.props.size).toBe(5);
    expect(item?.propIssues).toEqual(["transform.x", "size"]);
  });
});

describe("resolveFrame keyframes", () => {
  it("keyframes are absolute project frames, not clip-relative", () => {
    const pr = proj([
      vt([
        c("a", 60, 100, {
          props: {
            size: {
              keyframes: [
                { frame: 60, value: 0 },
                { frame: 90, value: 100 },
              ],
            },
          },
        }),
      ]),
    ]);
    expect(resolveFrame(pr, registry, 75).items[0]?.props.size).toBe(50);
  });
});

describe("resolveFrame discrete keyframes", () => {
  const Pick = defineComponent<unknown>({
    name: "Pick",
    props: {
      shape: p.select({ options: ["square", "circle"] }),
      img: p.asset({ kind: "image" }),
    },
    draw: () => {},
  });
  const reg: ComponentRegistry = new Map([["Pick", Pick]]);

  it("holds a keyframed select or asset value until the next keyframe", () => {
    const pr = proj([
      vt([
        c("a", 0, 100, {
          component: "Pick",
          props: {
            shape: {
              keyframes: [
                { id: "k1", frame: 10, value: "square", easing: "easeInCubic" },
                { id: "k2", frame: 20, value: "circle" },
              ],
            },
            img: {
              keyframes: [
                { frame: 0, value: "a" },
                { frame: 5, value: "b" },
              ],
            },
          },
        }),
      ]),
    ]);
    const at = (f: number) => resolveFrame(pr, reg, f).items[0]?.props;
    expect(at(0)).toEqual({ shape: "square", img: "a" });
    expect(at(19)).toEqual({ shape: "square", img: "b" });
    expect(at(20)).toEqual({ shape: "circle", img: "b" });
    expect(resolveFrame(pr, reg, 4).items[0]?.propIssues).toEqual([]);
  });
});

describe("resolveFrame v2 flags", () => {
  it("skips disabled clips and clips on hidden tracks; enabled:true and locked still draw", () => {
    const pr = proj([
      vt([c("on", 0, 100, { enabled: true }), c("off", 0, 100, { enabled: false })]),
      { kind: "visual", hidden: true, clips: [c("gone", 0, 100)] } as never,
      { kind: "visual", locked: true, clips: [c("locked", 0, 100)] } as never,
    ]);
    expect(ids(pr, 10)).toEqual(["on", "locked"]);
  });

  it("holds an asset key until the next key's exact frame", () => {
    const Img = defineComponent<unknown>({
      name: "Img",
      props: { img: p.asset({ kind: "image" }) },
      draw: () => {},
    });
    const reg: ComponentRegistry = new Map([["Img", Img]]);
    const pr = proj([
      vt([
        c("a", 0, 100, {
          component: "Img",
          props: {
            img: {
              keyframes: [
                { frame: 10, value: "a" },
                { frame: 20, value: "b" },
              ],
            },
          },
        }),
      ]),
    ]);
    const at = (f: number) => resolveFrame(pr, reg, f).items[0]?.props.img;
    expect([at(5), at(19), at(20), at(50)]).toEqual(["a", "a", "b", "b"]);
  });
});

describe("audibleAudioClips", () => {
  it("leaves out muted tracks and disabled clips", () => {
    const a = (id: string, extra: object = {}) => ({
      id,
      asset: "x",
      from: 0,
      duration: 5,
      ...extra,
    });
    const out = audibleAudioClips({
      tracks: [
        { kind: "audio", clips: [a("ok"), a("off", { enabled: false })] },
        { kind: "audio", muted: true, clips: [a("muted")] },
        { kind: "audio", locked: true, clips: [a("locked")] },
        { kind: "visual", clips: [] },
      ] as never,
    });
    expect(out.map((x) => x.id)).toEqual(["ok", "locked"]);
  });
});

describe("exportWarnings", () => {
  const project = (clips: object[], track: object = {}, durationFrames: number | "fit" = 30) =>
    ({ settings: { durationFrames }, tracks: [{ kind: "audio", clips, ...track }] }) as never;
  const clip = (extra: object = {}) => ({ id: "a", asset: "x", from: 0, duration: 5, ...extra });

  it("counts the clips that would sound", () => {
    expect(exportWarnings(project([clip()]))).toEqual([
      `${NO_SOUND_YET}: 1 audio clip is left out of the video.`,
    ]);
    expect(exportWarnings(project([clip(), clip({ from: 9 })], {}, "fit"))).toEqual([
      `${NO_SOUND_YET}: 2 audio clips are left out of the video.`,
    ]);
  });

  it("counts only the clips that would sound in the range exported", () => {
    const sounds = project([clip(), clip({ from: 9 })]);
    const told = (first: number, last: number) => exportWarnings(sounds, { first, last });
    for (const [first, last] of [
      [0, 8],
      [4, 4],
      [13, 29],
    ] as const)
      expect(told(first, last)).toEqual([
        `${NO_SOUND_YET}: 1 audio clip is left out of the video.`,
      ]);
    expect(told(4, 9)[0]).toContain("2 audio clips");
    expect(told(5, 8)).toEqual([]);
    expect(told(14, 29)).toEqual([]);
  });

  it.each([
    ["without clips", project([])],
    ["with its sound muted", project([clip()], { muted: true })],
    ["with its sound disabled", project([clip({ enabled: false })])],
    ["with its volume at 0", project([clip({ volume: 0 })])],
    ["with its sound after the end", project([clip({ from: 30 })])],
  ])("gives none for a project %s", (_, silent) => {
    expect(exportWarnings(silent)).toEqual([]);
  });
});
