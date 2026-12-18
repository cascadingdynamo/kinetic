/**
 * The page's half of the harness's `whenSettled()` (test hooks only, issue #26): what the page
 * still has in progress. Code that starts work a test could read too early marks it: a delayed
 * write (`begin` when the timer is set, end when it has run), a slide, a render a worker owes
 * (`probe`). Finite animations count on their own. Main's half (IPC handlers and settings
 * writes) is the test driver's (test/integration/main-settled.ts).
 *
 * Off (nothing recorded) unless the bridge says test hooks are on.
 */
import { exposeForTests } from "./test-hooks.js";

type SettledTarget = {
  kinetic?: { app?: { testHooks?: boolean } };
  document: { getAnimations(): Animation[] };
} & Pick<Window, "requestAnimationFrame" | "setTimeout" | "clearTimeout">;

export type SettledAnswer = { ok: true } | { ok: false; busy: string[] };

const noop = () => {};

export function createSettled(target: SettledTarget) {
  const on = () => target.kinetic?.app?.testHooks === true;
  const work = new Map<number, string>();
  const probes = new Set<() => string | null>();
  /** Extra windows' documents (ADR 0016): their animations count too, while shown. */
  const documents = new Set<SettledTarget["document"] & { visibilityState?: string }>();
  let next = 0;

  const animations = (): string[] =>
    // a hidden extra window (the ending hid it) draws no frames, so its animations never end:
    // nothing a test could wait for (the off-screen test main window is never hidden this way)
    [target.document, ...[...documents].filter((d) => d.visibilityState !== "hidden")]
      .flatMap((d) => d.getAnimations())
      .filter(
        (a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity,
      )
      .map((a) => {
        const named = a as Animation & { animationName?: string; transitionProperty?: string };
        return `animation ${named.animationName ?? named.transitionProperty ?? a.id ?? "?"}`;
      });

  const busy = (): string[] => {
    if (!on()) return [];
    const out = [...work.values()];
    for (const p of probes) {
      const label = p();
      if (label) out.push(label);
    }
    return [...out, ...animations()];
  };

  return {
    /** Marks work in progress (`label` names it in a timeout); call the result when it is done. */
    begin(label: string): () => void {
      if (!on()) return noop;
      const id = next++;
      work.set(id, label);
      return () => work.delete(id);
    },
    /** Asks `busy` each time: a label while its owner has work in progress, else null. */
    probe(busyNow: () => string | null): () => void {
      if (!on()) return noop;
      probes.add(busyNow);
      return () => probes.delete(busyNow);
    },
    busy,
    /** Counts the animations of `doc` (an extra window's) too, until the result is called. */
    watchDocument(doc: SettledTarget["document"]): () => void {
      documents.add(doc);
      return () => void documents.delete(doc);
    },
    /**
     * Resolves `{ ok: true }` once nothing is busy at two animation frames in a row (so what the
     * work changed has rendered), or `{ ok: false, busy }` when `timeoutMs` passes first.
     */
    whenSettled(timeoutMs = 5000): Promise<SettledAnswer> {
      return new Promise((resolve) => {
        let quiet = 0;
        let frames = 0;
        let done = false;
        const timer = target.setTimeout(() => {
          done = true;
          const now = busy();
          resolve({ ok: false, busy: frames === 0 ? ["(no frame drawn)"] : now });
        }, timeoutMs);
        const tick = () => {
          if (done) return;
          frames++;
          quiet = busy().length === 0 ? quiet + 1 : 0;
          if (quiet >= 2) {
            done = true;
            target.clearTimeout(timer);
            resolve({ ok: true });
            return;
          }
          target.requestAnimationFrame(tick);
        };
        target.requestAnimationFrame(tick);
      });
    },
  };
}

const settled = createSettled(globalThis as Parameters<typeof createSettled>[0]);
export const beginWork = settled.begin;
export const addBusyProbe = settled.probe;
/** An extra window's document: its animations count while it is open (windows/mount.ts). */
export const settleIn = settled.watchDocument;

// `window.__kineticSettled`, for the harness: `whenSettled(ms)` and `busy()`.
exposeForTests(
  "__kineticSettled",
  {
    whenSettled: (ms?: number) => settled.whenSettled(ms),
    busy: () => settled.busy(),
  },
  globalThis as unknown as Parameters<typeof exposeForTests>[2],
);
