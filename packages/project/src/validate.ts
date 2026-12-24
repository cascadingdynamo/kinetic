import {
  BUILTIN_COMPONENTS,
  isKeyframed,
  joined,
  KEYFRAME_KEYS,
  KEYFRAMES_KEYS,
  type ModifierRegistry,
  noAssetSet,
  type PropDef,
  p,
  projectLength,
  propValueSchema,
  quoted,
  type Sentence,
  say,
  TRANSFORM_KEYS,
  zodSays,
} from "@kinetic/engine";
import type { z } from "zod";
import { assetUses } from "./asset-uses.js";
import { hiddenCuts } from "./hidden-cuts.js";
import { eachKeyframeId } from "./keyframe-ids.js";
import { migrate } from "./migrate.js";
import { MUTED_CLIP_GONE } from "./muted.js";
import { firstPlaces, hasErrors, type Problem, type ProblemCode } from "./problems.js";
import {
  CURRENT_SCHEMA_VERSION,
  type Modifier,
  type Project,
  projectSchema,
  type VisualClip,
} from "./schema.js";

type Path = (string | number)[];

const toPath = (path: readonly PropertyKey[]): Path =>
  path.map((s) => (typeof s === "number" ? s : String(s)));

const numberAnimatable = propValueSchema(p.number());

type Components = ReadonlyMap<string, { props: Record<string, PropDef> }>;

/** Two valid frame fields can add up to an unsafe fitted end. Empty projects end at zero. */
export function checkedProjectLength(project: unknown): number | Sentence {
  const length = projectLength(project);
  return Number.isSafeInteger(length) && length >= 0
    ? length
    : say`The project ends outside the supported frame range. Shorten the final clip in project.json.`;
}

/**
 * `components`: each component's declared props (a `ComponentRegistry`, or the operations' table).
 *
 * A file with schema errors doesn't load (`project` is null), but the rules pass still runs on
 * every part that parses (review r3 I1, R-m2): `salvage` gives each broken member a stand-in (a
 * clip with a bad start, a track with a bad name are still checked), leaves out only an item whose
 * identity is broken, and the problems found there are added at their places in the file. A
 * schemaVersion that isn't a version is read as the current one. So one bad value can't hide a
 * new rule error elsewhere (main's "adds no new error" check compares these lists).
 */
export function validateProject(
  json: unknown,
  components: Components,
  modifiers: ModifierRegistry,
  file?: string,
): { project: Project | null; problems: Problem[] } {
  const first = validateOnce(json, components, modifiers, file);
  if (first.project !== null) return first;
  // a schemaVersion that isn't a version at all (not a whole number, or below 1): the rest is read
  // as the current format, so its rules still run (review r3 R-m2); a newer one stays unread
  const versionless = first.issues === undefined && unversioned(json);
  const again = versionless
    ? validateOnce(
        { ...(json as Json), schemaVersion: CURRENT_SCHEMA_VERSION },
        components,
        modifiers,
        file,
      )
    : first;
  if (again.project !== null) return withRules(first, again.problems);
  if (again.issues === undefined) return first;
  // each broken member gets a stand-in, so the rest of its clip or track is checked; where that
  // still doesn't parse, each broken clip, asset or track is left out whole (the first way)
  for (const fine of [true, false]) {
    const part = salvage(again.parsedFrom, again.issues, fine);
    if (part === null) continue;
    const second = validateOnce(part.json, components, modifiers, file, part.places);
    if (second.project === null) continue;
    const more = second.problems
      .filter((x) => !part.standsIn(x))
      .map((x) => ({ ...x, path: part.placeInFile(x.path) }));
    return withRules(first, [...again.problems, ...more]);
  }
  return versionless ? withRules(first, again.problems) : first;
}

type Json = Record<string, unknown>;

/** Whether `json`'s schemaVersion isn't a version at all (`migrate` refuses it). */
function unversioned(json: unknown): boolean {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return false;
  const v = (json as Json).schemaVersion;
  return typeof v !== "number" || !Number.isInteger(v) || v < 1;
}

