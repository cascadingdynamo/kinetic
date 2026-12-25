/** Checks shared by the two pages receiving messages from a component worker. */
import { type Bounds, jsonBytes, quoted, say, TRANSFORM_KEYS } from "@kinetic/engine";
import {
  type FromWorker,
  MAX_ERROR_BYTES,
  type WorkerClipError,
  type WorkerProblem,
} from "../worker/protocol.js";
import { WORKER_ERROR_KINDS } from "./worker-words.js";

export const MAX_REPLY_BYTES = 32 * 1024 * 1024;
const text = (x: unknown): x is string => typeof x === "string";
const record = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && Object.getPrototypeOf(x) === Object.prototype;
const array = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** From the load that was sent, even if another load is queued. Invalid projects can still be inspected. */
export function pictureOf(project: unknown) {
  const clips = new Set<string>();
  const settings = record(project) && record(project.settings) ? project.settings : {};
  if (record(project))
    for (const t of array(project.tracks)) {
      if (record(t)) for (const c of array(t.clips)) if (record(c) && text(c.id)) clips.add(c.id);
    }
  return {
    width: typeof settings.width === "number" ? settings.width : Number.NaN,
    height: typeof settings.height === "number" ? settings.height : Number.NaN,
    clips,
  };
}
type Picture = ReturnType<typeof pictureOf>;

export function validPng(
  bytes: unknown,
  size: Pick<Picture, "width" | "height">,
): bytes is Uint8Array {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 24 || bytes.byteLength > MAX_REPLY_BYTES)
    return false;
  const h = new DataView(bytes.buffer, bytes.byteOffset, 24);
  return (
    h.getUint32(0) === 0x89504e47 &&
    h.getUint32(4) === 0x0d0a1a0a &&
    h.getUint32(8) === 13 &&
    h.getUint32(12) === 0x49484452 &&
    h.getUint32(16) === size.width &&
    h.getUint32(20) === size.height
  );
}

function problem(w: WorkerProblem, known: (s: string) => boolean): boolean {
  if (!record(w) || (w.file !== undefined && !known(w.file))) return false;
  switch (w.form) {
    case "definition-failed":
    case "describe-failed":
    case "load-failed":
    case "validation-failed":
      return text(w.thrown);
    case "definition-refused":
      return text(w.reason);
    case "not-a-definition":
      return true;
    case "bad-bounds":
    case "replaces-builtin":
      return text(w.name);
    case "bad-prop":
      return text(w.name) && text(w.reason);
    case "replaces-export":
      return text(w.name) && known(w.previous);
    case "asset-failed":
      return (
        text(w.id) &&
        Number.isInteger(w.index) &&
        text(w.thrown) &&
        (w.as === "a font" || w.as === "an image")
      );
    default:
      return false;
  }
}

function validError(e: WorkerClipError, frame: number, clips: Set<string>): boolean {
  if (
    !e ||
    !clips.has(e.clipId) ||
    !text(e.component) ||
    e.frame !== frame ||
    !WORKER_ERROR_KINDS.some((k) => k === e.kind) ||
    !e.said ||
    jsonBytes(e.said, MAX_ERROR_BYTES) > MAX_ERROR_BYTES
  )
    return false;
  const l = e.location;
  if (
    l !== undefined &&
    (!l ||
      !text(l.file) ||
      !Number.isInteger(l.line) ||
      !Number.isInteger(l.column) ||
      (l.lineHash !== undefined && !Number.isInteger(l.lineHash)))
  )
    return false;
  const s = e.said;
  switch (s.form) {
    case "disabled":
    case "non-printable":
      return true;
    case "threw":
      return text(s.text);
    case "async":
      return s.modifier === undefined || text(s.modifier);
    case "unknown-component":
      return text(s.name);
    case "missing-asset":
      return text(s.id) && text(s.assetKind);
    case "impure-call":
      return text(s.call);
    default:
      return false;
  }
}
/** A part of the frame in whole pixels, all of it inside the frame. */
const inside = (b: unknown, { width, height }: Picture) =>
  record(b) &&
  [b.x, b.y, b.width, b.height].every(Number.isInteger) &&
  (b.x as number) >= 0 &&
  (b.y as number) >= 0 &&
  (b.width as number) > 0 &&
  (b.height as number) > 0 &&
  (b.x as number) + (b.width as number) <= width &&
  (b.y as number) + (b.height as number) <= height;
const bounds = (b: Bounds | null) =>
  b === null || (!!b && [b.x, b.y, b.width, b.height].every(Number.isFinite));

