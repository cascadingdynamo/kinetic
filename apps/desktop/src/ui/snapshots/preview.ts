import { projectLength } from "@kinetic/engine";
import { PreviewWorker } from "../preview/worker-client.js";
import { clampFrame } from "../store.js";

export type PreviewResult = { token: string; drawn: boolean } | { error: string };

/** A snapshot can be restored even when one of its components fails to draw. A stale
 * request can neither paint the next selection nor enable its Restore button. */
export async function previewFrame(
  name: string,
  frame: number,
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
): Promise<PreviewResult | null> {
  const result = await window.kinetic.project.previewSnapshot(name);
  if (signal.aborted) return null;
  if ("refusal" in result) return { error: result.refusal.code };
  const { load, token } = result;
  const missing = { token, drawn: false };
  if (!load || load.readOnly || !projectLength(load.project)) return missing;
  const worker = new PreviewWorker();
  const dispose = () => worker.dispose();
  signal.addEventListener("abort", dispose, { once: true });
  try {
    await worker.load(load);
    if (signal.aborted) return null;
    const { bitmap, clipErrors } = await worker.frame(
      clampFrame(frame, projectLength(load.project)),
    );
    try {
      if (signal.aborted) return null;
      // Give the canvas ownership, as in Preview. A deferred 2D draw can lose
      // its pixels when this one-frame worker and bitmap are released below.
      const context = canvas.getContext("bitmaprenderer");
      if (!context || clipErrors.length) return missing;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      context.transferFromImageBitmap(bitmap);
      return { token, drawn: true };
    } finally {
      bitmap.close();
    }
  } catch {
    return signal.aborted ? null : missing;
  } finally {
    signal.removeEventListener("abort", dispose);
    if (!signal.aborted) dispose();
  }
}
