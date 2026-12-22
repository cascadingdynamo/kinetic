/** The status bar's count of agents' drafts that wait (#401): when it asks main again, what a screen
    reader hears, and a slot that is held with nothing to show. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  NONE_WAITING,
  registerDraftStatus,
  type Waiting,
  watchDrafts,
} from "../../src/ui/drafts/draft-status.js";
import type { KineticApi } from "../../src/ui/extension-api/index.js";
import { registerUpdateStatus } from "../../src/ui/updates/update-status.js";

type Item = { id: string; side: string; order: number; component: (p: { api: unknown }) => null };
function registered(register: (api: KineticApi) => unknown): Item {
  let item: Item | undefined;
  register({
    registerStatusItem: (i: Item) => {
      item = i;
      return () => {};
    },
  } as unknown as KineticApi);
  if (!item) throw new Error("nothing registered");
  return item;
}

/** Main as the badge sees it: each ask waits until it is answered here. */
function main() {
  const asks: { answer: (files: string[]) => void; fail: () => void }[] = [];
  let tell = () => {};
  let now: Waiting = NONE_WAITING;
  const stop = watchDrafts(
    {
      waitingDrafts: () =>
        new Promise((answer, reject) => asks.push({ answer, fail: () => reject(new Error("no")) })),
      onDrafts: (cb) => {
        tell = cb;
        return () => {
          tell = () => {};
        };
      },
    },
    (w) => {
      now = w;
    },
  );
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    asks,
    stop,
    tell: () => tell(),
    now: () => now,
    async become(...files: string[]) {
      tell();
      asks.at(-1)?.answer(files);
      await settle();
      return { count: now.files.length, said: now.said, nth: now.nth };
    },
    settle,
  };
}

it("says a draft once as it arrives, and nothing when one goes or only changes", async () => {
  const m = main();
  expect(m.asks).toHaveLength(1); // drafts may wait already
  m.asks[0]?.answer([]);
  await m.settle();
  expect(m.now()).toEqual(NONE_WAITING);
  expect(await m.become("a")).toEqual({ count: 1, said: 1, nth: 1 });
  expect(await m.become("a")).toEqual({ count: 1, said: 1, nth: 1 });
  expect(await m.become("a", "b")).toEqual({ count: 2, said: 2, nth: 2 });
  expect(await m.become("b")).toEqual({ count: 1, said: 0, nth: 2 });
  // as many as before, but one is new: another project's, or one that came as the other went
  expect(await m.become("c")).toEqual({ count: 1, said: 1, nth: 3 });
  expect(await m.become()).toEqual({ count: 0, said: 0, nth: 3 });
});

it("drops an answer to an earlier ask, counts none when one fails, and asks no more once gone", async () => {
  const m = main();
  m.tell();
  m.asks[1]?.answer(["b"]);
  m.asks[0]?.answer(["a", "b"]);
  await m.settle();
  expect(m.now().files).toEqual(["b"]);
  m.tell();
  m.asks[2]?.fail();
  await m.settle();
  // "b" may be the project before's
  expect(m.now()).toEqual({ files: [], said: 0, nth: 1 });
  m.tell();
  m.stop();
  m.asks[3]?.answer(["c"]);
  await m.settle();
  expect(m.now().files).toEqual([]);
  m.tell();
  expect(m.asks).toHaveLength(4);
});

it("holds its slot with nothing to show, right of every item that comes and goes", () => {
  const drafts = registered(registerDraftStatus);
  const update = registered(registerUpdateStatus); // itself right of them (update-status.test.ts)
  expect(drafts.side).toBe(update.side);
  expect(drafts.order).toBeGreaterThan(update.order);
  const html = renderToStaticMarkup(h(drafts.component, { api: {} }));
  expect(html).toContain("data-badge-slot");
  expect(html).not.toContain("<button");
});
