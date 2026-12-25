/**
 * Random sessions against a record of its own: what each agent knows, read from the text of the
 * answers it got (never from what Kinetic says it showed), and what each edit really replaced, read
 * from the file. No edit may replace a value the agent doesn't know as it is, and every refusal's
 * own next call must lead to the same edit passing. KINETIC_SEEN_RUNS sets how many.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyBatchToText, createOperationContext, isRefusal } from "@kinetic/project";
import { expect, it, vi } from "vitest";
import type { FindInput, FoundPage } from "../../src/main/mcp/tools/find.js";
import { type Call, McpAgent, nextCall } from "./helpers/mcp-agent.js";

/** How much a project's record may hold: every other session has hardly any room. */
const room = vi.hoisted(() => ({ is: 0 }));
vi.mock(import("../../src/main/mcp/budgets.js"), async (original) => {
  const all = await original();
  return {
    ...all,
    get MAX_UNSEEN() {
      return (room.is || all.MAX_UNSEEN) as typeof all.MAX_UNSEEN;
    },
  };
});

const RUNS = Number(process.env.KINETIC_SEEN_RUNS ?? 6);
const FIRST = Number(process.env.KINETIC_SEEN_FIRST ?? 1);
const STEPS = 45;

// biome-ignore lint/suspicious/noExplicitAny: documents and answers of any shape
type Any = any;
type Leaves = Map<string, string>;
const json = (v: unknown) => JSON.stringify(v);

/** A prop's value as leaves: each key's parts by its id. */
function leavesOf(at: string, v: Any, out: Leaves): void {
  const keys = v?.keyframes ?? v?.keys;
  if (!Array.isArray(keys)) return void out.set(at, json(v));
  for (const k of keys) {
    out.set(`${at}/${k.id}/frame`, json(k.frame ?? k.at_frame));
    out.set(`${at}/${k.id}/value`, json(k.value));
    out.set(`${at}/${k.id}/easing`, json(k.easing ?? "linear"));
  }
}

/** A modifier as an answer gives it. */
function modifierLeaves(clip: string, m: Any, out: Leaves): void {
  const at = `${clip}/modifiers/${m.id}`;
  out.set(`${at}/type`, json(m.name));
  out.set(`${at}/on`, json(m.enabled));
  for (const [k, v] of Object.entries(m.props)) leavesOf(`${at}/props/${k}`, v, out);
}

/** Every value of a project under a name of this test's own. */
function flat(doc: Any): Leaves {
  const out: Leaves = new Map();
  const put = (at: string, v: unknown) => v !== undefined && out.set(at, json(v));
  for (const [k, v] of Object.entries(doc.settings)) put(`S/${k}`, v);
  for (const [k, v] of Object.entries(doc.prefs ?? {})) put(`P/${k}`, v);
  for (const a of doc.assets) for (const k of ["type", "path"]) put(`A/${a.id}/${k}`, a[k]);
  for (const { id, ...m } of doc.markers ?? [])
    for (const [k, v] of Object.entries(m)) put(`M/${id}/${k}`, v);
  for (const t of doc.tracks) {
    for (const k of ["name", "kind", "locked", "hidden", "muted"]) put(`T/${t.id}/${k}`, t[k]);
    for (const c of t.clips) {
      const { id, props, transform, modifiers, enabled, ...rest } = c;
      put(`C/${id}/track`, t.id);
      if (enabled === false) put(`C/${id}/enabled`, false);
      for (const [k, v] of Object.entries(rest)) put(`C/${id}/${k}`, v);
      for (const [g, o] of Object.entries({ props, transform }))
        for (const [k, v] of Object.entries(o ?? {})) leavesOf(`C/${id}/${g}/${k}`, v, out);
      for (const m of modifiers ?? []) {
        put(`C/${id}/modifiers/${m.id}/type`, m.type);
        put(`C/${id}/modifiers/${m.id}/on`, m.enabled !== false);
        for (const [k, v] of Object.entries(m.props))
          leavesOf(`C/${id}/modifiers/${m.id}/props/${k}`, v, out);
      }
    }
  }
  return out;
}

