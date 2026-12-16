/** One render window for everyone who asks, whatever happens to it. */
import { describe, expect, it, vi } from "vitest";
import { KeptHost } from "../../src/main/kept-host.js";

const host = () => ({ gaveUp: false, close: vi.fn(async () => {}) });

describe("KeptHost", () => {
  it("starts one for calls made together, and keeps it", async () => {
    const start = vi.fn(async () => host());
    const kept = new KeptHost(start);
    const all = await Promise.all(Array.from({ length: 30 }, () => kept.get()));
    expect(new Set([...all, await kept.get()]).size).toBe(1);
    expect(start).toHaveBeenCalledOnce();
    await kept.close();
    expect(all[0]?.close).toHaveBeenCalledOnce();
  });

  it("starts again after a start that failed", async () => {
    const start = vi.fn(async () => host()).mockRejectedValueOnce(new Error("no window"));
    const kept = new KeptHost(start);
    const both = await Promise.allSettled([kept.get(), kept.get()]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    await kept.get();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("replaces one that has given up, once for calls made together", async () => {
    const kept = new KeptHost(vi.fn(async () => host()));
    const first = await kept.get();
    first.gaveUp = true;
    const next = await Promise.all([kept.get(), kept.get()]);
    expect(next[0]).not.toBe(first);
    expect(next[1]).toBe(next[0]);
    expect(first.close).toHaveBeenCalledOnce();
  });

  it("closes nothing when none was started", async () => {
    await new KeptHost(async () => host()).close();
  });
});
