/**
 * The Assets panel's small pictures: a picture's thumbnail and a font's "Ag" in its own letters.
 * Rows on screen ask for theirs (`wantThumb`) and take the ask back when they leave. One is made at
 * a time and none is started while the Preview plays or a crash has paused it. They are kept by the
 * file's bytes, so a reload with the same bytes makes none again; past `KEEP` the one unused
 * longest is closed.
 */
import type { LoadAsset } from "../../../worker/protocol.js";
import { hostWindow, mainDocument } from "../../look/kit/host-window.js";
import { type StoreState, useStore } from "../../store.js";
import { pictureSizeOf } from "../timeline/place-asset.js";

/** The most a thumbnail measures: twice the row's place (`--k-asset-pic-w`, `-h`), for a sharp
    picture on a dense screen. */
const [W, H] = [88, 56];
/** How many are kept: at most 88 × 56 × 4 bytes each, 5 MB in all. */
export const KEEP = 256;

/** Null: the file can't be shown (or a font has no "Ag"), so its row keeps the icon. */
export type Thumb = ImageBitmap | null;
/** A file's bytes, never shared memory: the browser's decoders take them without a copy here. */
type Bytes = Uint8Array<ArrayBuffer>;
export interface ThumbIo {
  /** Names the bytes: the same for the same bytes. */
  identity(bytes: Bytes): Promise<string>;
  image(bytes: Bytes): Promise<Thumb>;
  font(bytes: Bytes): Promise<Thumb>;
}

/** `size` made to fit a thumbnail, never enlarged. */
export function fitThumb(size: { width: number; height: number }): [number, number] {
  const k = Math.min(1, W / size.width, H / size.height);
  return [Math.max(1, Math.round(size.width * k)), Math.max(1, Math.round(size.height * k))];
}

function canvasOf(w: number, h: number) {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas");
  return { canvas, ctx };
}

export async function drawImage(bytes: Bytes): Promise<Thumb> {
  const file = new Blob([bytes]);
  const size = await pictureSizeOf(file);
  if (!size?.width || !size.height) return null;
  const [w, h] = fitThumb(size);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    // shortcut: Chromium decodes these at full size, then scales on the page's thread; a worker if
    // very large PNGs ever hold up the panel
    return createImageBitmap(file, {
      resizeWidth: w,
      resizeHeight: h,
      resizeQuality: "medium",
    });
  }
  // Chromium decodes a JPEG straight to n eighths a side, the most that fit in the wanted area:
  // asking for exactly n eighths gives the smallest that is no smaller than the thumbnail
  const eighths = Math.min(8, Math.ceil((8 * w) / size.width));
  const decoder = new ImageDecoder({
    type: "image/jpeg",
    data: bytes,
    desiredWidth: Math.ceil((size.width * eighths) / 8),
    desiredHeight: Math.ceil((size.height * eighths) / 8),
  });
  try {
    const { image } = await decoder.decode();
    try {
      // a phone's turned photo: the frame carries the turn, and drawing it stands it upright
      const { canvas, ctx } = canvasOf(w, h);
      ctx.imageSmoothingQuality = "medium";
      ctx.drawImage(image, 0, 0, w, h);
      return canvas.transferToImageBitmap();
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}

let faces = 0;
export async function drawFont(bytes: Bytes): Promise<Thumb> {
  const doc = mainDocument();
  const family = `asset-sample-${++faces}`;
  const face = await new FontFace(family, bytes).load();
  doc.fonts.add(face);
  try {
    const { canvas, ctx } = canvasOf(W, H);
    const measure = (px: number, fallback: string) => {
      ctx.font = `${px}px "${family}", ${fallback}`;
      return ctx.measureText("Ag");
    };
    // a font without these letters takes the fallback's, which differ: it has no sample
    if (measure(40, "monospace").width !== measure(40, "serif").width) return null;
    const m = measure(40, "serif");
    const tall = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const wide = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    if (!(tall > 0 && wide > 0)) return null;
    const k = Math.min(1, (W - 8) / wide, (H - 8) / tall);
    const at = measure(40 * k, "serif");
    // shortcut: the colour is drawn in; make the samples again when a second theme comes
    ctx.fillStyle = hostWindow(doc)
      .getComputedStyle(doc.documentElement)
      .getPropertyValue("--k-text");
    ctx.fillText(
      "Ag",
      (W + at.actualBoundingBoxLeft - at.actualBoundingBoxRight) / 2,
      (H + at.actualBoundingBoxAscent - at.actualBoundingBoxDescent) / 2,
    );
    return canvas.transferToImageBitmap();
  } finally {
    doc.fonts.delete(face);
  }
}

const pageIo: ThumbIo = {
  async identity(bytes) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).join();
  },
  image: drawImage,
  font: drawFont,
};

