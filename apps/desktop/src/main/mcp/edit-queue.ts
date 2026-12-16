/**
 * The order in which a server's edits run: the order their calls came in (#398), whichever project
 * each names, as one project can be named in several ways. A place is taken as the call arrives,
 * before anything is awaited, so no later edit overtakes one that took longer to check. The write
 * lock still keeps other processes apart.
 */
export interface Turn {
  /** Resolves once every call before it has ended; rejects with the reason of `signal`. */
  wait(signal: AbortSignal): Promise<void>;
  /** The call has ended, whether it ran or not. */
  end(): void;
}

export class EditQueue {
  private last: Promise<unknown> = Promise.resolve();

  /** The next place: give it back with `end`, or every later edit waits. */
  enter(): Turn {
    const before = this.last;
    const { promise: own, resolve: end } = Promise.withResolvers<void>();
    // one that ended early still leaves those before it to wait for
    this.last = Promise.all([before, own]);
    return {
      end,
      wait: (signal) =>
        new Promise((resolve, reject) => {
          if (signal.aborted) return reject(signal.reason);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          before.then(() => resolve());
        }),
    };
  }
}
