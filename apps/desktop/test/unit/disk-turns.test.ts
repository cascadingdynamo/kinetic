/** When a disk that gives nothing is given up. No file is touched here, so time can be moved freely;
    with files: sound-disks.test.ts. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gave, inTurn, unlessSilent } from "../../src/main/disk-turns.js";

afterEach(() => void vi.useRealTimers());

describe("the 30 s without a step", () => {
  const never = () => new Promise<never>(() => {});
  /** What `unlessSilent` said, once it has. */
  const waitFor = (disk: string, work: () => Promise<unknown>) => {
    const said: unknown[] = [];
    void unlessSilent(disk, 30_000, work).then((answer) => said.push(answer));
    return said;
  };
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
  });

  it("go on though another disk gives something", async () => {
    const said = waitFor("gone", () => inTurn("gone", false, never));
    for (let i = 0; i < 4; i++) {
      gave("other");
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(said).toEqual([null]);
  });

  it("don't count the time the computer slept", async () => {
    const said = waitFor("asleep", () => inTurn("asleep", false, never));
    await vi.advanceTimersByTimeAsync(5000);
    vi.setSystemTime(Date.now() + 3_600_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(said).toEqual([null]);
  });

  it("begin anew at the end of each turn", async () => {
    const turn = () =>
      inTurn("long", false, () => new Promise<string>((go) => setTimeout(go, 20_000, "read")));
    for (let i = 0; i < 3; i++) void turn();
    const said = waitFor("long", turn);
    await vi.advanceTimersByTimeAsync(79_000);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(said).toEqual(["read"]);
  });
});
