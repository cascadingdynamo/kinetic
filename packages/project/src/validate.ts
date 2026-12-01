import {
  type ComponentRegistry,
  isKeyframed,
  type PropDef,
  p,
  propValueSchema,
  TRANSFORM_KEYS,
} from "@video-app/engine";
import type { z } from "zod";
import { migrate } from "./migrate.js";
import { hasErrors, type Problem, type ProblemCode } from "./problems.js";
import { type Project, projectSchema } from "./schema.js";

type Path = (string | number)[];

const toPath = (path: readonly PropertyKey[]): Path =>
  path.map((s) => (typeof s === "number" ? s : String(s)));

const numberAnimatable = propValueSchema(p.number());

export function validateProject(
  json: unknown,
  components: ComponentRegistry,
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

  const parsed = projectSchema.safeParse(migrated.json);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      add("error", "schema", issue.message, toPath(issue.path));
    }
    return { project: null, problems };
  }
  const project = parsed.data as unknown as Project;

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
  const { durationFrames } = project.settings;

  project.tracks.forEach((t, ti) => {
    checkId(t.id, ["tracks", ti, "id"]);
    t.clips.forEach((c, ci) => {
      checkId(c.id, ["tracks", ti, "clips", ci, "id"], c.id);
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
      if (c.from + c.duration > durationFrames) {
        add(
          "warning",
          "clip-out-of-range",
          `Clip "${c.id}" ends at frame ${c.from + c.duration}, past the project end (${durationFrames})`,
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
      };
      checkTransform(vc.transform, [...cp, "transform"], c.id);
      checkProps(vc, cp, c.id);
    });
  });

  function checkKeyframeOrder(value: unknown, path: Path, clipId: string): void {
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
    const emit = (issue: z.core.$ZodIssue): void => {
      const ip = [...base, ...toPath(issue.path)];
      if (issue.code === "invalid_union" && keyframed && issue.errors[1]) {
        for (const sub of issue.errors[1]) emit(sub);
        return;
      }
      if (issue.code === "unrecognized_keys") {
        for (const key of issue.keys) {
          add("warning", "unknown-prop", `Unknown key "${key}"`, [...ip, key], clipId);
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
    for (const issue of err.issues) emit(issue);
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
      checkKeyframeOrder(value, path, clipId);
    }
  }

  function checkProps(
    c: { component: string; props: Record<string, unknown> },
    cp: Path,
    clipId: string,
  ): void {
    for (const [key, value] of Object.entries(c.props))
      checkKeyframeOrder(value, [...cp, "props", key], clipId);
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
    for (const [key, value] of Object.entries(c.props)) {
      const path = [...cp, "props", key];
      const pd: PropDef | undefined = Object.hasOwn(def.props, key) ? def.props[key] : undefined;
      if (!pd) {
        add("warning", "unknown-prop", `"${c.component}" has no prop "${key}"`, path, clipId);
        continue;
      }
      const r = propValueSchema(pd).safeParse(value);
      if (!r.success) {
        reportZod(r.error, path, clipId, isKeyframed(value as never));
        continue;
      }
      if (pd.kind === "asset" && typeof value === "string" && value !== "") {
        const asset = assetById.get(value);
        const want = pd.meta.assetKind;
        if (!asset) add("error", "unknown-asset", `Unknown asset "${value}"`, path, clipId);
        else if (want && asset.type !== want)
          add(
            "error",
            "asset-kind-mismatch",
            `Asset "${value}" is ${asset.type}, expected ${want}`,
            path,
            clipId,
          );
      }
    }
  }

  return { project, problems };
}

export { hasErrors };
