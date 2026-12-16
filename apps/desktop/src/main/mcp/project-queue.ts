/**
 * The order in which edits of one project run: the order their calls came in (#398). A place is
 * taken as the call arrives, before anything is awaited, so no later edit overtakes one that took
 * longer to check. The write lock still keeps other processes apart.
 */
export interface Turn {
  /** Resolves once every call before it has ended; rejects with the reason of `signal`. */
  wait(signal: AbortSignal): Promise<void>;
  /** The call has ended, whether it ran or not. */
  end(): void;
}

export class ProjectQueue {
  private readonly last = new Map<string, Promise<unknown>>();

  /** The next place in `project`'s queue: give it back with `end`, or every later edit waits. */
  enter(project: string): Turn {
    const before = this.last.get(project);
    const { promise: own, resolve: end } = Promise.withResolvers<void>();
    // one that ended early still leaves those before it to wait for
    const ended = Promise.all([before, own]).then(() => {
      if (this.last.get(project) === ended) this.last.delete(project);
    });
    this.last.set(project, ended);
    return {
      end,
      wait: (signal) =>
        new Promise((resolve, reject) => {
          if (signal.aborted) return reject(signal.reason);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          Promise.resolve(before).then(() => resolve());
        }),
    };
  }
}
