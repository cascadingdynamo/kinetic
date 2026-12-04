/**
 * The order of the harness's input and its reads of the page (`launchApp` in app-harness.ts), apart
 * from the driver so a unit test can drive it with a fake (`apps/desktop/test/unit/input-order.test.ts`).
 *
 * Input is fire-and-forget (`input`): it goes into the page's input queue, while an eval of page
 * code goes another way and can overtake it. So every read of the page (`read`) that comes after
 * input sent since the last barrier first waits until the page has handled that input (`handled`:
 * a marker key through the same queue, no frame wait). A read straight after a key then sees what
 * the key's handlers did (issue #149). Reads of what is not the page (`readOther`: pixels, the
 * clipboard, the title) wait the same way. What the page does later (on a frame, a timer, an IPC
 * answer) still needs a wait for its effect (`waitFor`, `expectChange`, `settle`).
 *
 * While an `expectChange` makes its first check, input is queued behind it, in order.
 */

export interface OrderDeps<Ev> {
  /** Sends one input event to the page, without waiting. */
  send(ev: Ev): void;
  /** Every input sent before it handled by the page, and a frame drawn since (`settle`). */
  barrier(): Promise<unknown>;
  /** Every input sent before it handled by the page (no frame wait). */
  handled(): Promise<unknown>;
  /** Evaluates `js` in the page. */
  evalUi(js: string): Promise<unknown>;
}

export interface InputOrder<Ev> {
  /** Sends `ev` now, or after the first checks it is held behind. */
  input(ev: Ev): void;
  /** Every input sent before the call handled, and a frame drawn since. */
  settle(): Promise<void>;
  /** Evaluates `js` once every input sent before the call has been handled. */
  read(js: string): Promise<unknown>;
  /** Runs `get` (a read of what is not the page: pixels, the clipboard, the title, main's state)
      once every input sent before the call has been handled. */
  readOther<T>(get: () => Promise<T>): Promise<T>;
  /** `js`'s value before any input sent after the call (an `expectChange`'s first check): later
      input is held until it has answered. Input sent before the call is settled first. */
  firstCheck(js: string): Promise<unknown>;
}

export function inputOrder<Ev>(d: OrderDeps<Ev>): InputOrder<Ev> {
  let held: Promise<void> | null = null;
  const after = (step: () => unknown) => {
    const next = (held ?? Promise.resolve()).then(step).then(
      () => {},
      () => {},
    );
    held = next;
    void next.then(() => {
      if (held === next) held = null;
    });
  };
  // Has input gone out since the last barrier was sent? (A barrier covers only what came before.)
  let unsettled = false;
  // The last barrier sent for reads: a read waits for it even when another read sent it.
  let ordering: Promise<unknown> = Promise.resolve();
  const send = (ev: Ev) => {
    unsettled = true;
    d.send(ev);
  };
  const barrier = () => {
    unsettled = false;
    return d.barrier();
  };
  const handled = async () => {
    while (held) await held;
    if (unsettled) {
      unsettled = false;
      const sent = d.handled();
      ordering = sent;
      // a barrier that fails (a timeout) fails the reads waiting on it, not every later one: the
      // input it covered counts as unhandled again, so the next read sends a new barrier
      sent.catch(() => {
        if (ordering !== sent) return;
        ordering = Promise.resolve();
        unsettled = true;
      });
    }
    await ordering;
  };
  return {
    input(ev) {
      if (held) after(() => send(ev));
      else send(ev);
    },
    async settle() {
      while (held) await held;
      await barrier();
    },
    async read(js) {
      await handled();
      return await d.evalUi(js);
    },
    async readOther(get) {
      await handled();
      return await get();
    },
    firstCheck(js) {
      // Behind any input already held (another expectChange's), and after every input sent so
      // far has been handled; the caller's next input waits for this answer.
      const first = (held ?? Promise.resolve()).then(async () => {
        if (unsettled) await barrier();
        return await d.evalUi(js);
      });
      after(() => first);
      return first;
    },
  };
}
