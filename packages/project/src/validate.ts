import {
  isKeyframed,
  KEYFRAME_KEYS,
  KEYFRAMES_KEYS,
  type ModifierRegistry,
  type PropDef,
  p,
  propValueSchema,
  TRANSFORM_KEYS,
} from "@kinetic/engine";
import type { z } from "zod";
import { assetUses } from "./asset-uses.js";
import { eachKeyframeId } from "./keyframe-ids.js";
import { migrate } from "./migrate.js";
import { hasErrors, type Problem, type ProblemCode } from "./problems.js";
import { type Modifier, type Project, projectSchema } from "./schema.js";

type Path = (string | number)[];

const toPath = (path: readonly PropertyKey[]): Path =>
  path.map((s) => (typeof s === "number" ? s : String(s)));

const numberAnimatable = propValueSchema(p.number());

type Components = ReadonlyMap<string, { props: Record<string, PropDef> }>;

/**
 * `components`: each component's declared props (a `ComponentRegistry`, or the operations' table).
 *
 * A file with schema errors doesn't load (`project` is null), but the rules pass still runs on the
 * parts that parse (review r3 I1): `salvage` leaves each broken clip, asset or track out and gives
 * a broken setting a stand-in, and the problems found there are added at their places in the
 * file. So one bad value can't hide a new rule error elsewhere (main's "adds no new error" check
 * compares these lists).
 */
export function validateProject(
  json: unknown,
  components: Components,
  modifiers: ModifierRegistry,
  file?: string,
): { project: Project | null; problems: Problem[] } {
  const first = validateOnce(json, components, modifiers, file);
  if (first.project !== null || first.issues === undefined) return first;
  const part = salvage(first.parsedFrom, first.issues);
  if (part === null) return first;
  const second = validateOnce(part.json, components, modifiers, file);
  if (second.project === null) return first;
  const seen = new Set(first.problems.map((x) => JSON.stringify(x)));
  const more = second.problems
    .map((x) => ({ ...x, path: part.placeInFile(x.path) }))
    .filter((x) => !seen.has(JSON.stringify(x)));
  return { project: null, problems: [...first.problems, ...more] };
}

/** A setting's stand-in while its own value is broken: valid, and no rule reads it as a fault. */
const STAND_IN: Record<string, unknown> = {
  width: 2,
  height: 2,
  fps: 30,
  durationFrames: "fit",
  background: "#000000",
};

/**
 * `json` (the migrated file) without the members its schema `issues` are in, for the rules pass:
 * a clip, an asset or a track with an issue is left out whole, a broken setting gets its stand-in
 * (an unknown one goes), and another top-level member goes when the schema allows it to be absent.
 * `placeInFile` maps a path in the part back to the file's. Null when the part can't be made (the
 * document, its version, its tracks or assets list itself is broken).
 */
