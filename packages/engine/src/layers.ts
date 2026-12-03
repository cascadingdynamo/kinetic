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

export interface LayerPool {
  /** The layer for this slot, made on first use and when the size changes, else reused. */
  layer(slot: number, width: number, height: number): Layer;
}

/** A pool that keeps one layer per slot. Keep the pool between frames so layers are reused. */
export function createLayerPool(create: LayerFactory): LayerPool {
  const slots: { layer: Layer; width: number; height: number }[] = [];
  return {
    layer(slot, width, height) {
      const s = slots[slot];
      if (s && s.width === width && s.height === height) return s.layer;
      const layer = create(width, height);
      slots[slot] = { layer, width, height };
      return layer;
    },
  };
}
