/**
 * The loop behind the harness's `whenSettled()` (app-harness.ts), apart from the driver so a unit
 * test can drive it with a fake (`apps/desktop/test/unit/settled-loop.test.ts`). It settles the
 * input, then looks at the page and at main in turn until a look at main finds no work started
 * since the last one, all within `timeoutMs`.
 *
 * Every failure is worded by one `fail`: once main has been seen starting work, that churn is the
 * news, so any other reason (the page still busy, main still busy when the bound ran out during
 * its look) is said after "main kept starting work: <labels>; ", never instead of it.
 */

export interface SettleDeps {
  /** Every input sent so far handled, and a frame drawn. */
  settle(): Promise<void>;
  /** The page's own look, bounded by `timeoutMs`. */
  page(timeoutMs: number): Promise<{ ok: boolean; busy?: string[] }>;
  /** Main's look: resolves when idle (with how much work it has started in all, and what is
      running), rejects when still busy after `timeoutMs`. */
  idle(timeoutMs: number, since: number): Promise<{ started: number; labels: string[] }>;
}

const CHURN = "main kept starting work";

export async function settledLoop(d: SettleDeps, timeoutMs: number): Promise<void> {
  const t0 = Date.now();
  await d.settle();
  const deadline = Date.now() + timeoutMs;
  const left = () => Math.max(1, deadline - Date.now());
  let seen = -1;
  let started: string[] = [];
  const fail = (why: string) => {
    const said =
      started.length > 0 && !why.startsWith(CHURN)
        ? `${CHURN}: ${started.join(", ")}; ${why}`
        : why;
    return new Error(`whenSettled: ${said} (bound ${timeoutMs}ms, ${Date.now() - t0}ms in all)`);
  };
  for (;;) {
    // timing-budget: a hang bound, named (whenSettled's bound), not a speed claim
    if (seen >= 0 && Date.now() > deadline) throw fail(`${CHURN}: ${started.join(", ")}`);
    const page = await d.page(left());
    // The look at the page got only what was left of the bound: main's churn, if any, leads.
    if (!page.ok) throw fail(`the page is still busy: ${page.busy?.join(", ")}`);
    const main = await d.idle(left(), Math.max(0, seen)).catch((e: unknown) => {
      throw fail((e as Error).message);
    });
    if (main.started === seen) return;
    seen = main.started;
    started = main.labels;
  }
}
