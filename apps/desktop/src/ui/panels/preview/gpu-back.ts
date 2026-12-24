/**
 * Calls `back` each time a new GPU process has replaced one that ended (a driver fault, a kill).
 * What a canvas showed is gone then. The Preview's `bitmaprenderer` canvas isn't told, a 2D one is:
 * so one pixel is drawn on a canvas of its own (one never drawn on hears nothing). Returns a
 * function that stops it.
 */
export function onGpuBack(doc: Document, back: () => void): () => void {
  const canvas = doc.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  const draw = () => ctx?.fillRect(0, 0, 1, 1);
  const restored = () => {
    draw();
    back();
  };
  draw();
  canvas.addEventListener("contextrestored", restored);
  return () => canvas.removeEventListener("contextrestored", restored);
}
