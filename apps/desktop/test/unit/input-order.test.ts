/**
 * The harness's order of input and reads (test/integration/input-order.ts) with a fake driver: a
 * read after input waits until the page has handled that input (issue #149: a key pressed, then
 * the field read at once, saw the old value on a slow runner).
 */
import { describe, expect, it } from "vitest";
import { inputOrder } from "../integration/input-order.js";

/** A fake driver that logs what reaches it, in order. Barriers answer when `release` is called. */
function fake() {
  const log: string[] = [];
  const waiting: (() => void)[] = [];
  const answer = (what: string) =>
    new Promise<unknown>((r) => {
      log.push(what);
      waiting.push(() => r(undefined));
    });
  const o = inputOrder<string>({
    send: (ev) => log.push(`send ${ev}`),
    barrier: () => answer("barrier"),
    handled: () => answer("handled"),
    evalUi: async (js) => {
      log.push(`eval ${js}`);
      return js;
    },
  });
  /** Lets every barrier sent so far answer, then lets their awaits run. */
  const release = async () => {
    for (const w of waiting.splice(0)) w();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { o, log, release };
}

/** Runs `p` to the end, answering barriers as they come. */
async function run<T>(f: ReturnType<typeof fake>, p: Promise<T>): Promise<T> {
  let done = false;
  const out = p.finally(() => {
    done = true;
  });
  for (let i = 0; i < 20 && !done; i++) await f.release();
  return await out;
}

describe("inputOrder", () => {
  it("a read after input waits until the page has handled it, then reads", async () => {
    const f = fake();
    f.o.input("5");
    const read = f.o.read("value");
    await Promise.resolve();
    // the eval has not gone out: it would overtake the key
    expect(f.log).toEqual(["send 5", "handled"]);
    expect(await run(f, read)).toBe("value");
    expect(f.log).toEqual(["send 5", "handled", "eval value"]);
  });

  it("a read with no input since: no barrier", async () => {
    const f = fake();
    expect(await f.o.read("a")).toBe("a");
    f.o.input("k");
    await run(f, f.o.read("b"));
    await f.o.read("c");
    expect(f.log).toEqual(["eval a", "send k", "handled", "eval b", "eval c"]);
  });

  it("two reads after one input share its barrier; neither reads before it answers", async () => {
    const f = fake();
    f.o.input("k");
    const one = f.o.read("one");
    const two = f.o.read("two");
    await Promise.resolve();
    expect(f.log).toEqual(["send k", "handled"]);
    await run(f, Promise.all([one, two]));
    expect(f.log).toEqual(["send k", "handled", "eval one", "eval two"]);
  });

  it("settle covers the input: a read after it needs no barrier of its own", async () => {
    const f = fake();
    f.o.input("k");
    await run(f, f.o.settle());
    await f.o.read("x");
    expect(f.log).toEqual(["send k", "barrier", "eval x"]);
  });

  it("an expectChange's first check: input sent before is settled first, input after is held", async () => {
    const f = fake();
    f.o.input("before");
    const first = f.o.firstCheck("state");
    f.o.input("after");
    await Promise.resolve();
    expect(f.log).toEqual(["send before", "barrier"]);
    await run(f, first);
    await run(f, f.o.read("later"));
    expect(f.log).toEqual([
      "send before",
      "barrier",
      "eval state",
      "send after",
      "handled",
      "eval later",
    ]);
  });
});
