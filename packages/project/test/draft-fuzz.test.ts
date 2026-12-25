/**
 * What the reviewer saw against what is written (#401), for every public operation: random drafts
 * with changes left out and edits of the creator's. Each change that goes in must give the same
 * values, for the same part of the same clips, meaning the same. Written apart from the rule it
 * checks (`draft-independence.ts`): it compares the two projects, never asks the rule. What `held`
 * blames for a change that stays out is replayed by itself: it must really matter.
 *
 * Draft 1, 2, 3... are the same every time, and a failure names its number: `KINETIC_FUZZ_FROM=<it>`
 * runs from there. `KINETIC_FUZZ_SEEDS=10` runs 1500 (150 here), any other number that many times
 * 150, with as much more time.
 */
import { env } from "node:process";
import { expect, it } from "vitest";
import { valueAt } from "../src/conflicts.js";
import type { HeldBack } from "../src/draft-independence.js";
import { draftObservations, replayDraft, stageDraft } from "../src/draft-replay.js";
import {
  applyBatch,
  exampleProject,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
  publicOperationTypes,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { noNewIds, testContext } from "./operation-kit.js";
import { seeded } from "./random-edits.js";

type Obj = Record<string, unknown>;
type Clip = Obj & { id: string; from: number; duration: number; modifiers?: Obj[]; props?: Obj };
type Track = Obj & { id: string; kind: string; clips: Clip[] };
type Marker = Obj & { id: string };
type Doc = {
  markers?: Marker[];
  settings: Obj;
  assets: (Obj & { id: string })[];
  tracks: Track[];
  checks?: unknown;
};
type Step = { call: OperationCall; ids?: readonly string[]; choice?: "skip" };

const docOf = (d: ProjectDoc) => d as unknown as Doc;
const clipsOf = (d: Doc) => new Map(d.tracks.flatMap((t) => t.clips.map((c) => [c.id, c])));

/** One random call of every kind an agent may make, that fits `doc` more often than not. */
function anyCall(doc: Doc, rnd: () => number, n: number): OperationCall | null {
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const open = doc.tracks.filter((t) => !t.locked);
  const clips = open.flatMap((t) => t.clips);
  const visual = open.filter((t) => t.kind === "visual").flatMap((t) => t.clips);
  const audio = open.filter((t) => t.kind === "audio").flatMap((t) => t.clips);
  if (!visual.length || !audio.length) return null;
  const [one, v, track] = [pick(clips), pick(visual), pick(open)];
  const clip = v.id;
  const inside = v.from + int(0, v.duration - 1);
  const mod = v.modifiers?.length ? pick(v.modifiers).id : undefined;
  const two = [...new Set([one.id, pick(clips).id])];
  const marker = doc.markers?.length ? pick(doc.markers).id : undefined;
  const key = pick(["x", "anchorX", "opacity", "rotation", "scale"]);
  const keyed = visual.flatMap((c) =>
    Object.entries({ ...(c.transform as Obj) }).flatMap(([name, value]) =>
      ((value as { keyframes?: Obj[] })?.keyframes ?? []).map((k) => ({
        clip: c.id,
        path: ["transform", name],
        key: k.id,
      })),
    ),
  );
  const added =
    track.kind === "audio"
      ? { asset: pick(["music", "snd2"]) }
      : pick([
          { component: "Rect", props: {} },
          { component: "Text", props: { text: "T" } },
          { component: "Image", props: { asset: pick(["logo", "pic2"]) } },
        ]);
  const payloads: Record<string, () => object | null> = {
    moveClip: () => ({
      clip: one.id,
      from: int(0, 400),
      ...(rnd() < 0.3 ? { track: track.id } : {}),
    }),
    moveClips: () => ({ clips: two, by: int(-40, 40) }),
    trimClip: () => ({
      clip: one.id,
      edge: pick(["start", "end"]),
      frame: one.from + int(1, Math.max(1, one.duration - 1)),
    }),
    splitClip: () => ({ clip: one.id, at: one.from + int(1, Math.max(1, one.duration - 1)) }),
    removeClip: () => ({ clip: one.id }),
    addClip: () => ({
      track: track.id,
      clip: { ...added, from: int(0, 500), duration: int(1, 40) },
    }),
    setProp: () => ({
      clip,
      ...pick([
        { path: ["transform", key], value: int(0, 1) },
        { path: ["props", "text"], value: `t${n}` },
        { path: ["props", "w"], value: int(1, 900) },
        { path: ["props", "fill"], value: "#123456" },
        { path: ["props", "asset"], value: pick(["logo", "pic2"]) },
      ]),
    }),
    setAnimated: () => ({ clip, path: ["transform", key], animated: rnd() < 0.8, frame: inside }),
    setKeyframe: () => ({
      clip,
      path: ["transform", key],
      frame: inside,
      value: int(0, 1),
      ...(keyed.length && rnd() < 0.7 ? { ...pick(keyed), key: undefined } : {}),
    }),
    removeKeyframe: () => (keyed.length ? pick(keyed) : null),
    setClipMeta: () => ({
      clip: one.id,
      ...pick([{ name: `n${n}` }, { enabled: false }, { label: "red" }]),
    }),
    setAudioClip: () => ({
      clip: pick(audio).id,
      ...pick([{ volume: 0.5 }, { volume: 0 }, { asset: "snd2" }]),
    }),
    setClipGroup: () => ({ clips: two, group: pick(["g1", "g2", null]) }),
    addTrack: () => ({
      track: { name: `T${n}`, kind: pick(["visual", "audio"]) },
      ...(rnd() < 0.3 ? { index: 0 } : {}),
    }),
    removeTrack: () => ({ track: track.id }),
    reorderTracks: () => ({
      order: doc.tracks
        .map((t) => [rnd(), t.id] as const)
        .sort()
        .map(([, id]) => id),
    }),
    setTrackMeta: () => ({
      track: track.id,
      ...pick([
        { name: `N${n}` },
        track.kind === "audio" ? { muted: true } : { hidden: true },
        { locked: true },
      ]),
    }),
    addModifier: () => ({ clip, modifier: { type: pick(["Blur", "Shadow"]) } }),
    removeModifier: () => (mod ? { clip, modifier: mod } : null),
    moveModifier: () => (mod ? { clip, modifier: mod, index: 0 } : null),
    setModifierEnabled: () => (mod ? { clip, modifier: mod, enabled: false } : null),
    addMarker: () => ({ marker: { name: `M${n}`, frame: int(0, 400) } }),
    setMarkerName: () => (marker ? { marker, name: pick([`R${n}`, null]) } : null),
    moveMarker: () => (marker ? { marker, frame: int(0, 400) } : null),
    removeMarker: () => (marker ? { marker } : null),
    addAsset: () => ({ asset: { type: "image", path: `x${n}.png` } }),
    removeAsset: () => ({ asset: pick(doc.assets).id }),
    setAssetPath: () => ({ asset: pick(doc.assets).id, path: `y${n}.png` }),
    updateSettings: () =>
      pick([
        { width: 1080 },
        { height: 500 },
        { fps: pick([25, 60]) },
        { durationFrames: int(50, 600) },
        { background: "#222222" },
      ]),
    muteCheck: () => ({ check: pick(["offscreen", "text-small"]), clip: one.id, reason: `r${n}` }),
    unmuteCheck: () => ({ check: "offscreen", clip: "box" }),
  };
  const type = pick(publicOperationTypes().filter((t) => t !== "setProjectPref"));
  const make = payloads[type];
  if (!make) throw new Error(`No random call of ${type}: add one here`);
  const payload = make();
  return payload && { type, payload: JSON.parse(JSON.stringify(payload)) };
}

function start(): ProjectDoc {
  const d = docOf(exampleProject());
  d.assets.push(
    { id: "pic2", type: "image", path: "p2.png" },
    { id: "snd2", type: "audio", path: "s2.mp3" },
  );
  const im = {
    id: "im",
    component: "Image",
    from: 10,
    duration: 50,
    props: { asset: "logo" },
    transform: {
      x: {
        keyframes: [
          { id: "kx", frame: 12, value: 0 },
          { id: "ky", frame: 40, value: 9 },
        ],
      },
    },
    group: "g1",
  };
  d.tracks.splice(2, 0, { id: "over", name: "Over", kind: "visual", clips: [im] });
  return d as unknown as ProjectDoc;
}

/** A clip's members with its keys counted from where its content starts: a whole move and a trim keep
    them there. */
function membersOf(c: Clip): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const put = (at: string, v: unknown) => {
    const keys = (v as { keyframes?: Obj[] } | null)?.keyframes;
    out.set(
      at,
      keys
        ? keys.map((k) => ({ ...k, frame: Number(k.frame) - c.from + Number(c.offset ?? 0) }))
        : v,
    );
  };
  for (const [k, v] of Object.entries(c)) {
    if (k === "props" || k === "transform")
      for (const [name, x] of Object.entries(v as Obj)) put(`${k}.${name}`, x);
    else if (k === "modifiers")
      for (const m of v as Obj[]) {
        const { props, ...rest } = m;
        out.set(`modifiers.${m.id}`, rest);
        for (const [name, x] of Object.entries((props ?? {}) as Obj))
          put(`modifiers.${m.id}.${name}`, x);
      }
    else out.set(k, v);
  }
  return out;
}