/** `first`'s problems, then each of `more` it doesn't have (each once). */
function withRules(
  first: { problems: Problem[] },
  more: readonly Problem[],
): { project: null; problems: Problem[] } {
  const seen = new Set(first.problems.map((x) => JSON.stringify(x)));
  const added = more.filter((x) => {
    const k = JSON.stringify(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { project: null, problems: [...first.problems, ...added] };
}

/** A setting's stand-in while its own value is broken: valid, and no rule reads it as a fault. */
const STAND_IN: Record<string, unknown> = {
  width: 2,
  height: 2,
  fps: 30,
  durationFrames: "fit",
  background: "#000000",
};

/** What says what an item is: broken, the item is left out whole (its rules depend on it). */
const TRACK_IDENTITY = new Set(["kind", "clips"]);
const CLIP_IDENTITY = new Set(["component", "asset"]);

const isJson = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * `json` (the migrated file) made to parse for the rules pass, from its schema `issues`. Fine
 * (review r3 R-m2): a broken member gets a stand-in and the rest of its item is still checked.
 * A clip's start or length is put at the nearest valid frame (a start before the video at 0, its
 * end kept), or past the track's last clip when it isn't a number at all (its overlap and range
 * rules are then skipped: `standsIn`); a broken id gets one no other item has; a track's name
 * becomes empty; a broken prop, transform key or modifier is left out; any other member goes. A
 * clip whose component or sound, or a track whose kind or clip list, is broken is left out whole.
 * Not fine (the first way, when the fine part still doesn't parse): each clip, asset or track an
 * issue is in is left out whole. Either way a broken setting gets its stand-in (an unknown one
 * goes), an asset with an issue is left out, and another top-level member goes when the schema
 * allows it to be absent. `placeInFile` maps a path in the part back to the file's. Null when the
 * part can't be made (the document, its tracks or assets list itself is broken).
 */
function salvage(
  json: unknown,
  issues: readonly { path: readonly PropertyKey[] }[],
  fine: boolean,
): {
  json: Json;
  places: ReadonlyMap<string, Sentence>;
  placeInFile: (path: Path) => Path;
  standsIn: (p: Problem) => boolean;
} | null {
  if (!isJson(json)) return null;
  const doc: Json = { ...json };
  const dropTracks = new Set<number>();
  const dropClips = new Map<number, Set<number>>();
  const dropAssets = new Set<number>();
  /** Fine: the broken members of each track (by its place in the file) and of each clip. */
  const trackFix = new Map<number, Set<string>>();
  const clipFix = new Map<string, { member: string; inside: PropertyKey | undefined }[]>();
  const settings = new Set<string>();
  let wholeSettings = false;
  const dropClip = (ti: number, ci: number) => {
    const set = dropClips.get(ti) ?? new Set<number>();
    set.add(ci);
    dropClips.set(ti, set);
  };
  for (const { path } of issues) {
    const [top, a, b, c, d, e] = path;
    if (typeof top !== "string") return null;
    if (top === "schemaVersion") doc.schemaVersion = CURRENT_SCHEMA_VERSION;
    else if (top === "tracks" || top === "assets") {
      if (typeof a !== "number") return null;
      if (top === "assets") dropAssets.add(a);
      else if (b === "clips" && typeof c === "number") {
        if (!fine || typeof d !== "string" || CLIP_IDENTITY.has(d)) dropClip(a, c);
        else {
          const k = `${a}/${c}`;
          clipFix.set(k, [...(clipFix.get(k) ?? []), { member: d, inside: e }]);
        }
      } else if (!fine || typeof b !== "string" || TRACK_IDENTITY.has(b)) dropTracks.add(a);
      else trackFix.set(a, (trackFix.get(a) ?? new Set<string>()).add(b));
    } else if (top === "settings") {
      if (typeof a === "string") settings.add(a);
      else wholeSettings = true;
    } else delete doc[top];
  }
  const s = doc.settings;
  if (wholeSettings || !isJson(s)) doc.settings = { ...STAND_IN };
  else {
    const fixed: Json = { ...s };
    for (const k of settings)
      if (Object.hasOwn(STAND_IN, k)) fixed[k] = STAND_IN[k];
      else delete fixed[k];
    doc.settings = fixed;
  }
  if (!Array.isArray(doc.tracks) || !Array.isArray(doc.assets)) return null;
  // Temporary ids support comparisons inside validation only. Reserve even the ids of
  // muted clips, so a missing clip never appears to exist because of a stand-in.
  const places = new Map<string, Sentence>();
  const reserved = new Set<unknown>();
  for (const t of doc.tracks)
    if (isJson(t)) {
      reserved.add(t.id);
      if (Array.isArray(t.clips)) for (const c of t.clips) if (isJson(c)) reserved.add(c.id);
    }
  for (const a of doc.assets) if (isJson(a)) reserved.add(a.id);
  if (Array.isArray(doc.markers)) for (const m of doc.markers) if (isJson(m)) reserved.add(m.id);
  if (isJson(doc.checks) && Array.isArray(doc.checks.muted))
    for (const m of doc.checks.muted) if (isJson(m)) reserved.add(m.clip);
  const standIn = (ti: number, ci?: number) => {
    let id = ci === undefined ? `\u0000track ${ti}` : `\u0000clip ${ti} ${ci}`;
    while (reserved.has(id)) id += "_";
    places.set(id, ci === undefined ? say`track ${ti + 1}` : say`Track ${ti + 1}, clip ${ci + 1}`);
    return id;
  };
  const trackAt: number[] = [];
  const clipAt: number[][] = [];
  /** Kept modifiers of a fixed clip, by its place in the file (`ti/ci`): their file indexes. */
  const modifierAt = new Map<string, number[]>();
  /** Clips put past their track's last clip (`ti/ci` in the file): their timing isn't known. */
  const placed = new Set<string>();
  doc.tracks = doc.tracks.flatMap((t, ti) => {
    if (dropTracks.has(ti) || !isJson(t)) return [];
    const drop = dropClips.get(ti);
    const track: Json = { ...t };
    for (const m of trackFix.get(ti) ?? []) {
      if (m === "id") track.id = standIn(ti);
      else if (m === "name") track.name = "";
      else delete track[m];
    }
    const clips = Array.isArray(track.clips) ? track.clips : [];
    const kept: number[] = [];
    const out: unknown[] = [];
    const late: Json[] = [];
    clips.forEach((c, ci) => {
      if (drop?.has(ci)) return;
      const fixes = clipFix.get(`${ti}/${ci}`);
      let clip = c;
      if (fixes && isJson(c)) {
        const fixed = fixClip(c, fixes, () => standIn(ti, ci));
        clip = fixed.clip;
        if (fixed.modifiersKept) modifierAt.set(`${ti}/${ci}`, fixed.modifiersKept);
        if (fixed.placeLate) {
          placed.add(`${ti}/${ci}`);
          late.push(fixed.clip);
        }
      }
      kept.push(ci);
      out.push(clip);
    });
    // a start that isn't a number: past every other clip of the track, so it meets none
    const end = Math.max(
      0,
      ...out.map((c) =>
        isJson(c) && whole(c.from) && whole(c.duration) ? c.from + c.duration : 0,
      ),
    );
    for (const c of late) c.from = end;
    trackAt.push(ti);
    clipAt.push(kept);
    return [{ ...track, clips: out }];
  });
  const assetAt: number[] = [];
  doc.assets = doc.assets.filter((_a, ai) => {
    if (dropAssets.has(ai)) return false;
    assetAt.push(ai);
    return true;
  });
  const clipInFile = (path: Path): { ti: number; ci: number } | null => {
    const [top, a, b, c] = path;
    if (top !== "tracks" || typeof a !== "number" || b !== "clips" || typeof c !== "number")
      return null;
    return { ti: trackAt[a] ?? a, ci: clipAt[a]?.[c] ?? c };
  };
  const placeInFile = (path: Path): Path => {
    const [top, a] = path;
    if (top === "assets" && typeof a === "number")
      return ["assets", assetAt[a] ?? a, ...path.slice(2)];
    if (top !== "tracks" || typeof a !== "number") return path;
    const at = clipInFile(path);
    if (at === null) return ["tracks", trackAt[a] ?? a, ...path.slice(2)];
    const rest = path.slice(4);
    const mods = modifierAt.get(`${at.ti}/${at.ci}`);
    if (mods && rest[0] === "modifiers" && typeof rest[1] === "number")
      return [
        "tracks",
        at.ti,
        "clips",
        at.ci,
        "modifiers",
        mods[rest[1]] ?? rest[1],
        ...rest.slice(2),
      ];
    return ["tracks", at.ti, "clips", at.ci, ...rest];
  };
  // a clip put past the others: its overlap and range rules would judge a stand-in, not the file
  const standsIn = (p: Problem): boolean => {
    if (p.code !== "clip-overlap" && p.code !== "clip-out-of-range") return false;
    const at = clipInFile(p.path);
    return at !== null && placed.has(`${at.ti}/${at.ci}`);
  };
  return { json: doc, places, placeInFile, standsIn };
}

/** A clip's members fixed as `salvage` (fine) says; `standIn` makes a stand-in id no item has. */
function fixClip(
  c: Json,
  fixes: readonly { member: string; inside: PropertyKey | undefined }[],
  standIn: () => string,
): { clip: Json; placeLate: boolean; modifiersKept?: number[] } {
  const clip: Json = { ...c };
  let placeLate = false;
  const dropMods = new Set<number>();
  for (const { member, inside } of fixes) {
    if (member === "id") clip.id = standIn();
    else if (member === "from") {
      if (!whole(c.from)) {
        placeLate = true;
        clip.from = 0;
      } else {
        // the nearest valid start, the end kept where it was (at least 1 frame on)
        const from = Math.max(0, Math.round(c.from));
        clip.from = from;
        if (whole(c.duration)) clip.duration = Math.max(1, Math.round(c.from + c.duration) - from);
      }
    } else if (member === "duration")
      clip.duration = whole(c.duration) ? Math.max(1, Math.round(c.duration)) : 1;
    else if ((member === "props" || member === "transform") && inside !== undefined) {
      const held = clip[member];
      if (isJson(held)) {
        const rest = { ...held };
        delete rest[String(inside)];
        clip[member] = rest;
      }
    } else if (member === "props") clip.props = {};
    else if (member === "modifiers" && typeof inside === "number") dropMods.add(inside);
    else delete clip[member];
  }
  if (dropMods.size === 0 || !Array.isArray(clip.modifiers)) return { clip, placeLate };
  const modifiersKept: number[] = [];
  clip.modifiers = clip.modifiers.filter((_m, mi) => {
    if (dropMods.has(mi)) return false;
    modifiersKept.push(mi);
    return true;
  });
  return { clip, placeLate, modifiersKept };
}

/** One validation: the schema, then (when it parses) the rules pass. */
function validateOnce(
  json: unknown,
  components: Components,
  modifiers: ModifierRegistry,
  file?: string,
  places?: ReadonlyMap<string, Sentence>,
): {
  project: Project | null;
  problems: Problem[];
  /** The schema's issues, when it didn't parse (and the migrated document they are in). */
  issues?: readonly { path: readonly PropertyKey[] }[];
  parsedFrom?: unknown;
} {
  const problems: Problem[] = [];
  const add = (
    severity: Problem["severity"],
    code: ProblemCode,
    text: Sentence | ((place: Sentence | undefined) => Sentence),
    path: Path,
    clipId?: string,
    at?: Problem["places"],
  ): void => {
    const place = clipId !== undefined ? places?.get(clipId) : undefined;
    const message =
      typeof text === "function" ? text(place) : place ? say`${place}. ${text}` : text;
    const pr: Problem = { severity, code, message, path };
    if (clipId !== undefined && !place) pr.clipId = clipId;
    if (file !== undefined) pr.file = file;
    if (at !== undefined) pr.places = at;
    problems.push(pr);
  };

  const migrated = migrate(json);
  if ("problem" in migrated) {
    return { project: null, problems: [file ? { ...migrated.problem, file } : migrated.problem] };
  }

  for (const pr of migrated.problems) problems.push(file ? { ...pr, file } : pr);

  const parsed = projectSchema.safeParse(migrated.json);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      add("error", "schema", zodSays(issue), toPath(issue.path));
    }
    return { project: null, problems, issues: parsed.error.issues, parsedFrom: migrated.json };
  }
  const project = parsed.data as unknown as Project;

  // Prefs are validated loosely (ADR 0009): an object of anything, kept as read (an own
  // "__proto__" key included). Anything else is ignored, so every project pref uses its default,
  // and setProjectPref refuses to write until the user fixes it; the file is never changed here.
  const prefs: unknown = (project as { prefs?: unknown }).prefs;
  if (
    prefs !== undefined &&
    (typeof prefs !== "object" || prefs === null || Array.isArray(prefs))
  ) {
    add(
      "warning",
      "invalid-prefs",
      say`"prefs" isn't an object, so project settings use their defaults and can't be saved. Change it to an object, such as {}.`,
      ["prefs"],
    );
    delete project.prefs;
  }

  // Rules pass: ids.
  const seen = new Set<string>();
  const checkId = (idv: string, path: Path, clipId?: string): void => {
    if (seen.has(idv)) add("error", "duplicate-id", say`Duplicate id ${quoted(idv)}`, path, clipId);
    seen.add(idv);
  };
  project.assets.forEach((a, i) => {
    checkId(a.id, ["assets", i, "id"]);
  });
  const assetById = new Map(project.assets.map((a) => [a.id, a]));
  // Keyframe ids are unique in the whole project (selection and edits name a keyframe by id).
  const keyframeIds = new Set<string>();
  const groups = new Map<string, { path: Path; clipId: string }[]>();
  const clipIds = new Set<string>();
  // only a set length can end before a clip (one that matches the final clip never does)
  const { durationFrames } = project.settings;
  const setLength = typeof durationFrames === "number" ? durationFrames : undefined;

  // H.264 export needs even sizes; the preview still works, so this is only a warning.
  for (const key of ["width", "height"] as const) {
    const v = project.settings[key];
    if (v % 2 !== 0) {
      add(
        "warning",
        "odd-size",
        say`Export needs an even width and height. Change ${v} to ${v > 1 ? say`${v - 1} or ${v + 1}` : v + 1}.`,
        ["settings", key],
      );
    }
  }

  project.tracks.forEach((t, ti) => {
    checkId(t.id, ["tracks", ti, "id"]);
    t.clips.forEach((c, ci) => {
      checkId(c.id, ["tracks", ti, "clips", ci, "id"], c.id);
      clipIds.add(c.id);
      if (c.group !== undefined) {
        const members = groups.get(c.group) ?? [];
        members.push({ path: ["tracks", ti, "clips", ci, "group"], clipId: c.id });
        groups.set(c.group, members);
      }
    });

    // Overlap: walk clips by start frame, flag any that starts before the previous one ends.
    const byStart = t.clips
      .map((c, ci) => ({ c, ci }))
      .sort((a, b) => a.c.from - b.c.from || a.ci - b.ci);
    let prevEnd = Number.NEGATIVE_INFINITY;
    for (const { c, ci } of byStart) {
      if (c.from < prevEnd) {
        add(
          "error",
          "clip-overlap",
          (place) =>
            place
              ? say`${place} overlaps an earlier clip`
              : say`Clip ${quoted(c.id)} overlaps an earlier clip on ${places?.get(t.id) ?? say`track ${quoted(t.id)}`}`,
          ["tracks", ti, "clips", ci],
          c.id,
        );
      }
      prevEnd = Math.max(prevEnd, c.from + c.duration);
    }

    t.clips.forEach((c, ci) => {
      const cp: Path = ["tracks", ti, "clips", ci];
      if (setLength !== undefined && c.from + c.duration > setLength) {
        add(
          "warning",
          "clip-out-of-range",
          (place) =>
            say`${place ?? say`Clip ${quoted(c.id)}`} ends at frame ${c.from + c.duration}, past the project end (${setLength})`,
          cp,
          c.id,
        );
      }
      if (t.kind === "audio") {
        const ac = c as { asset: string };
        const asset = assetById.get(ac.asset);
        if (!asset)
          add(
            "error",
            "unknown-asset",
            (place) =>
              say`${place ?? say`Audio clip ${quoted(c.id)}`} uses unknown asset ${quoted(ac.asset)}`,
            [...cp, "asset"],
            c.id,
          );
        else if (asset.type !== "audio")
          add(
            "error",
            "asset-kind-mismatch",
            say`Asset ${quoted(asset.id)} is ${asset.type}, not audio`,
            [...cp, "asset"],
            c.id,
          );
        return;
      }
      const vc = c as {
        component: string;
        props: Record<string, unknown>;
        transform?: Record<string, unknown>;
        modifiers?: Modifier[];
      };
      checkKeyframeIds(vc, cp, c.id);
      checkTransform(vc.transform, [...cp, "transform"], c.id);
      checkProps(vc, cp, c.id);
      checkModifiers(vc.modifiers, [...cp, "modifiers"], c.id);
      const cuts = hiddenCuts(c as VisualClip, project.settings.fps);
      if (cuts.length > 0)
        add(
          "suggestion",
          "hidden-cuts",
          (place) =>
            say`${place ?? say`Clip ${quoted(c.name ?? c.id)}`} seems to hide ${cuts.length} cuts: several of its values jump at once at ${firstPlaces(cuts.map((f) => say`frame ${f}`))}. Give each shot its own clip, so it can be made longer, moved or swapped`,
          cp,
          c.id,
          cuts.map((f) => ({ what: `frame ${f}` })),
        );
    });
  });

  project.markers?.forEach((m, i) => {
    checkId(m.id, ["markers", i, "id"]);
  });

  for (const [group, members] of groups) {
    const [only] = members;
    if (members.length === 1 && only) {
      add(
        "warning",
        "group-single-clip",
        say`Group ${quoted(group)} has only this clip. Give another clip the same group, or remove it.`,
        only.path,
        only.clipId,
      );
    }
  }

  // muted checks whose clip is gone (a hand edit; removing a clip takes its entries out): one
  // warning per clip, about that clip, whose Unmute takes them out (`goneClipTargets`)
  const goneMutes = new Map<string, { checks: string[]; at: number }>();
  project.checks?.muted?.forEach((m, i) => {
    if (clipIds.has(m.clip)) return;
    const g = goneMutes.get(m.clip) ?? { checks: [], at: i };
    g.checks.push(m.check);
    goneMutes.set(m.clip, g);
  });
  for (const [clip, g] of goneMutes) {
    const what =
      g.checks.length === 1
        ? say`Muted check ${quoted(g.checks[0])} is`
        : say`Muted checks ${joined(g.checks.map(quoted), ", ")} are`;
    add(
      "warning",
      MUTED_CLIP_GONE,
      say`${what} for clip ${quoted(clip)}, which is not in the project`,
      ["checks", "muted", g.at, "clip"],
      clip,
    );
  }

  /**
   * Format v2: every keyframe has an id (a non-empty string) that no other keyframe in the project
   * has. This is the one place ids are checked (the value schemas accept any id, and don't cover
   * every value); the keys are found by the walk the operations' id rule uses too
   * (`eachKeyframeId`), so both count the same ids.
   */
  function checkKeyframeIds(clip: Record<string, unknown>, cp: Path, clipId: string): void {
    eachKeyframeId(clip, (kid, rel) => {
      const idPath = [...cp, ...rel];
      if (kid === undefined) {
        add("error", "invalid-prop", say`Keyframe has no "id"`, idPath, clipId);
      } else if (typeof kid !== "string" || kid === "") {
        add(
          "error",
          "invalid-prop",
          say`A keyframe "id" must be a non-empty string`,
          idPath,
          clipId,
        );
      } else {
        if (keyframeIds.has(kid))
          add("error", "duplicate-id", say`Duplicate keyframe id ${quoted(kid)}`, idPath, clipId);
        keyframeIds.add(kid);
      }
    });
  }

  /** The keyframe rule the value schema can't see: frames strictly increase. */
  function checkKeyframes(value: unknown, path: Path, clipId: string): void {
    if (!isKeyframed(value)) return;
    const kfs = (value as { keyframes: unknown[] }).keyframes;
    let prev = Number.NEGATIVE_INFINITY;
    kfs.forEach((kf, i) => {
      const frame = (kf as { frame?: unknown } | null)?.frame;
      if (typeof frame !== "number") return;
      if (frame <= prev) {
        add(
          "error",
          "keyframes-unordered",
          say`Keyframe frames must be strictly increasing (frame ${frame} follows ${prev})`,
          [...path, "keyframes", i],
          clipId,
        );
      }
      prev = Math.max(prev, frame);
    });
  }

  function reportZod(err: z.ZodError, base: Path, clipId: string, keyframed = false): void {
    // When the value is keyframed, explain the keyframes branch (the union's second member).
    const emit = (issue: z.core.$ZodIssue, inKeyframes: boolean): void => {
      const ip = [...base, ...toPath(issue.path)];
      if (issue.code === "invalid_union" && keyframed && issue.errors[1]) {
        for (const sub of issue.errors[1]) emit(sub, true);
        return;
      }
      if (issue.code === "unrecognized_keys") {
        // A typo inside a keyframe or next to `keyframes` silently changes the animation: error.
        // Leftover keys anywhere else (inside object values) are only warnings.
        const wrapper = inKeyframes && issue.path.length === 0;
        const keyframe = inKeyframes && issue.path.length === 2 && issue.path[0] === "keyframes";
        for (const key of issue.keys) {
          if (wrapper) {
            const msg = say`Unknown key ${quoted(key)} next to "keyframes"${didYouMean(key, KEYFRAMES_KEYS)}`;
            add("error", "invalid-prop", msg, [...ip, key], clipId);
          } else if (keyframe) {
            const msg = say`Unknown keyframe key ${quoted(key)}${didYouMean(key, KEYFRAME_KEYS)}`;
            add("error", "invalid-prop", msg, [...ip, key], clipId);
          } else {
            add("warning", "unknown-prop", say`Unknown key ${quoted(key)}`, [...ip, key], clipId);
          }
        }
        return;
      }
      let message = zodSays(issue);
      if (issue.code === "invalid_union") {
        const first = issue.errors[0]?.[0];
        if (first) message = zodSays(first);
      }
      add("error", "invalid-prop", message, ip, clipId);
    };
    for (const issue of err.issues) emit(issue, keyframed);
  }

  function checkTransform(
    tr: Record<string, unknown> | undefined,
    base: Path,
    clipId: string,
  ): void {
    if (!tr) return;
    for (const [key, value] of Object.entries(tr)) {
      const path = [...base, key];
      if (!(TRANSFORM_KEYS as readonly string[]).includes(key)) {
        add("warning", "unknown-prop", say`Unknown transform key ${quoted(key)}`, path, clipId);
        continue;
      }
      const r = numberAnimatable.safeParse(value);
      if (!r.success) reportZod(r.error, path, clipId, isKeyframed(value));
      checkKeyframes(value, path, clipId);
    }
  }

  function checkModifiers(mods: Modifier[] | undefined, base: Path, clipId: string): void {
    if (!mods) return;
    const ids = new Set<string>();
    mods.forEach((m, i) => {
      const mp = [...base, i];
      if (ids.has(m.id))
        add(
          "error",
          "duplicate-id",
          say`Duplicate modifier id ${quoted(m.id)} in this clip`,
          [...mp, "id"],
          clipId,
        );
      ids.add(m.id);
      for (const [key, value] of Object.entries(m.props))
        checkKeyframes(value, [...mp, "props", key], clipId);
      const def = modifiers.get(m.type);
      if (!def) {
        add(
          "error",
          "unknown-modifier",
          say`Unknown modifier ${quoted(m.type)}`,
          [...mp, "type"],
          clipId,
        );
        return;
      }
      checkValues(m.type, def.props, m.props, [...mp, "props"], clipId);
    });
  }

  function checkProps(
    c: { component: string; props: Record<string, unknown> },
    cp: Path,
    clipId: string,
  ): void {
    for (const [key, value] of Object.entries(c.props))
      checkKeyframes(value, [...cp, "props", key], clipId);
    const def = components.get(c.component);
    if (!def) {
      add(
        "error",
        "unknown-component",
        say`Unknown component ${quoted(c.component)}`,
        [...cp, "component"],
        clipId,
      );
      return;
    }
    checkValues(c.component, def.props, c.props, [...cp, "props"], clipId);
    // a built-in can't draw without its asset; a project's own component may, so only drawing tells
    if (BUILTIN_COMPONENTS.get(c.component) !== def) return;
    for (const [key, pd] of Object.entries(def.props)) {
      if (pd.kind !== "asset") continue;
      const value = Object.hasOwn(c.props, key) ? c.props[key] : pd.default;
      const held = isKeyframed(value)
        ? (value as { keyframes: ({ value?: unknown } | null)[] }).keyframes.map((k) => k?.value)
        : [value];
      // a warning: such a clip could always be added, and an edit may not add an error
      if (held.includes(""))
        add(
          "warning",
          "asset-not-set",
          noAssetSet(pd.meta.assetKind ?? "asset", key),
          [...cp, "props", key],
          clipId,
        );
    }
  }

  /** Checks `values` against `defs` (a component's or a modifier's props, named `owner`). */
  function checkValues(
    owner: string,
    defs: Record<string, PropDef>,
    values: Record<string, unknown>,
    base: Path,
    clipId: string,
  ): void {
    for (const [key, value] of Object.entries(values)) {
      const path = [...base, key];
      const pd: PropDef | undefined = Object.hasOwn(defs, key) ? defs[key] : undefined;
      if (!pd) {
        add(
          "warning",
          "unknown-prop",
          say`${quoted(owner)} has no prop ${quoted(key)}`,
          path,
          clipId,
        );
        continue;
      }
      const r = propValueSchema(pd).safeParse(value);
      if (!r.success) {
        reportZod(r.error, path, clipId, isKeyframed(value));
        continue;
      }
      for (const use of assetUses(pd, value, path)) {
        const asset = assetById.get(use.id);
        const want = use.def.meta.assetKind;
        if (!asset)
          add("error", "unknown-asset", say`Unknown asset ${quoted(use.id)}`, use.path, clipId);
        else if (want && asset.type !== want)
          add(
            "error",
            "asset-kind-mismatch",
            say`Asset ${quoted(use.id)} is ${asset.type}, expected ${want}`,
            use.path,
            clipId,
          );
      }
    }
  }

  // Stand-ins only help find other errors. Their synthetic positions are never played.
  if (!places) {
    const length = checkedProjectLength(project);
    if (typeof length !== "number") {
      add("error", "schema", length, ["tracks"]);
      return { project: null, problems };
    }
  }
  return { project, problems };
}

/** ` (did you mean "x"?)` for the closest allowed key within 2 edits (or sharing its first 3 letters), else "". */
function didYouMean(key: string, allowed: readonly string[]): Sentence {
  let best: string | undefined;
  let bestDistance = 3;
  for (const a of allowed) {
    const sharesStart = key.length >= 3 && a.startsWith(key.slice(0, 3));
    const d = Math.min(editDistance(key, a), sharesStart ? 2 : 3);
    if (d < bestDistance) {
      best = a;
      bestDistance = d;
    }
  }
  return best === undefined ? say`` : say` (did you mean ${quoted(best)}?)`;
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = row;
  }
  return prev[b.length] ?? 0;
}

export { hasErrors };