/** What one agent knows. `whole`: it also knows that these have nothing else. */
class Knows {
  constructor(
    readonly leaves: Leaves = new Map(),
    readonly whole = new Set<string>(),
  ) {}
  copy() {
    const k = new Knows(new Map(this.leaves), new Set(this.whole));
    k.open = this.open && { ...this.open, leaves: new Map(this.open.leaves) };
    return k;
  }
  set(at: string, v: unknown) {
    if (v === undefined) this.leaves.delete(at);
    else this.leaves.set(at, json(v));
  }
  /** Forgets all under `at`, then knows it whole. */
  clear(at: string) {
    for (const k of this.leaves.keys()) if (k.startsWith(`${at}/`)) this.leaves.delete(k);
    this.whole.add(at);
  }
  /** The clip whose values are still coming, all it has been told of it, and a text in parts. */
  private open: { at: string; leaves: Leaves; text: string } | null = null;

  /** Learns what one answer says, and nothing it doesn't. */
  read({ answer }: FoundPage, detailed: boolean, first: boolean) {
    if (first) this.open = null;
    const { project, rest = [], more } = answer;
    for (const k of ["width", "height", "fps", "background"] as const)
      this.set(`S/${k}`, project[k]);
    this.set("S/durationFrames", project.length_follows_clips ? "fit" : project.length_frames);
    const entries = [...rest];
    const goOn = () => {
      const { open } = this;
      for (let e = entries[0]; open && e && open.at === `C/${e.id}`; e = entries[0]) {
        entries.shift();
        open.text += e.text ?? "";
        if (e.as && !e.last) continue;
        const value = e.as === "text" ? open.text : e.as ? JSON.parse(open.text) : e.value;
        open.text = "";
        const [group, name = ""] = e.path;
        if (group === "modifiers" && name !== "#order") modifierLeaves(open.at, value, open.leaves);
        else if (group === "other") open.leaves.set(`${open.at}/${name}`, json(value));
        else if (group !== "modifiers") leavesOf(`${open.at}/${group}/${name}`, value, open.leaves);
      }
      if (!open) return;
      for (const [k, v] of open.leaves) this.leaves.set(k, v);
      if (more?.rest_follows) return;
      // now it knows that there is nothing else
      for (const k of this.leaves.keys())
        if (k.startsWith(`${open.at}/`) && !open.leaves.has(k)) this.leaves.delete(k);
      this.whole.add(open.at);
      this.open = null;
    };
    goOn();
    // what a find is near to is told like any marker
    const near = answer.near ? [{ kind: "marker", ...answer.near }] : [];
    for (const item of [...near, ...answer.items] as Any[]) {
      const letter = { clip: "C", track: "T", asset: "A", marker: "M" } as Record<string, string>;
      const at = `${letter[item.kind]}/${item.id}`;
      if (item.kind === "removed") this.clear(`${letter[item.was]}/${item.id}`);
      else if (item.kind === "project") {
        if (!detailed) continue;
        this.clear("P");
        for (const [k, v] of Object.entries(item.prefs)) this.set(`P/${k}`, v);
      } else if (item.kind === "asset") {
        this.set(`${at}/type`, item.type);
        this.set(`${at}/path`, item.name);
      } else if (item.kind === "marker") {
        this.set(`${at}/name`, item.name === item.id ? undefined : item.name);
        this.set(`${at}/frame`, item.at_frame);
        if (detailed) this.whole.add(at);
      } else if (item.kind === "track") {
        this.set(`${at}/name`, item.name);
        this.set(`${at}/kind`, item.type);
        for (const k of ["locked", "hidden", "muted"]) this.set(`${at}/${k}`, item[k]);
      } else if (item.kind === "clip") {
        const leaves: Leaves = new Map();
        const put = (k: string, v: unknown) => v !== undefined && leaves.set(`${at}/${k}`, json(v));
        put("track", item.track_id);
        put("name", item.name);
        put("from", item.from_frame);
        put("duration", item.to_frame - item.from_frame + 1);
        put("component", item.component);
        put("enabled", item.enabled);
        if (!detailed) {
          if (item.enabled === undefined) this.leaves.delete(`${at}/enabled`);
          for (const [k, v] of leaves) this.leaves.set(k, v);
          continue;
        }
        for (const [k, v] of Object.entries(item.other ?? {})) put(k, v);
        for (const g of ["props", "transform"])
          for (const [k, v] of Object.entries(item[g] ?? {}))
            leavesOf(`${at}/${g}/${k}`, v, leaves);
        for (const m of item.modifiers ?? []) modifierLeaves(at, m, leaves);
        this.open = { at, leaves, text: "" };
        goOn();
      }
    }
  }
  /** Learns what this server wrote. */
  wrote(before: Leaves, after: Leaves) {
    for (const [k, v] of after) if (before.get(k) !== v) this.leaves.set(k, v);
    for (const k of before.keys()) if (!after.has(k)) this.leaves.delete(k);
    const holders = new Set([...before.keys()].map(holderOf));
    for (const k of after.keys()) if (!holders.has(holderOf(k))) this.whole.add(holderOf(k));
  }
}
const holderOf = (leaf: string) => (leaf[0] === "P" ? "P" : leaf.split("/").slice(0, 2).join("/"));