const SIZELESS = /^(transform\.(opacity|rotation)|props\.(text|fill|asset|font)|modifiers\.\w+$)/;
const EXTENT = ["duration", "offset", "contentLength"];
const TIMED = ["from", ...EXTENT];
const placesOf = (d: Doc) => [...clipsOf(d).values()].map((c) => [c.id, c.from, c.duration]).sort();

/** What a step did, on each side: every difference between what was seen and what is written. */
function unlike(seen: [Doc, Doc], written: [Doc, Doc]): string[] {
  const out: string[] = [];
  const [a, b] = seen;
  const [x, y] = written;
  const same = (what: string, p: unknown, q: unknown) => {
    if (!sameDocument(p, q)) out.push(`${what}: ${JSON.stringify(p)} -> ${JSON.stringify(q)}`);
  };
  const size = (what: string) =>
    same(
      `${what}, size`,
      [b.settings.width, b.settings.height],
      [y.settings.width, y.settings.height],
    );
  const rate = b.settings.fps === y.settings.fps;

  for (const k of Object.keys(b.settings)) {
    if (sameDocument(a.settings[k], b.settings[k])) continue;
    same(`settings.${k}`, b.settings[k], y.settings[k]);
    if (k === "durationFrames") same("the clips a length is for", placesOf(b), placesOf(y));
  }
  const markers = (d: Doc) => new Map((d.markers ?? []).map((m) => [m.id, m]));
  const [ma, mb, my] = [markers(a), markers(b), markers(y)];
  for (const id of new Set([...ma.keys(), ...mb.keys()])) {
    const [old, now, there] = [ma.get(id), mb.get(id), my.get(id)];
    if (!rate || a.settings.fps !== b.settings.fps || sameDocument(old, now)) continue;
    if (!old || !now) same(`marker ${id}`, now, there);
    else
      for (const k of ["name", "frame"])
        if (!sameDocument(old[k], now[k])) same(`marker ${id}.${k}`, now[k], there?.[k]);
  }
  if (!sameDocument(a.checks, b.checks)) {
    same("checks", b.checks, y.checks);
    // a check is muted for all it could have looked at; one that goes with its clip isn't
    const looked = (d: Doc) => [
      d.settings,
      d.assets,
      d.tracks.map(({ name: _, ...t }) => ({
        ...t,
        clips: t.clips.map(({ name: _n, label: _l, ...c }) => c),
      })),
    ];
    if (clipsOf(a).size === clipsOf(b).size) same("what a check looks at", looked(b), looked(y));
  }

  const assetIn = (d: Doc, id: string) => d.assets.find((s) => s.id === id);
  for (const s of b.assets)
    if (!sameDocument(assetIn(a, s.id), s)) same(`asset ${s.id}`, s, assetIn(y, s.id));

  const [wasSeen, isSeen, was, is] = [clipsOf(a), clipsOf(b), clipsOf(x), clipsOf(y)];
  // the same clips came and went
  const cameAndWent = (p: Map<string, Clip>, q: Map<string, Clip>) => [
    [...q.keys()].filter((id) => !p.has(id)).sort(),
    [...p.keys()].filter((id) => !q.has(id)).sort(),
  ];
  same("clips", cameAndWent(wasSeen, isSeen), cameAndWent(was, is));

  for (const [id, now] of isSeen) {
    const before = wasSeen.get(id);
    if (before === now) continue;
    const old = before ? membersOf(before) : new Map<string, unknown>();
    const wrote = [...membersOf(now)].filter(
      ([k, v]) => !old.has(k) || !sameDocument(old.get(k), v),
    );
    const gone = [...old.keys()].filter((k) => !membersOf(now).has(k));
    if (a.settings.fps !== b.settings.fps) continue;
    const names = [...wrote.map(([k]) => k), ...gone];
    if (names.length === 0) continue;
    const there = is.get(id);
    if (!there) {
      out.push(`${id} is not there`);
      continue;
    }
    const has = membersOf(there);
    for (const k of names) same(`${id}.${k}`, membersOf(now).get(k), has.get(k));
    // seen or heard as it was
    const flags = (d: Doc) => {
      const t = d.tracks.find((o) => o.clips.some((c) => c.id === id));
      return [!before && t?.id, t?.hidden, t?.muted];
    };
    if (!before || names.includes("volume") || names.includes("enabled"))
      same(`${id}, its track`, flags(b), flags(y));
    // the same part of the same thing
    if (rate) for (const k of EXTENT) same(`${id}, ${k}`, now[k], there[k]);
    same(
      `${id}, content`,
      [now.component, now.asset, now.seed],
      [there.component, there.asset, there.seed],
    );
    const file = (d: Doc, c: Clip) => d.assets.find((s) => s.id === (c.asset ?? undefined));
    same(`${id}, sound`, file(b, now), file(y, there));
    if (names.includes("props.asset"))
      same(
        `${id}, picture`,
        b.assets.find((s) => s.id === now.props?.asset),
        y.assets.find((s) => s.id === there.props?.asset),
      );
    if (names.some((k) => /^(props|transform|modifiers)/.test(k) && !SIZELESS.test(k))) size(id);
    const timed = names.some((k) => TIMED.includes(k));
    if (timed || wrote.some(([, v]) => Array.isArray(v)))
      same(`${id}, rate`, b.settings.fps, y.settings.fps);
    if (timed) same(`${id}, length`, b.settings.durationFrames, y.settings.durationFrames);
  }
  for (const t of b.tracks) {
    const before = a.tracks.find((o) => o.id === t.id);
    const there = y.tracks.find((o) => o.id === t.id);
    for (const k of ["name", "kind", "hidden", "locked", "muted"]) {
      if (before && sameDocument(before[k], t[k])) continue;
      same(`track ${t.id}.${k}`, t[k], there?.[k]);
      if (before && k !== "name")
        same(
          `the clips of track ${t.id}`,
          t.clips.map((c) => c.id).sort(),
          there?.clips.map((c) => c.id).sort(),
        );
    }
  }
  return out;
}

