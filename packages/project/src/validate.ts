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

/** `components`: each component's declared props (a `ComponentRegistry`, or the operations' table). */
export function validateProject(
  json: unknown,
  components: ReadonlyMap<string, { props: Record<string, PropDef> }>,
  modifiers: ModifierRegistry,
  file?: string,
): { project: Project | null; problems: Problem[] } {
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
    return { project: null, problems };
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