/** What an edit replaced that `k` doesn't know as it was. `strict`: what it was never told counts. */
function unknown(k: Knows, before: Leaves, after: Leaves, strict: boolean): string[] {
  const holders = new Set([...before.keys()].map(holderOf));
  return [
    ...[...before]
      .filter(([at, v]) => after.get(at) !== v && k.leaves.get(at) !== v)
      .map(([at, v]) => `${at} was ${v.slice(0, 40)}, known as ${k.leaves.get(at)?.slice(0, 40)}`),
    // put where something was that is gone now, or might have been
    ...[...after.keys()]
      .filter((at) => !before.has(at) && holders.has(holderOf(at)))
      .filter((at) => k.leaves.has(at) || (strict && !k.whole.has(holderOf(at))))
      .map((at) => `${at} is new, known as ${k.leaves.get(at)}`),
  ];
}

/** A repeatable random source (mulberry32). */
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return {
    int,
    chance: (p: number) => next() < p,
    of: <T>(all: readonly T[]) => all[int(all.length)] as T,
  };
}
type Random = ReturnType<typeof random>;

let made = 0;
/** Too long for one page, or for any: it comes in parts. */
const LONG = ["w ".repeat(9_000), "long ".repeat(12_000)];
/** `n`: clips on each track. */
const start = (n = 2, text: (i: number) => string = () => "one") => ({
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: "fit", background: "#101018" },
  assets: [{ id: "logo", type: "image", path: "assets/logo.png" }],
  markers: [
    { id: "mk1", name: "one", frame: 110 },
    { id: "mk2", frame: 30 },
  ],
  tracks: ["t1", "t2", "t3"].map((id) => ({
    id,
    name: id,
    kind: "visual",
    clips: Array.from({ length: n }, (_, i) => ({
      id: `${id}c${i}`,
      name: `${id}c${i}`,
      component: "Text",
      from: i * 100,
      duration: 40,
      props:
        i !== 1
          ? { text: text(i), size: 40 }
          : {
              text: "two",
              size: {
                keyframes: [
                  { id: `${id}k1`, frame: 100, value: 1 },
                  { id: `${id}k2`, frame: 120, value: 2, easing: "easeOutQuad" },
                ],
              },
            },
    })),
  })),
});