interface Want {
  asset: LoadAsset;
  draw(thumb: Thumb): void;
  /** The row left the screen. */
  gone: boolean;
}

let io = pageIo;
let busy = false;
let waiting: Want[] = [];
/** The identity of bytes read before, so a row that comes back is drawn at once. */
let identities = new WeakMap<Uint8Array, string>();
/** Oldest use first. */
const kept = new Map<string, Thumb>();

/** The thumbnail kept under `name`, counted as used now; undefined when there is none. */
function keptAs(name: string | undefined): Thumb | undefined {
  const thumb = name === undefined ? undefined : kept.get(name);
  if (name === undefined || thumb === undefined) return undefined;
  kept.delete(name);
  kept.set(name, thumb);
  return thumb;
}

function keep(name: string, thumb: Thumb): void {
  kept.set(name, thumb);
  for (const [oldest, old] of kept) {
    if (kept.size <= KEEP) return;
    kept.delete(oldest);
    old?.close();
  }
}

/** No thumbnail is started: the Preview plays, or a crash has paused it. */
const held = ({ playback, project }: StoreState): boolean =>
  playback.playing || project?.load.recovery?.unknown === 2;

/** The file's thumbnail, made unless it is kept; undefined when its row left before that, or when
    it has to wait after all and is first in the queue again. */
async function make(want: Want): Promise<Thumb | undefined> {
  const { kind } = want.asset;
  const bytes = want.asset.bytes as Bytes;
  const name = identities.get(bytes) ?? `${kind} ${await io.identity(bytes)}`;
  identities.set(bytes, name);
  const known = keptAs(name);
  if (known !== undefined || want.gone) return known;
  if (held(useStore.getState())) {
    waiting.unshift(want);
    return undefined;
  }
  const thumb = await (kind === "font" ? io.font(bytes) : io.image(bytes)).catch(() => null);
  keep(name, thumb);
  return thumb;
}

async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    while (!held(useStore.getState())) {
      const want = waiting.shift();
      if (!want) return;
      const thumb = await make(want).catch(() => null);
      if (thumb !== undefined && !want.gone) want.draw(thumb);
    }
  } finally {
    busy = false;
  }
}
useStore.subscribe((now, before) => {
  if (held(before) && !held(now)) void work();
});

/** Calls `draw` with the asset's thumbnail: at once when it is kept, else when it is made. `draw`
    copies it, as it may be closed later. Returns what takes the ask back. */
export function wantThumb(asset: LoadAsset, draw: (thumb: Thumb) => void): () => void {
  const known = keptAs(identities.get(asset.bytes));
  if (known !== undefined) {
    draw(known);
    return () => {};
  }
  const want: Want = { asset, draw, gone: false };
  waiting.push(want);
  void work();
  return () => {
    want.gone = true;
    waiting = waiting.filter((w) => w !== want);
  };
}

export function setThumbIo(next: ThumbIo): void {
  io = next;
}
export function resetThumbs(): void {
  io = pageIo;
  waiting = [];
  identities = new WeakMap();
  for (const thumb of kept.values()) thumb?.close();
  kept.clear();
}
