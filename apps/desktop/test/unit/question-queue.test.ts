/**
 * The kit's question order (`ui/look/kit/question-queue.ts`, Task 21 review): one question at a
 * time, and a question asked inside a shown question's action is shown over it at once, so it
 * can never wait for the action that waits for it (a setting guard inside Reset All deadlocked).
 * The real dialogs: `test/integration/app-settings.test.ts`, "a question inside an action".
 */
import { describe, expect, it } from "vitest";
import { createQuestionQueue } from "../../src/ui/look/kit/question-queue.js";

/** A shown question: resolves when `answer` is called (the user answers). */
function opened() {
  let answer: () => void = () => {};
  const closed = new Promise<void>((r) => {
    answer = r;
  });
  return { closed, answer: () => answer() };
}

/** Settles `p` against a bound: a deadlocked question never answers. */
const within = <T>(p: Promise<T>, ms = 1000) =>
  Promise.race([
    p,
    new Promise<never>((_, no) => setTimeout(() => no(new Error("deadlock: never answered")), ms)),
  ]);

describe("the question queue", () => {
  it("one question at a time: a second waits for the first to close", async () => {
    const q = createQuestionQueue();
    const order: string[] = [];
    const first = opened();
    const a = q.enqueue(async (depth) => {
      order.push(`a shown at ${depth}`);
      await first.closed;
      order.push("a closed");
    });
    const b = q.enqueue(async (depth) => {
      order.push(`b shown at ${depth}`);
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual(["a shown at 0"]);
    first.answer();
    await Promise.all([a, b]);
    expect(order).toEqual(["a shown at 0", "a closed", "b shown at 0"]);
  });

  it("a question asked inside a shown question's action is shown over it at once: no deadlock", async () => {
    const q = createQuestionQueue();
    const order: string[] = [];
    const outer = q.enqueue(async (depth) => {
      order.push(`outer shown at ${depth}`);
      // the user chose the action: it runs with the outer question open and busy
      return q.duringAction(depth, async () => {
        const inner = await q.enqueue(async (d) => {
          order.push(`inner shown at ${d}`);
          return "yes";
        });
        order.push(`inner answered ${inner}`);
        return inner;
      });
    });
    expect(await within(outer)).toBe("yes");
    expect(order).toEqual(["outer shown at 0", "inner shown at 1", "inner answered yes"]);
  });

  it("nested two deep, and a question asked after the action waits for the outer one", async () => {
    const q = createQuestionQueue();
    const order: string[] = [];
    let later: Promise<void> = Promise.resolve();
    const outer = q.enqueue((d0) =>
      q.duringAction(d0, async () => {
        await q.enqueue((d1) =>
          q.duringAction(d1, async () => {
            await q.enqueue(async (d2) => {
              order.push(`deepest at ${d2} (its parent at ${d1})`);
            });
          }),
        );
        order.push("outer action done");
      }),
    );
    await within(outer);
    // queued after everything settled: back on the page's own line
    later = q.enqueue(async (d) => {
      order.push(`later at ${d}`);
    });
    await within(later);
    expect(order).toEqual(["deepest at 2 (its parent at 1)", "outer action done", "later at 0"]);
  });

  it("a failed action still lets the next question through", async () => {
    const q = createQuestionQueue();
    const failed = q.enqueue((d) =>
      q.duringAction(d, async () => {
        throw new Error("boom");
      }),
    );
    await expect(failed).rejects.toThrow("boom");
    expect(await within(q.enqueue(async (d) => d))).toBe(0);
  });

  it("the depth comes from the asking question: two actions on one depth put the next one over them, not two (review)", async () => {
    const q = createQuestionQueue();
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    // an earlier depth-0 question's action still settling, while another's asks
    const earlier = q.duringAction(0, () => held);
    const asked = q.duringAction(0, () => q.enqueue(async (d) => d));
    expect(await within(asked)).toBe(1);
    release();
    await earlier;
    // a deeper question's action: one over it
    expect(await within(q.duringAction(2, () => q.enqueue(async (d) => d)))).toBe(3);
    expect(await within(q.enqueue(async (d) => d))).toBe(0);
  });
});