/** One random operation on `doc`. */
function anyCall(r: Random, doc: Any): Call {
  const clips = doc.tracks.flatMap((t: Any) => t.clips);
  const tracks = doc.tracks.map((t: Any) => t.id);
  if (clips.length < 3 || tracks.length < 2) {
    const id = `t${++made}`;
    return { type: "addTrack", payload: { track: { ...start().tracks[0], id, clips: [] } } };
  }
  const c = r.of(clips) as Any;
  const n = ++made;
  const keys = c.props.size?.keyframes ?? [];
  const call = (type: string, payload: object): Call => ({ type, payload });
  const marker = () => r.of([...(doc.markers ?? []), { id: "none" }]).id;
  return r.of<() => Call>([
    () =>
      call("setProp", {
        clip: c.id,
        path: ["props", "text"],
        value: r.chance(0.1) ? `${n}${r.of(LONG)}` : r.of(["x", `t${n}`]),
      }),
    () =>
      call("setProp", {
        clip: c.id,
        path: ["props", "color"],
        value: r.of(["#112233", "#445566"]),
      }),
    () => call("setProp", { clip: c.id, path: ["transform", "opacity"], value: r.of([0.5, 0.7]) }),
    () => call("setProp", { clip: c.id, path: ["props", "size"], value: 10 + r.int(3) }),
    () =>
      call("setKeyframe", {
        clip: c.id,
        path: ["props", "size"],
        frame: c.from + r.int(4) * 10,
        value: n,
      }),
    () =>
      call("removeKeyframe", {
        clip: c.id,
        path: ["props", "size"],
        keyframe: r.of([...keys, { id: "none" }]).id,
      }),
    () => call("moveClip", { clip: c.id, from: c.from + r.int(40) }),
    () => call("moveClip", { clip: c.id, track: r.of(tracks) }),
    () => call("moveClips", { clips: [c.id], by: 10 }),
    () =>
      call("trimClip", { clip: c.id, edge: r.of(["start", "end"]), frame: c.from + 5 + r.int(30) }),
    () => call("splitClip", { clip: c.id, at: c.from + 5 + r.int(20) }),
    () => call("removeClip", { clip: c.id }),
    () => call("setClipMeta", { clip: c.id, name: `n${r.int(4)}` }),
    () => call("setClipMeta", { clip: c.id, label: r.of(["red", "blue"]) }),
    () => call("addModifier", { clip: c.id, modifier: { id: `m${n}`, type: "Blur", props: {} } }),
    () =>
      call("addClip", {
        track: r.of(tracks),
        clip: { ...start().tracks[0]?.clips[0], id: `c${n}`, from: 300 + r.int(900) },
      }),
    () => call("removeTrack", { track: r.of(tracks) }),
    () => call("reorderTracks", { order: [...tracks].reverse() }),
    () => call("setTrackMeta", { track: r.of(tracks), name: `n${r.int(4)}` }),
    () => call("updateSettings", { fps: r.of([30, 60]) }),
    () => call("updateSettings", { width: r.of([100, 200, 300]) }),
    () =>
      call("setProjectPref", {
        id: r.of(["test.seen.a", "test.seen.b"]),
        ...(r.chance(0.7) ? { value: r.int(9) } : {}),
      }),
    () => call("addAsset", { asset: { id: `a${n}`, type: "image", path: `a${n}.png` } }),
    () => call("addMarker", { marker: { id: `mk${n}`, frame: r.int(400), name: `n${r.int(4)}` } }),
    () => call("moveMarker", { marker: marker(), frame: r.int(400) }),
    () => call("moveMarker", { marker: marker(), frame: r.int(400) }),
    () => call("setMarkerName", { marker: marker(), name: r.of([null, `n${r.int(4)}`]) }),
    () => call("removeMarker", { marker: marker() }),
    () => call("removeAsset", { asset: r.of(doc.assets as { id: string }[])?.id ?? "none" }),
    () =>
      call("setAssetPath", {
        asset: r.of(doc.assets as { id: string }[])?.id ?? "none",
        path: `p${r.int(4)}.png`,
      }),
  ])();
}

