/**
 * When a code view tells its owner about the user's typing (`onChange`) and asks it to save
 * (`onSave`): never while an IME composition (or a dictation tool typing through one) is open.
 * A change made mid-composition is told once the composition ends; a save waits for a pause in
 * typing (`delayMs`), happens at once on blur and on `flush`, and never mid-composition, except
 * `flush` (the window or tab is closing: the text there is all there is). Pure: the view gives it
 * the document, whether a composition is open, and a timer.
 */

/** A timer the gate starts and stops (the page's own `setTimeout`, or a test's). */
export interface GateTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface EditGateOptions {
  /** The document as the user has it now. */
  read(): string;
  /** Whether an IME composition is open in the view now. */
  composing(): boolean;
  onChange?: ((doc: string) => void) | undefined;
  onSave?: ((doc: string) => void) | undefined;
  /** The pause in typing after which it saves (ms). */
  delayMs: number;
  timers: GateTimers;
}

export interface EditGate {
  /** The user changed the document. */
  edited(): void;
  /** The owner accepted a replacement, superseding any pending save. */
  replaced(): void;
  /** A composition may have ended: tells a change it held back, and starts the pause again. */
  settle(): void;
  /** The view lost the keyboard: saves now, unless a composition is open. */
  blurred(): void;
  /** Tells and saves whatever is pending now (a closing window or tab). */
  flush(): void;
  /** Stops the timer; nothing more is told. */
  dispose(): void;
}

export function createEditGate(o: EditGateOptions): EditGate {
  let changePending = false;
  let savePending = false;
  let timer: unknown;
  let disposed = false;

  const stopTimer = () => {
    if (timer !== undefined) o.timers.clear(timer);
    timer = undefined;
  };
  const save = () => {
    stopTimer();
    if (!savePending || disposed) return;
    savePending = false;
    o.onSave?.(o.read());
  };
  const startTimer = () => {
    stopTimer();
    if (!o.onSave || disposed) return;
    timer = o.timers.set(() => {
      timer = undefined;
      // a composition opened meanwhile: its end starts the pause again
      if (!o.composing()) save();
    }, o.delayMs);
  };
  const tell = () => {
    if (!changePending || disposed) return;
    changePending = false;
    o.onChange?.(o.read());
  };

  return {
    edited() {
      if (disposed) return;
      changePending = true;
      savePending = true;
      if (o.composing()) {
        stopTimer();
        return;
      }
      tell();
      startTimer();
    },
    replaced() {
      stopTimer();
      savePending = false;
      changePending = false;
    },
    settle() {
      if (disposed || o.composing()) return;
      tell();
      // a pause that ended mid-composition left the save waiting: start it again
      if (savePending && timer === undefined) startTimer();
    },
    blurred() {
      if (disposed || o.composing()) return;
      tell();
      save();
    },
    flush() {
      if (disposed) return;
      tell();
      save();
    },
    dispose() {
      stopTimer();
      disposed = true;
    },
  };
}
