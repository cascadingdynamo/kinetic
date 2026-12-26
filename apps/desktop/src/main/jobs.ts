/**
 * Imports, exports, frames and sound measurements: one list with a name, how far each job
 * is and a way to cancel it. The app's ending cancels every job and waits for its clean-up
 * (`EndRunSteps.stopJobs`).
 */
export interface Job {
  id: number;
  name: string;
  done: number;
  /** 0 until the job knows. */
  total: number;
  /** What it does now, while that isn't its main work. `done` and `total` then count this step. */
  step?: "converting" | undefined;
}

export type JobWork<T> = (
  signal: AbortSignal,
  progress: (done: number, total: number, step?: Job["step"]) => void,
) => Promise<T>;

export function createJobs(changed: (jobs: Job[]) => void = () => {}) {
  const running = new Map<number, { job: Job; cancel: AbortController; ended: Promise<unknown> }>();
  let last = 0;
  let stopped = false;
  const list = () => [...running.values()].map(({ job }) => ({ ...job }));
  /** A display that fails must not fail the job, nor keep it in the list. */
  const tell = () => {
    try {
      changed(list());
    } catch (e) {
      console.error("jobs: showing them failed", e);
    }
  };

  return {
    list,
    /** Runs `work` as a job until it settles, and gives what it gives. While the app ends, it
        starts canceled. */
    async run<T>(name: string, work: JobWork<T>): Promise<T> {
      const job: Job = { id: ++last, name, done: 0, total: 0 };
      const cancel = new AbortController();
      if (stopped) cancel.abort();
      // a step later, so the job is listed before its work can report progress
      const result = Promise.resolve().then(() =>
        work(cancel.signal, (done, total, step) => {
          if (!running.has(job.id)) return;
          Object.assign(job, { done, total, step });
          tell();
        }),
      );
      running.set(job.id, { job, cancel, ended: result.catch(() => {}) });
      tell();
      try {
        return await result;
      } finally {
        running.delete(job.id);
        tell();
      }
    },
    cancel(name: string, id: number): void {
      const work = running.get(id);
      if (work?.job.name === name) work.cancel.abort();
    },
    /** The app ends: cancels every job, and waits at most `boundMs` for their clean-up. */
    async stop(boundMs: number): Promise<void> {
      stopped = true;
      const jobs = [...running.values()];
      for (const { cancel } of jobs) cancel.abort();
      let timer: NodeJS.Timeout | undefined;
      const bound = new Promise<void>((r) => {
        timer = setTimeout(r, boundMs);
      });
      await Promise.race([Promise.all(jobs.map((j) => j.ended)), bound]);
      clearTimeout(timer);
    },
    /** The app runs on after all. What was canceled stays canceled. */
    resume(): void {
      stopped = false;
    },
  };
}
