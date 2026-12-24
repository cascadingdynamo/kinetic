/**
 * Offscreen layers for modifiers. The engine never makes canvases itself (it stays free of DOM
 * calls): the caller injects a factory, as it injects the frame's context.
 */
export interface Layer {
  canvas: CanvasImageSource;
  ctx: OffscreenCanvasRenderingContext2D;
}

/** Makes a transparent layer of this size, e.g. `new OffscreenCanvas(w, h)` and its 2D context. */
export type LayerFactory = (width: number, height: number) => Layer;

/** A layer from a pool, with its actual size (at least the size asked for). */
export interface PooledLayer extends Layer {
  width: number;
  height: number;
}

export interface LayerPool {
  /**
   * A layer for this slot at least `width` × `height`: reused while it is big enough, remade
   * (growing to the larger of each side, rounded up to a multiple of 64) when it is not or its
   * context is lost. Draw only into the part you asked for, but clear all of it: an earlier, larger use may have left pixels beyond.
   */
  layer(slot: number, width: number, height: number): PooledLayer;
}

/** Grown layers round up to this, so an animated margin does not remake the layer every frame. */
const STEP = 64;
const up = (n: number) => Math.ceil(n / STEP) * STEP;

/** A pool that keeps one layer per slot. Keep the pool between frames so layers are reused. */
export function createLayerPool(create: LayerFactory): LayerPool {
  const slots: PooledLayer[] = [];
  return {
    layer(slot, width, height) {
      const s = slots[slot];
      // lost with the GPU process: what is drawn on it is gone, and it may come back only later
      const lost = s?.ctx.isContextLost();
      if (s && !lost && s.width >= width && s.height >= height) return s;
      const w = up(Math.max(width, s?.width ?? 0));
      const h = up(Math.max(height, s?.height ?? 0));
      const made: PooledLayer = { ...create(w, h), width: w, height: h };
      slots[slot] = made;
      return made;
    },
  };
}