function salvage(
  json: unknown,
  issues: readonly { path: readonly PropertyKey[] }[],
): { json: Record<string, unknown>; placeInFile: (path: Path) => Path } | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const doc = { ...(json as Record<string, unknown>) };
  const dropTracks = new Set<number>();
  const dropClips = new Map<number, Set<number>>();
  const dropAssets = new Set<number>();
  const settings = new Set<string>();
  let wholeSettings = false;
  for (const { path } of issues) {
    const [top, a, b, c] = path;
    if (typeof top !== "string" || top === "schemaVersion") return null;
    if (top === "tracks" || top === "assets") {
      if (typeof a !== "number") return null;
      if (top === "assets") dropAssets.add(a);
      else if (b === "clips" && typeof c === "number") {
        const set = dropClips.get(a) ?? new Set<number>();
        set.add(c);
        dropClips.set(a, set);
      } else dropTracks.add(a);
    } else if (top === "settings") {
      if (typeof a === "string") settings.add(a);
      else wholeSettings = true;
    } else delete doc[top];
  }
  const s = doc.settings;
  if (wholeSettings || typeof s !== "object" || s === null || Array.isArray(s))
    doc.settings = { ...STAND_IN };
  else {
    const fixed: Record<string, unknown> = { ...(s as Record<string, unknown>) };
    for (const k of settings)
      if (Object.hasOwn(STAND_IN, k)) fixed[k] = STAND_IN[k];
      else delete fixed[k];
    doc.settings = fixed;
  }
  if (!Array.isArray(doc.tracks) || !Array.isArray(doc.assets)) return null;
  const trackAt: number[] = [];
  const clipAt: number[][] = [];
  doc.tracks = doc.tracks.flatMap((t, ti) => {
    if (dropTracks.has(ti)) return [];
    const drop = dropClips.get(ti);
    const track = t as Record<string, unknown>;
    const clips = Array.isArray(track.clips) ? track.clips : [];
    const kept: number[] = [];
    const out = clips.filter((_c, ci) => {
      if (drop?.has(ci)) return false;
      kept.push(ci);
      return true;
    });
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
  const placeInFile = (path: Path): Path => {
    const [top, a, b, c, ...rest] = path;
    if (top === "assets" && typeof a === "number")
      return ["assets", assetAt[a] ?? a, ...path.slice(2)];
    if (top !== "tracks" || typeof a !== "number") return path;
    const ti = trackAt[a] ?? a;
    if (b === "clips" && typeof c === "number")
      return ["tracks", ti, "clips", clipAt[a]?.[c] ?? c, ...rest];
    return ["tracks", ti, ...path.slice(2)];
  };
  return { json: doc, placeInFile };
}

/** One validation: the schema, then (when it parses) the rules pass. */
function validateOnce(
  json: unknown,
  components: Components,
  modifiers: ModifierRegistry,
  file?: string,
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
    message: string,
    path: Path,
    clipId?: string,
  ): void => {
    const pr: Problem = { severity, code, message, path };
    if (clipId !== undefined) pr.clipId = clipId;
    if (file !== undefined) pr.file = file;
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
      add("error", "schema", issue.message, toPath(issue.path));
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
      "\"prefs\" isn't an object, so project settings use their defaults and can't be saved. Change it to an object, such as {}.",
      ["prefs"],
    );
    delete project.prefs;
  }

  // Rules pass: ids.
  const seen = new Set<string>();
  const checkId = (idv: string, path: Path, clipId?: string): void => {
    if (seen.has(idv)) add("error", "duplicate-id", `Duplicate id "${idv}"`, path, clipId);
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
        `Export needs an even width and height. Change ${v} to ${v > 1 ? `${v - 1} or ${v + 1}` : v + 1}.`,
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
          `Clip "${c.id}" overlaps an earlier clip on track "${t.id}"`,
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
          `Clip "${c.id}" ends at frame ${c.from + c.duration}, past the project end (${setLength})`,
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
            `Audio clip "${c.id}" uses unknown asset "${ac.asset}"`,
            [...cp, "asset"],
            c.id,
          );
        else if (asset.type !== "audio")
          add(
            "error",
            "asset-kind-mismatch",
            `Asset "${asset.id}" is ${asset.type}, not audio`,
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
    });
  });

  for (const [group, members] of groups) {
    const [only] = members;
    if (members.length === 1 && only) {
      add(
        "warning",
        "group-single-clip",
        `Group "${group}" has only this clip. Give another clip the same group, or remove it.`,
        only.path,
        only.clipId,
      );
    }
  }

  project.checks?.muted?.forEach((m, i) => {
    if (!clipIds.has(m.clip)) {
      add(
        "warning",
        "unknown-clip",
        `Muted check "${m.check}" is for clip "${m.clip}", which is not in the project`,
        ["checks", "muted", i, "clip"],
      );
    }
  });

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
        add("error", "invalid-prop", 'Keyframe has no "id"', idPath, clipId);
      } else if (typeof kid !== "string" || kid === "") {
        add("error", "invalid-prop", 'A keyframe "id" must be a non-empty string', idPath, clipId);
      } else {
        if (keyframeIds.has(kid))
          add("error", "duplicate-id", `Duplicate keyframe id "${kid}"`, idPath, clipId);
        keyframeIds.add(kid);
      }
    });
  }

  /** The keyframe rule the value schema can't see: frames strictly increase. */
  function checkKeyframes(value: unknown, path: Path, clipId: string): void {
    if (!isKeyframed(value as never)) return;
    const kfs = (value as { keyframes: unknown[] }).keyframes;
    let prev = Number.NEGATIVE_INFINITY;
    kfs.forEach((kf, i) => {
      const frame = (kf as { frame?: unknown } | null)?.frame;
      if (typeof frame !== "number") return;
      if (frame <= prev) {
        add(
          "error",
          "keyframes-unordered",
          `Keyframe frames must be strictly increasing (frame ${frame} follows ${prev})`,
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
            const msg = `Unknown key "${key}" next to "keyframes"${didYouMean(key, KEYFRAMES_KEYS)}`;
            add("error", "invalid-prop", msg, [...ip, key], clipId);
          } else if (keyframe) {
            const msg = `Unknown keyframe key "${key}"${didYouMean(key, KEYFRAME_KEYS)}`;
            add("error", "invalid-prop", msg, [...ip, key], clipId);
          } else {
            add("warning", "unknown-prop", `Unknown key "${key}"`, [...ip, key], clipId);
          }
        }
        return;
      }
      let message = issue.message;
      if (issue.code === "invalid_union") {
        const first = issue.errors[0]?.[0];
        if (first) message = first.message;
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
        add("warning", "unknown-prop", `Unknown transform key "${key}"`, path, clipId);
        continue;
      }
      const r = numberAnimatable.safeParse(value);
      if (!r.success) reportZod(r.error, path, clipId, isKeyframed(value as never));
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
          `Duplicate modifier id "${m.id}" in this clip`,
          [...mp, "id"],
          clipId,
        );
      ids.add(m.id);
      for (const [key, value] of Object.entries(m.props))
        checkKeyframes(value, [...mp, "props", key], clipId);
      const def = modifiers.get(m.type);
      if (!def) {
        add("error", "unknown-modifier", `Unknown modifier "${m.type}"`, [...mp, "type"], clipId);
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
        `Unknown component "${c.component}"`,
        [...cp, "component"],
        clipId,
      );
      return;
    }
    checkValues(c.component, def.props, c.props, [...cp, "props"], clipId);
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
        add("warning", "unknown-prop", `"${owner}" has no prop "${key}"`, path, clipId);
        continue;
      }
      const r = propValueSchema(pd).safeParse(value);
      if (!r.success) {
        reportZod(r.error, path, clipId, isKeyframed(value as never));
        continue;
      }
      for (const use of assetUses(pd, value, path)) {
        const asset = assetById.get(use.id);
        const want = use.def.meta.assetKind;
        if (!asset) add("error", "unknown-asset", `Unknown asset "${use.id}"`, use.path, clipId);
        else if (want && asset.type !== want)
          add(
            "error",
            "asset-kind-mismatch",
            `Asset "${use.id}" is ${asset.type}, expected ${want}`,
            use.path,
            clipId,
          );
      }
    }
  }

  return { project, problems };
}

/** ` (did you mean "x"?)` for the closest allowed key within 2 edits (or sharing its first 3 letters), else "". */
function didYouMean(key: string, allowed: readonly string[]): string {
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
  return best === undefined ? "" : ` (did you mean "${best}"?)`;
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