const times = Number(env.KINETIC_FUZZ_SEEDS ?? 1);
const first = Number(env.KINETIC_FUZZ_FROM ?? 1);

/** What `held` of change `k` blames though it doesn't matter by itself: with only that the change
    goes in, and without it the change is still held back. */
function wronglyBlamed(
  k: number,
  held: HeldBack,
  steps: readonly Step[],
  replayed: (steps: readonly Step[], edits: boolean) => readonly { status: string }[],
): string[] {
  const goesIn = (own: readonly Step[], edits: boolean) =>
    !["blocked", "conflict"].includes(replayed(own, edits)[k]?.status ?? "");
  const only = (i?: number) =>
    steps.map(({ choice: _, ...s }, at) => (at === i ? { ...s, choice: "skip" as const } : s));
  const without = (i: number) => steps.map((s, at) => (at === i ? (only()[i] as Step) : s));
  return [
    ...held.leftOut
      .filter((i) => goesIn(only(i), false) && !goesIn(without(i), true))
      .map((i) => `change ${i}`),
    ...(held.edited && goesIn(only(), true) && !goesIn(steps, false) ? ["the edit"] : []),
  ];
}

it("each change that goes in is what the reviewer saw, for every public operation", {
  timeout: 5000 * Math.max(1, times),
}, () => {
  const took = new Set<string>();
  const wrong: string[] = [];
  for (let seed = first; seed < first + 150 * times; seed++) {
    const rnd = seeded(seed);
    const base = start();
    let n = 0;
    const ctx: OperationContext = { ...testContext(), newId: (k) => `${k}_r${++n}` };
    const steps: Step[] = [];
    const views = [base];
    for (let i = 0; i < 12 && steps.length < 4; i++) {
      const view = views.at(-1) as ProjectDoc;
      const c = anyCall(docOf(view), rnd, i);
      const s = c && stageDraft(view, [c], ctx);
      if (!s || "problem" in s || !s.steps.length) continue;
      views.push(s.doc);
      steps.push(...s.steps.map((x) => (rnd() < 0.35 ? { ...x, choice: "skip" as const } : x)));
    }
    let current = base;
    for (let i = 0; i < 2 && rnd() < 0.5; i++) {
      const c = anyCall(docOf(current), rnd, 100 + i);
      const r = c && applyBatch(current, [c], ctx);
      if (r && !("problem" in r)) current = r.doc;
    }
    if (rnd() < 0.15) {
      // another file under the same id
      const mine = structuredClone(current);
      const { assets } = docOf(mine);
      const asset = assets[Math.floor(rnd() * assets.length)];
      if (asset) asset.path = "mine.bin";
      current = mine;
    }
    const r = replayDraft(base, current, steps, noNewIds(), draftObservations(base, current, []));
    if ("problem" in r) throw new Error(`seed ${seed}: ${r.problem}`);
    const replayed = (own: readonly Step[], edits: boolean) => {
      const now = edits ? current : base;
      const x = replayDraft(base, now, own, noNewIds(), draftObservations(base, now, []));
      return "problem" in x ? [] : x.changes;
    };
    for (const [k, change] of r.changes.entries())
      if (change.status === "blocked" && change.held) {
        const { held } = change;
        // each it names changed the value it gives
        const { at } = held;
        if (at && "path" in at && !at.path.some((x) => x.startsWith("#")))
          for (const [who, a, b] of [
            ...held.leftOut.map((i) => [i, views[i], views[i + 1]] as const),
            ...(held.edited ? [["edit", base, current] as const] : []),
          ])
            if (sameDocument(valueAt(a as ProjectDoc, at), valueAt(b as ProjectDoc, at)))
              wrong.push(
                `seed ${seed}, ${JSON.stringify(steps)}, ${k}: ${who} kept ${JSON.stringify(held)}`,
              );
        for (const x of wronglyBlamed(k, held, steps, replayed))
          wrong.push(
            `seed ${seed}, ${JSON.stringify(steps)}, ${k} blames ${x}: ${JSON.stringify(held)}`,
          );
      }
    const back = applyBatch(r.doc, r.inverse, noNewIds());
    expect("doc" in back && sameDocument(back.doc, current), `seed ${seed}: undo`).toBe(true);

    // changes that cancel each other out write nothing
    if (r.calls.length === 0) continue;
    let written = current;
    const calls = [...r.calls];
    for (const [i, step] of steps.entries()) {
      const change = r.changes[i];
      if (change?.status !== "selected") continue;
      const ids = [...(step.ids ?? [])];
      const next = applyBatch(written, [calls.shift() as OperationCall], {
        ...ctx,
        newId: () => ids.shift() ?? "none",
      });
      if ("problem" in next) throw new Error(`seed ${seed}: ${next.problem}`);
      if (!sameDocument(written, views[i])) took.add(step.call.type);
      const seen = [views[i], views[i + 1]].map((d) => docOf(d as ProjectDoc)) as [Doc, Doc];
      for (const u of unlike(seen, [docOf(written), docOf(next.doc)]))
        wrong.push(`seed ${seed}, ${JSON.stringify(step.call)}: ${u}`);
      written = next.doc;
    }
  }
  expect(wrong.slice(0, 20)).toEqual([]);
  if (first !== 1 || times < 10) return;
  // over the long run each kind of change went into a project that differs from the draft's
  expect([...took].sort()).toEqual(
    publicOperationTypes()
      .filter((t) => t !== "setProjectPref")
      .sort(),
  );
});
