import { expect, it, vi } from "vitest";
import { makeEndRun } from "../../src/main/end-run.js";
import { createJobs, type Job } from "../../src/main/jobs.js";

/** Work that ends, with its clean-up, only once it is canceled. */
const untilCanceled = (cleanedUp: () => void) => (signal: AbortSignal) =>
  new Promise<string>((done) => {
    const end = () => {
      cleanedUp();
      done("canceled");
    };
    if (signal.aborted) end();
    else signal.addEventListener("abort", end);
  });

it("lists a job with its progress until it ends, also when it fails", async () => {
  const seen: Job[][] = [];
  const jobs = createJobs((list) => seen.push(list));
  expect(
    await jobs.run("photo.png", async (_, progress) => {
      progress(1, 2);
      return 7;
    }),
  ).toBe(7);
  const job = { id: 1, name: "photo.png" };
  expect(seen.at(-2)).toEqual([{ ...job, done: 1, total: 2 }]);
  expect(jobs.list()).toEqual([]);
  await expect(jobs.run("x", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(jobs.list()).toEqual([]);
});

it("a display that throws neither fails a job nor keeps it listed", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const jobs = createJobs(() => {
    throw new Error("display");
  });
  expect(
    await jobs.run("a", async (_, progress) => {
      progress(1, 2);
      return 7;
    }),
  ).toBe(7);
  expect(jobs.list()).toEqual([]);
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

it("cancels one job and leaves the others", async () => {
  const jobs = createJobs();
  const a = jobs.run(
    "a",
    untilCanceled(() => {}),
  );
  const b = jobs.run(
    "b",
    untilCanceled(() => {}),
  );
  jobs.cancel("b", 1);
  jobs.cancel("a", 1);
  expect(await a).toBe("canceled");
  expect(jobs.list()).toMatchObject([{ name: "b" }]);
  jobs.cancel("b", 2);
  await b;
});

it("the ending cancels every job and waits for its clean-up before the last writes", async () => {
  const jobs = createJobs();
  const order: string[] = [];
  const job = jobs.run(
    "a",
    untilCanceled(() => order.push("cleaned up")),
  );
  const endRun = makeEndRun({
    boundMs: 10_000,
    stopAgents: async () => {},
    stopJobs: (boundMs) => jobs.stop(boundMs),
    savePage: async () => true,
    finishWrites: async () => {
      order.push("writes");
      return true;
    },
    flushLog: async () => {},
    markClean: () => {},
  });
  expect(await endRun()).toBe(true);
  expect(order).toEqual(["cleaned up", "writes"]);
  await job;
  // one that starts while the app ends is canceled from the start, and works again if it runs on
  expect(await jobs.run("late", async (signal) => signal.aborted)).toBe(true);
  jobs.resume();
  expect(await jobs.run("later", async (signal) => signal.aborted)).toBe(false);
});

it("a job that never ends holds the ending only for its bound", async () => {
  const jobs = createJobs();
  void jobs.run("hung", () => new Promise(() => {}));
  await jobs.stop(5);
  expect(jobs.list()).toHaveLength(1);
});