function valid(m: FromWorker, picture: Picture, files?: Set<string>): boolean {
  const known = (s: string) => text(s) && (!files || files.has(s));
  const { clips } = picture;
  switch (m.type) {
    case "diag": {
      const d = m.msg;
      return (
        !!d &&
        !!d.payload &&
        (d.type === "crash" ? text(d.payload.message) : d.type === "log" && text(d.payload.msg))
      );
    }
    case "fatal":
      return !("blocked" in m) && text(m.message);
    case "loading":
      return m.file === undefined || known(m.file);
    case "loaded":
      return (
        Array.isArray(m.problems) &&
        m.problems.every((w) => problem(w, known)) &&
        (m.components === undefined ||
          (record(m.components) &&
            Object.values(m.components).every(
              (c) =>
                c &&
                (c.source === "project" || c.source === "builtin") &&
                (c.file === undefined || known(c.file)) &&
                record(c.props),
            )))
      );
    case "drawing":
      return clips.has(m.clipId) && text(m.component);
    case "drew":
      return true;
    case "frame":
    case "checked":
    case "bitmap": {
      if (
        !Array.isArray(m.clipErrors) ||
        m.clipErrors.length > clips.size * WORKER_ERROR_KINDS.length ||
        !m.clipErrors.every((e) => validError(e, m.frame, clips))
      )
        return false;
      if (m.type === "frame")
        return (
          record(m.bounds) &&
          Object.entries(m.bounds).every(([id, b]) => clips.has(id) && bounds(b))
        );
      if (m.type === "bitmap")
        return (
          Array.isArray(m.clips) &&
          m.clips.length <= clips.size &&
          m.clips.every(
            (c) =>
              c &&
              clips.has(c.clipId) &&
              bounds(c.bounds) &&
              c.transform &&
              TRANSFORM_KEYS.every((k) => Number.isFinite(c.transform[k])),
          )
        );
      const { cost, moved } = m;
      if (moved !== undefined && moved !== null && !inside(moved, picture)) return false;
      return (
        cost === undefined ||
        (!!cost &&
          Number.isFinite(cost.ms) &&
          Array.isArray(cost.clips) &&
          cost.clips.every((c) => Array.isArray(c) && clips.has(c[0]) && Number.isFinite(c[1])) &&
          (cost.warmUp === undefined || cost.warmUp === true))
      );
    }
    default:
      return false;
  }
}

export function workerStopped(message: string) {
  return say`The render worker stopped (${quoted(message.slice(0, MAX_ERROR_BYTES))})`;
}

export type Expected = "load" | "busy" | "draw" | "frame" | "bitmap" | "checked";

/** Only the requested frame may be returned, once. The binary payload has its own bound.
 * Check the expanded size before copying any plain data for IPC, including diagnostics.
 */
export function workerMessage(
  input: unknown,
  phase: Expected,
  frame: number,
  picture: Picture,
  files?: Set<string>,
): FromWorker {
  const m = input as FromWorker;
  const invalid = new Error("The render worker sent an invalid message");
  if (!record(input)) throw invalid;
  const bitmap =
    m.type === "bitmap" && typeof ImageBitmap !== "undefined" && m.bitmap instanceof ImageBitmap
      ? m.bitmap
      : undefined;
  try {
    switch (m.type) {
      case "fatal":
      case "diag":
        break;
      case "loading":
      case "loaded":
        if (phase !== "load") throw invalid;
        break;
      case "drawing":
      case "drew":
        if (phase !== "draw" || m.frame !== frame) throw invalid;
        break;
      case "bitmap":
      case "checked":
      case "frame":
        if (phase !== m.type || m.frame !== frame) throw invalid;
        break;
      default:
        throw invalid;
    }
    if (m.type === "bitmap") {
      if (!bitmap) throw invalid;
      if (bitmap.width !== picture.width || bitmap.height !== picture.height)
        throw new Error(
          `Frame ${frame} came back ${bitmap.width}x${bitmap.height}; the project is ${picture.width}x${picture.height}`,
        );
    }
    if (m.type === "frame" && !validPng(m.png, picture))
      throw new Error(`Frame ${frame} came back as an invalid picture`);
    const data =
      m.type === "frame"
        ? { ...m, png: undefined }
        : m.type === "bitmap"
          ? { ...m, bitmap: undefined }
          : m;
    const limit =
      m.type === "diag" ? 64 * 1024 : MAX_REPLY_BYTES - (m.type === "frame" ? m.png.byteLength : 0);
    if (jsonBytes(data, limit) > limit) throw invalid;
    let copy: FromWorker;
    try {
      copy = JSON.parse(JSON.stringify(data)) as FromWorker;
      if (!valid(copy, picture, files)) throw invalid;
    } catch {
      throw invalid;
    }
    if (copy.type === "bitmap" && bitmap) copy.bitmap = bitmap;
    if (copy.type === "frame" && m.type === "frame") copy.png = m.png.slice();
    return copy;
  } catch (error) {
    bitmap?.close();
    throw error;
  }
}
