import { rescaleFrame } from "@kinetic/project";
import type { SnapshotAsar } from "../../shared/bridge.js";
import { editorTiming } from "../../shared/editor-timing.js";
import { PreviewWorker } from "../preview/worker-client.js";
import { clampFrame } from "../store.js";

export type PreviewResult =
  | { token: string; drawn: boolean }
  | { error: string; asar?: SnapshotAsar };

/** Draws the snapshot at the time of `frame`, which counts at the open project's rate `fps`: the
 * snapshot may have another. It can be restored even when one of its components fails to draw. A
 * stale request can neither paint the next selection nor enable its Restore button. */
export async function previewFrame(
  name: string,
  { frame, fps }: { frame: number; fps: number },
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
): Promise<PreviewResult | null> {
  const bridge = window.kinetic.project;
  const result = await bridge.previewSnapshot(name);
  if ("refusal" in result) {
    const { code, asar } = result.refusal;
    return signal.aborted ? null : { error: code, ...(asar && { asar }) };
  }
  const { load, token } = result;
  const missing = { token, drawn: false };
  const id = load?.previewId;
  let worker: PreviewWorker | undefined;
  const dispose = () => {
    worker?.dispose();
    if (id !== undefined) bridge.endSnapshot(id);
  };
  if (signal.aborted) {
    dispose();
    return null;
  }
  signal.addEventListener("abort", dispose, { once: true });
  try {
    if (!load || id === undefined || load.readOnly || load.recovery?.unknown === 2) return missing;
    const timing = editorTiming(load);
    if (!timing?.length) return missing;
    const at = clampFrame(rescaleFrame(frame, fps, timing.fps), timing.length);
    if (!(await bridge.beginSnapshot(id, at))) return signal.aborted ? null : missing;
    if (signal.aborted) return null;
    worker = new PreviewWorker({ snapshotId: id });
    await worker.load(load);
    if (signal.aborted) return null;
    const { bitmap, clipErrors } = await worker.frame(at);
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