function anyFind(r: Random, doc: Any): FindInput {
  const clips = doc.tracks.flatMap((t: Any) => t.clips) as Any[];
  return r
    .of<() => FindInput>([
      () => ({}),
      () => ({ kind: r.of(["clip", "track", "asset", "marker", "component", "project"] as const) }),
      () => (clips.length ? { kind: "clip", item: r.of(clips).id } : {}),
      () => ({ kind: "track", item: r.of(doc.tracks as Any[]).id }),
      () => ({ track: r.of(doc.tracks as Any[]).id }),
      () => ({ from_frame: r.int(200), to_frame: 200 + r.int(400) }),
      () => (doc.markers?.length ? { near: r.of(doc.markers as Any[]).id } : {}),
      () => ({ changed_by_others: true }),
      () => ({
        changed_by_others: true,
        kind: r.of(["clip", "track", "marker", "project"] as const),
      }),
    ])
    .call(null);
}

/** A read id and what it stands for. */
interface Held {
  id: string;
  /** From the state its chain started at, and what it was shown since. */
  knows: Knows;
  /** Only what it was shown. */
  told: Knows;
  /** It must have been told: its chain started from nothing. */
  strict: boolean;
  rootless: boolean;
  server: number;
}

const READS = /^(conflict\.|read\.|arguments\.missing)/;

