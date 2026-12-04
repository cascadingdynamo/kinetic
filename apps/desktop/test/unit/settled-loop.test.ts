/**
 * whenSettled's loop (test/integration/settled-loop.ts) with a fake driver: once main has been
 * seen starting work, every failure says that churn first, whichever look ran out of time.
 */
import { describe, expect, it } from "vitest";
import { type SettleDeps, settledLoop } from "../integration/settled-loop.js";

function fake(idle: SettleDeps["idle"], page: SettleDeps["page"] = async () => ({ ok: true })) {
  return { settle: async () => {}, page, idle } satisfies SettleDeps;
}

describe("settledLoop", () => {
  it("resolves when a look at main finds nothing new started", async () => {
    let n = 0;
    await settledLoop(
      fake(async () => (n++ === 0 ? { started: 1, labels: ["x"] } : { started: 1, labels: [] })),
      1000,
    );
    expect(n).toBe(2);
  });

  it("frames main's own failure as churn after one round of it (the bound ran out in its look)", async () => {
    let n = 0;
    const idle: SettleDeps["idle"] = async () => {
      if (n++ === 0) return { started: 1, labels: ["library:safeZones"] };
      throw new Error("main still busy after 2ms: library:safeZones");
    };
    await expect(settledLoop(fake(idle), 1000)).rejects.toThrow(
      /^whenSettled: main kept starting work: library:safeZones; main still busy after 2ms: library:safeZones \(bound 1000ms, \d+ms in all\)$/,
    );
  });

  it("frames a busy page the same way after churn, and says it plainly without", async () => {
    let n = 0;
    const page: SettleDeps["page"] = async () =>
      n === 0 ? { ok: true } : { ok: false, busy: ["autosave"] };
    const idle: SettleDeps["idle"] = async () => {
      n++;
      return { started: n, labels: ["recent"] };
    };
    await expect(settledLoop(fake(idle, page), 1000)).rejects.toThrow(
      /^whenSettled: main kept starting work: recent; the page is still busy: autosave \(/,
    );
    await expect(
      settledLoop(
        fake(idle, async () => ({ ok: false, busy: ["autosave"] })),
        1000,
      ),
    ).rejects.toThrow(/^whenSettled: the page is still busy: autosave \(/);
  });

  it("never frames twice", async () => {
    let n = 0;
    const idle: SettleDeps["idle"] = async () => {
      if (n++ === 0) return { started: 1, labels: ["a"] };
      throw new Error("main kept starting work: b");
    };
    await expect(settledLoop(fake(idle), 1000)).rejects.toThrow(
      /^whenSettled: main kept starting work: b \(/,
    );
  });
});