async function session(seed: number, stats: Record<string, number>): Promise<void> {
  const r = random(seed);
  room.is = seed % 2 === 0 ? 20 + r.int(300) : 0;
  const count = (k: string) => {
    stats[k] = (stats[k] ?? 0) + 1;
  };
  const dir = mkdtempSync(join(tmpdir(), "kinetic-model-"));
  const a = new McpAgent(dir);
  const otherDir = mkdtempSync(join(tmpdir(), "kinetic-model-other-"));
  const other = new McpAgent(otherDir);
  other.seen = a.seen;
  writeFileSync(join(otherDir, "project.json"), json(start()));
  const put = (text: string) => writeFileSync(join(dir, "project.json"), text);
  const many = r.chance(0.3);
  put(json(many ? start(40, () => (r.chance(0.1) ? r.of(LONG) : "one")) : start()));
  let server = 0;
  // of this server: what it found first, whether it was given an expired or a kept id
  let first: Any = null;
  /** `first`, with what this server wrote since: where a find without an id starts. */
  let base = new Knows();
  let doubted = false;
  let outside = false;
  /** Cursors of finds, whoever's. */
  const cursors: { cursor: string; server: number }[] = [];
  let held: Held[] = [];
  const states = new Map<string, Leaves>();
  const log: string[] = [];
  const fail = (what: string): never => {
    throw new Error(
      `seed ${seed}: ${what}\n${log.slice(-Number(process.env.KINETIC_SEEN_LOG ?? 14)).join("\n")}`,
    );
  };
  /** Another program's save; every state has a look of its own, so none comes back. */
  const user = () => {
    let text = a.text();
    for (let i = 0; i < 1 + r.int(2); i++) {
      const call = anyCall(r, JSON.parse(text));
      const done = applyBatchToText(text, [call], createOperationContext());
      if ("problem" in done) continue;
      text = done.text;
      log.push(`user ${json(call)}`);
    }
    const doc = JSON.parse(text);
    doc.settings.background = `#${(++made).toString(16).padStart(6, "0")}`;
    put(json(doc));
    outside = true;
  };
  const look = () => {
    if (first !== null) return;
    first = a.json();
    base = new Knows(flat(first));
  };
  const given = (from: { server: number } | undefined) => {
    if (from && from.server !== server) doubted = true;
  };
  /** A find, read to a random page or to the end; `alone`: the user saves nothing meanwhile. */
  const find = async (
    input: FindInput,
    from: Held | undefined,
    all: boolean,
    alone = false,
  ): Promise<Held> => {
    look();
    const known = from?.server === server;
    given(from);
    let h: Held = from
      ? {
          ...from,
          server,
          // an id that names a state was given when nothing was left to see: it starts there
          strict: known ? from.strict : !states.has(from.id.slice(3, 19)),
          rootless: known && from.rootless,
          told: known ? from.told : new Knows(),
        }
      : { id: "", knows: base.copy(), told: new Knows(), strict: false, rootless: true, server };
    const detailed = input.changed_by_others === true || input.response_format === "detailed";
    let isFirst = true;
    let page = await a.page(from ? { ...input, read_id: from.id } : input);
    for (;;) {
      const [knows, told] = [h.knows.copy(), h.told.copy()];
      knows.read(page, detailed, isFirst);
      told.read(page, detailed, isFirst);
      isFirst = false;
      h = { ...h, id: page.answer.read_id, knows, told };
      // nothing is left: a state it knows whole
      states.set(page.answer.read_id.slice(3, 19), flat(JSON.parse(page.bytes.toString())));
      held.push(h);
      const { more } = page.answer;
      if (more) cursors.push({ cursor: more.cursor, server });
      if (!more || (!all && r.chance(0.5))) break;
      if (!alone && r.chance(0.05)) user();
      count("pages");
      page = await a.page({ cursor: more.cursor });
    }
    states.delete("0".repeat(16));
    log.push(`find ${json(input)} from ${from?.id} gave ${h.id}${h.strict ? " strict" : ""}`);
    return h;
  };
  const edit = async (h: Held, calls: Call[], mustPass = false): Promise<void> =>
    judge(h, calls, await a.edit(h.id, calls), mustPass);
  /** Whether an edit that was `done` with `h` was right. */
  const judge = async (
    h: Held,
    calls: Call[],
    done: Awaited<ReturnType<typeof a.edit>>,
    mustPass = false,
  ): Promise<void> => {
    const code = done.ok ? "passed" : done.refusal.code;
    count(READS.test(code) ? code : done.ok ? (h.strict ? "passed strict" : "passed") : "other");
    log.push(`edit ${json(calls)} with ${h.id}: ${code}`);
    if (!done.ok) {
      if (!READS.test(code)) return;
      if (mustPass) fail(`the advice didn't help: ${json(done.refusal).slice(0, 900)}`);
      if (room.is === 0 && h.server === server && !outside && !doubted)
        fail(`refused in a session nobody else touched: ${json(done.refusal)}`);
      const next = await find(nextCall(done.refusal), h, true, true);
      return edit(next, calls, true);
    }
    const w = a.wrote;
    if (!w || !done.written) return;
    const [before, after] = [w.bytes, w.next].map((b) => JSON.parse(b.toString()));
    const [was, is] = [flat(before), flat(after)];
    const strict = h.strict || (h.rootless && doubted);
    const bad = unknown(h.knows, was, is, false);
    if (strict) bad.push(...unknown(h.told, was, is, true));
    if (bad.length > 0) fail(`replaced unseen: ${[...new Set(bad)].join("; ")}`);
    base.wrote(was, is);
    for (const x of held) {
      x.knows.wrote(was, is);
      x.told.wrote(was, is);
    }
  };
  try {
    for (let i = 0; i < STEPS; i++) {
      const roll = r.int(100);
      const mine = held.filter((h) => h.server === server);
      if (roll < 25) user();
      else if (roll < 55 || held.length === 0) {
        const from = r.chance(0.75) && held.length ? r.of(held.slice(-8)) : undefined;
        const detailed = r.chance(0.5) ? { response_format: "detailed" as const } : {};
        await find({ ...anyFind(r, a.json()), ...detailed }, from, r.chance(0.7));
      } else if (roll < 58) {
        const hard = r.chance(0.5);
        log.push(hard ? "restart, its revisions gone" : "restart");
        a.restart();
        other.seen = a.seen;
        server++;
        [first, doubted, outside] = [null, false, false];
        if (hard) {
          rmSync(join(dir, ".kinetic", "revisions"), { recursive: true, force: true });
          states.clear();
          user();
        }
      } else if (roll < 60) {
        look();
        doubted = true;
        await a.refused("nonsense", [anyCall(r, a.json())]);
        log.push("an edit with nonsense");
      } else if (roll < 64) {
        // a call refused for something else: what it gives counts all the same
        const from = r.chance(0.5) && held.length ? r.of(held) : undefined;
        const old = r.chance(0.7) && cursors.length ? r.of(cursors) : undefined;
        given(from);
        given(old);
        const cursor = old?.cursor.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
        const read = from ? { read_id: from.id } : {};
        const refusal = await a.ask({
          ...(cursor ? { cursor } : { from_frame: 5, to_frame: 1 }),
          ...read,
        });
        if (!isRefusal(refusal)) fail("a find that can't be done was answered");
        log.push(`refused find with ${from?.id}, ${cursor}`);
      } else if (roll < 66) {
        // an id of another project of this server: refused, and it says nothing of this one
        const id = await other.find();
        expect(await a.ask({ read_id: id })).toMatchObject({ code: "read.otherProject" });
        expect(await a.refused(id, [anyCall(r, a.json())])).toMatchObject({
          code: "read.otherProject",
        });
        log.push("another project's id");
      } else if (roll < 72 && mine.length > 0) {
        // an edit that arrives together with the next pages
        const h = r.of(mine.slice(-6));
        const calls = [anyCall(r, a.json())];
        const one = await a.page({
          ...anyFind(r, a.json()),
          response_format: "detailed",
          read_id: h.id,
        });
        const cursor = one.answer.more?.cursor;
        const [later, done] = await Promise.all([
          cursor ? a.pages({ cursor }) : [],
          a.edit(one.answer.read_id, calls),
        ]);
        let last = h;
        for (const page of [one, ...later]) {
          const [knows, told] = [last.knows.copy(), last.told.copy()];
          knows.read(page, true, page === one);
          told.read(page, true, page === one);
          last = { ...last, id: page.answer.read_id, knows, told };
          held.push(last);
          states.set(last.id.slice(3, 19), flat(JSON.parse(page.bytes.toString())));
        }
        states.delete("0".repeat(16));
        count("with pages");
        log.push(`with the pages of a find from ${h.id}:`);
        await judge(held.at(-1 - later.length) as Held, calls, done);
      } else {
        const calls = Array.from({ length: r.chance(0.8) ? 1 : 1 + r.int(8) }, () =>
          anyCall(r, a.json()),
        );
        const h = r.chance(0.9) && mine.length ? r.of(mine.slice(-6)) : r.of(held.slice(-8));
        look();
        given(h);
        await edit(h, calls);
      }
    }
  } finally {
    held = [];
    for (const d of [dir, otherDir]) rmSync(d, { recursive: true, force: true });
  }
}

it(
  `replaces nothing its agent hasn't seen, and every refusal leads on (${RUNS} random sessions)`,
  async () => {
    const stats: Record<string, number> = {};
    const failed: string[] = [];
    for (let seed = FIRST; seed < FIRST + RUNS; seed++)
      await session(seed, stats).catch((e: Error) => failed.push(e.message));
    if (process.env.KINETIC_SEEN_STATS) writeFileSync(process.env.KINETIC_SEEN_STATS, json(stats));
    expect(failed.slice(0, 3).join("\n\n")).toBe("");
    for (const k of [
      "passed",
      "passed strict",
      "read.refresh",
      "read.expired",
      "conflict.changedSince",
    ])
      expect(stats[k] ?? 0, k).toBeGreaterThan(RUNS / 10);
  },
  60_000 + RUNS * 5_000,
);
