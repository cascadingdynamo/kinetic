/** When the draft review dialog asks main for a list or a review, and what Accept may write then,
    on real drafts (#401). The dialog's own wiring: draft-review-dialog.test.ts. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { listDrafts } from "../../src/main/agent-drafts.js";
import { discardForCreator } from "../../src/main/draft-review.js";
import type { DraftChoice, DraftReview } from "../../src/shared/bridge.js";
import { countsOf, rowsOf } from "../../src/ui/drafts/review-model.js";
import {
  acceptable,
  chosenOf,
  draftSession,
  rowOf,
  undrawnOf,
} from "../../src/ui/drafts/review-session.js";
import {
  acceptIn,
  declareCard,
  draftApi,
  height,
  pics,
  stage,
  title,
  valuesIn,
  width,
  writeProject,
} from "../helpers/drafts.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Answer = DraftReview | { refusal: { code: string; message: string } };
const no = (code: string) => ({ refusal: { code, message: "" } });
let dir: string;
beforeEach(() => {
  dir = realTempDir("kinetic-draft-session-");
  writeProject(dir);
  declareCard("images");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A session on the drafts in `dir`. `answer` stands in for a review when it gives one; `asked`
    counts the lists and keeps what each review was asked for. */
function opened(answer: (nth: number) => Answer | undefined | Promise<never> = () => undefined) {
  const asked = { lists: 0, reviews: [] as { id: string; choices: DraftChoice[] }[] };
  const api = draftApi(dir);
  const session = draftSession({
    drafts: () => {
      asked.lists++;
      return api.drafts();
    },
    reviewDraft: async (agent, id, revision, choices) => {
      asked.reviews.push({ id, choices });
      return (await answer(asked.reviews.length)) ?? api.reviewDraft(agent, id, revision, choices);
    },
  });
  const canAccept = () => acceptable(session.get());
  const statuses = () => session.get().look?.review.steps.map((s) => s.change.status);
  // an answer that asked again would do so after this
  const settle = () => new Promise((done) => setTimeout(done, 30));
  /** What Accept writes now: null when it is off, else the values project.json then has and how
      many changes it asks about first. */
  const accept = async (may = canAccept()) => {
    const { look } = session.get();
    const draft = chosenOf(session.get());
    if (!may || !look || !draft || !("revision" in draft)) return null;
    const { agent, id } = draft;
    const { revision, project, ids, calls, steps } = look.review;
    const choices = steps.map((_, i) => look.choices[i] ?? null);
    const r = await acceptIn(dir, calls, ids, { agent, id, revision, project, choices });
    if ("problem" in r) return { refused: r.refusal?.code };
    return { id, ...valuesIn(dir), asksAbout: countsOf(rowsOf(look.review)).dropped };
  };
  return { session, asked, canAccept, statuses, settle, accept };
}

/** A press on Mark as Reviewed for what is on screen. */
const looked = (session: ReturnType<typeof draftSession>) =>
  session.looked(session.get().look?.changed ?? 0);

/** The row listed first: the names of the files are hashes. */
const firstRow = async () => rowOf((await listDrafts(dir))[0] as never);
const hello = "Hello";

it("asks once for a review that always fails, and again only on an event", async () => {
  await stage(dir, "a", null, title("A"));
  for (const answer of [() => no("draft.invalid"), () => Promise.reject(new Error("ipc"))]) {
    const { session, asked, settle } = opened(answer);
    await session.open();
    await settle();
    expect(asked).toMatchObject({ lists: 1, reviews: [{ choices: [] }] });
    expect(session.get()).toMatchObject({ look: undefined, failed: expect.stringMatching(/./) });
    await session.projectChanged();
    await settle();
    expect(asked.reviews).toHaveLength(2);
  }
});

it("goes back to the reviewed choices when a choice's review fails, so Accept works", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  const { session, asked, canAccept, statuses, settle } = opened((n) =>
    n === 2 ? no("draft.invalid") : undefined,
  );
  await session.open();
  await session.toggle(0, false);
  await settle();
  expect(asked.reviews).toHaveLength(2);
  expect(statuses()).toEqual(["selected", "selected"]);
  expect(canAccept()).toBe(true);
  expect(session.get().failed).toBe("draft.invalid");
  // the same choice again is a new ask, and its success ends the message
  await session.toggle(0, false);
  expect(statuses()).toEqual(["skipped", "selected"]);
  expect([canAccept(), session.get().failed]).toEqual([true, ""]);
});

it("keeps a refusal of Accept or Discard until the creator acts again", async () => {
  await stage(dir, "a", null, title("A"));
  const { session, canAccept } = opened();
  await session.open();
  for (const code of ["agentAccess.blocked", "project.unsaved", "draft.reviewChanged"]) {
    await session.run(async () => {
      expect(session.get()).toMatchObject({ busy: true, refused: "" });
      // the project as Accept wrote it: the end reviews it
      await session.projectChanged();
      return code;
    });
    // reviewed again, also after another change of the project, and it is still there
    await session.projectChanged();
    expect(canAccept()).toBe(true);
    expect(session.get()).toMatchObject({ busy: false, refused: code });
  }
  await session.toggle(0, false);
  expect(session.get().refused).toBe("");
});

it.each([1, 8])("recovers in one list when a draft changed during a choice, of %i", async (n) => {
  const revision = await stage(dir, "a", null, title("A"));
  for (let i = 1; i < n; i++) await stage(dir, `o${i}`, null, title(`O${i}`));
  const { session, asked, canAccept, statuses, settle } = opened();
  await session.open();
  await session.pick("Agent/a");
  const before = { lists: asked.lists, reviews: asked.reviews.length };
  await stage(dir, "a", revision, width(340));
  // as in the dialog: the project's document can change at the same moment
  await Promise.all([session.toggle(0, false), session.projectChanged()]);
  await settle();
  expect(asked.lists - before.lists).toBe(1);
  expect(asked.reviews.length - before.reviews).toBeLessThanOrEqual(3);
  // their choice stays, and Accept waits until they have looked at the rest
  expect(statuses()).toEqual(["skipped", "selected"]);
  expect([session.get().look?.changed, canAccept()]).toEqual([1, false]);
});

it("stops listing a draft that changes under every review", async () => {
  await stage(dir, "a", null, title("A"));
  const { session, asked, settle } = opened(() => no("draft.changed"));
  await session.open();
  await settle();
  expect(asked.lists).toBe(4);
  expect(session.get()).toMatchObject({ look: undefined, failed: "draft.changed" });
});

it("waits for the review of a choice, and keeps the draft when Accept breaks off", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  const { session, canAccept, statuses } = opened();
  await session.open();
  const chosen = session.toggle(0, false);
  expect(canAccept()).toBe(false);
  await chosen;
  expect(canAccept()).toBe(true);
  await expect(session.run(() => Promise.reject(new Error("ipc")))).rejects.toThrow("ipc");
  expect(session.get()).toMatchObject({ picked: "Agent/a", refused: "tool.failed" });
  expect(statuses()).toEqual(["skipped", "selected"]);
});

it("never sends one draft's choices for another", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  await stage(dir, "b", null, title("B"));
  const { session, asked } = opened((n) => (n === 4 ? no("draft.invalid") : undefined));
  await session.open();
  await session.pick("Agent/a");
  await session.toggle(0, false);
  await session.pick("Agent/b");
  expect(asked.reviews.at(-1)).toMatchObject({ id: "b", choices: [] });
  expect(session.get()).toMatchObject({ failed: "draft.invalid" });
});

it("drops the answers still on their way once it closed", async () => {
  await stage(dir, "a", null, title("A"));
  const { session, asked } = opened();
  const open = session.open();
  session.close();
  await open;
  expect(asked.reviews).toEqual([]);
  expect(session.get().drafts).toBeNull();
});

it.each(["project.unsaved", "agentAccess.blocked", "tool.failed"])(
  "writes only what the creator left on after a refused Accept (%s)",
  async (code) => {
    await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
    const { session, accept } = opened();
    await session.open();
    await session.toggle(0, false);
    await session.run(async () => code);
    expect(session.get().refused).toBe(code);
    expect(await accept()).toMatchObject({ id: "a", text: hello, w: 340, asksAbout: 1 });
  },
);

it("keeps what is off when the draft grew, and says that it changed", async () => {
  const first = await stage(dir, "a", null, title("A"));
  const { session, accept } = opened();
  await session.open();
  await session.toggle(0, false);
  expect(session.get().refused).toBe("");
  await stage(dir, "a", first, width(340));
  await session.run(async () => "draft.changed");
  expect(await accept()).toBeNull();
  // another choice doesn't say that they looked
  await session.toggle(0, true);
  await session.toggle(0, false);
  expect(await accept()).toBeNull();
  looked(session);
  expect(await accept()).toMatchObject({ id: "a", text: hello, w: 340, asksAbout: 1 });
});

it("stays on the draft it showed when another one is listed before it", async () => {
  await stage(dir, "a", null, title("A"));
  const { session, accept } = opened();
  await session.open();
  for (let i = 0; (await firstRow()) === "Agent/a"; i++)
    await stage(dir, `n${i}`, null, title("New"));
  await session.run(async () => "project.unsaved");
  expect(await accept()).toMatchObject({ id: "a", text: "A" });
});

it("has no draft ready for a second Accept after one was accepted or discarded", async () => {
  await stage(dir, "a", null, title("A"));
  await stage(dir, "b", null, title("B"));
  const { session, accept } = opened();
  await session.open();
  await session.run(async () => {
    await accept(true);
    return "";
  });
  expect(session.get()).toMatchObject({ drafts: [{}], look: undefined, refused: "", failed: "" });
  expect(await accept()).toBeNull();
});

it("offers only the drafts left while the list after an accept loads", async () => {
  await stage(dir, "a", null, title("A"));
  await stage(dir, "b", null, title("B"));
  const { session, accept } = opened();
  await session.open();
  const ended = session.get().picked;
  const run = session.run(async () => {
    await accept(true);
    return "";
  });
  await new Promise<void>((done) => {
    const off = session.subscribe(() => {
      if (session.get().busy) return;
      off();
      done();
    });
  });
  const left = session.get().drafts?.map(rowOf) ?? [];
  expect(left).toEqual([ended === "Agent/a" ? "Agent/b" : "Agent/a"]);
  // a click before the list is there
  await session.pick(left[0] as string);
  await run;
  expect(session.get()).toMatchObject({ picked: left[0], look: { changed: 0 }, refused: "" });
});

it("lists again when the project changes while the list after an accept loads", async () => {
  const revision = await stage(dir, "a", null, title("A"));
  const { drafts, reviewDraft } = draftApi(dir);
  let changed: Promise<void> | undefined;
  let lists = 0;
  const session = draftSession({
    drafts: () => {
      if (++lists === 2) changed = Promise.resolve().then(() => session.projectChanged());
      return drafts();
    },
    reviewDraft,
  });
  await session.open();
  expect(session.get().drafts).toHaveLength(1);
  await session.run(async () => {
    await discardForCreator(dir, { agent: "Agent", id: "a" }, revision);
    return "";
  });
  await changed;
  expect(session.get()).toMatchObject({ drafts: [], asking: false, failed: "" });
  expect(lists).toBe(3);
});

it("keeps Proposed when the project goes back to the value the draft started from", async () => {
  await stage(dir, "a", null, title("A"));
  writeProject(dir, "Mine");
  const { session, accept, statuses } = opened();
  await session.open();
  await session.toggle(0, true);
  writeProject(dir);
  await session.projectChanged();
  expect(statuses()).toEqual(["selected"]);
  looked(session);
  expect(await accept()).toMatchObject({ text: "A", asksAbout: 0 });
});

it("goes back to Current, and waits for a look, when the value compared with changed", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  writeProject(dir, "Mine");
  const { session, accept, statuses } = opened();
  await session.open();
  await session.toggle(0, true);
  writeProject(dir, "Mine again");
  await session.projectChanged();
  expect(statuses()).toEqual(["conflict", "selected"]);
  expect(await accept()).toBeNull();
  looked(session);
  expect(await accept()).toMatchObject({ id: "a", text: "Mine again", w: 340, asksAbout: 1 });
});

it("waits for a look when a change comes on because the clash is gone", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  writeProject(dir, "Mine");
  const { session, accept, statuses } = opened();
  await session.open();
  expect(statuses()).toEqual(["conflict", "selected"]);
  writeProject(dir);
  await session.projectChanged();
  expect(statuses()).toEqual(["selected", "selected"]);
  expect(await accept()).toBeNull();
});

it.each([
  ["a refused Accept", 0],
  ["a choice", 2],
])("waits for a look when the components changed with %s", async (_, nth) => {
  await stage(dir, "a", await stage(dir, "a", null, width(340)), pics(2));
  writeProject(dir, undefined, "images/other.png");
  const { session, accept, statuses } = opened((n) => {
    if (n === nth) declareCard("texts");
    return undefined;
  });
  await session.open();
  expect(statuses()).toEqual(["selected", "blocked"]);
  if (nth === 0) {
    declareCard("texts");
    await session.run(async () => "draft.reviewChanged");
  } else await session.toggle(0, false);
  expect([session.get().look?.changed, await accept()]).toEqual([1, null]);
});

it.each([true, false])(
  "waits for a look when a choice brings on what changed unseen (heard of: %s)",
  async (heard) => {
    // the second change needs the first, and can't go in while the pictures are images
    await stage(dir, "a", await stage(dir, "a", null, pics(0)), pics(2));
    writeProject(dir, undefined, "images/other.png");
    const { session, accept, statuses } = opened();
    await session.open();
    expect(statuses()).toEqual(["selected", "blocked"]);
    await session.toggle(0, false);
    expect(statuses()).toEqual(["skipped", "blocked"]);
    declareCard("texts");
    if (heard) await session.projectChanged();
    expect([statuses(), session.get().look?.changed]).toEqual([["skipped", "blocked"], 0]);
    await session.toggle(0, true);
    expect(statuses()).toEqual(["selected", "selected"]);
    expect([session.get().look?.changed, await accept()]).toEqual([1, null]);
  },
);

it("asks once for a choice, and for no look when it alone brings on another change", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), title("B"));
  const { session, asked, canAccept, statuses } = opened();
  await session.open();
  await session.toggle(0, false);
  expect(statuses()).toEqual(["skipped", "blocked"]);
  await session.toggle(0, true);
  expect(statuses()).toEqual(["selected", "selected"]);
  expect([asked.reviews.length, canAccept()]).toEqual([3, true]);
});

it("asks for no look when a choice meets a change that shows nothing else", async () => {
  await stage(dir, "a", await stage(dir, "a", null, width(340)), height(77));
  const { session, accept } = opened();
  await session.open();
  writeProject(dir, "Mine");
  await session.toggle(0, false);
  expect(await accept()).toMatchObject({ text: "Mine", h: 77, asksAbout: 1 });
});

it("takes a look only for the change that was on screen", async () => {
  const first = await stage(dir, "a", null, title("A"));
  const { session, canAccept } = opened();
  await session.open();
  const second = await stage(dir, "a", first, width(340));
  await session.pick("Agent/a");
  const began = session.get().look?.changed ?? 0;
  await stage(dir, "a", second, height(77));
  await session.pick("Agent/a");
  session.looked(began);
  expect([session.get().look?.changed, canAccept()]).toEqual([2, false]);
  looked(session);
  expect(canAccept()).toBe(true);
});

it.each([
  ["another one", [title("Other")]],
  ["the same in another order", [width(340), title("A")]],
])("waits for a look when the draft was replaced with %s", async (_, calls) => {
  const revision = await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  const { session, accept } = opened();
  await session.open();
  await session.toggle(0, false);
  await discardForCreator(dir, { agent: "Agent", id: "a" }, revision);
  rmSync(join(dir, ".kinetic", "drafts"), { recursive: true });
  await stage(dir, "a", null, ...calls);
  await session.projectChanged();
  expect(await accept()).toBeNull();
});

it("keeps the choices of each draft over a look at another, and what changed meanwhile", async () => {
  const a = await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  await stage(dir, "b", null, title("B"));
  const { session, accept, statuses } = opened();
  await session.open();
  await session.pick("Agent/a");
  // not reviewed yet when the creator looks elsewhere
  void session.toggle(0, false);
  await session.pick("Agent/b");
  expect(statuses()).toEqual(["selected"]);
  await session.pick("Agent/a");
  expect(statuses()).toEqual(["skipped", "selected"]);
  await session.pick("Agent/b");
  await stage(dir, "a", a, height(77));
  await session.pick("Agent/a");
  expect(await accept()).toBeNull();
  looked(session);
  expect(await accept()).toMatchObject({ id: "a", text: hello, w: 340, h: 77, asksAbout: 1 });
});

it("picks no other draft when the one on screen is gone, and says so", async () => {
  const revision = await stage(dir, "a", null, title("A"));
  const { session, accept } = opened();
  await session.open();
  await stage(dir, "b", null, title("B"));
  await discardForCreator(dir, { agent: "Agent", id: "a" }, revision);
  await session.run(async () => "draft.missing");
  expect(chosenOf(session.get())).toBeUndefined();
  expect(session.get().refused).toBe("draft.missing");
  expect(await accept()).toBeNull();
  await session.pick("Agent/b");
  expect(await accept()).toMatchObject({ id: "b", text: "B" });
});

it("says that the drafts didn't load, and loads them on another try", async () => {
  await stage(dir, "a", null, title("A"));
  let fails = true;
  const { drafts, reviewDraft } = draftApi(dir);
  const session = draftSession({
    drafts: () => (fails ? Promise.reject(new Error("ipc")) : drafts()),
    reviewDraft,
  });
  await session.open();
  expect(session.get()).toMatchObject({ drafts: null, asking: false, failed: "drafts.unloaded" });
  fails = false;
  await session.open();
  expect(session.get()).toMatchObject({ picked: "Agent/a", failed: "" });
  expect(acceptable(session.get())).toBe(true);
});

it("opens on Draft and shows it through every choice, until the creator picks Current", async () => {
  await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  const { session } = opened();
  const version = () => session.get().version;
  expect(version()).toBe("draft");
  await session.open();
  await session.toggle(0, false);
  expect(version()).toBe("draft");
  session.show("current");
  await session.toggle(0, true);
  expect(version()).toBe("current");
  // another table of components alone is no other draft or project
  session.show("draft");
  declareCard("texts");
  await session.projectChanged();
  expect(version()).toBe("draft");
});

it.each(["the draft", "the project"])("goes back to Current when %s changed", async (what) => {
  const first = await stage(dir, "a", null, title("A"));
  const { session } = opened();
  await session.open();
  if (what === "the draft") await stage(dir, "a", first, width(340));
  else writeProject(dir, "Mine");
  await session.projectChanged();
  expect(session.get().version).toBe("current");
  // it can be drawn: the creator goes back to it when they want
  expect(undrawnOf(session.get())).toBeUndefined();
  session.show("draft");
  expect(session.get().version).toBe("draft");
});

it("goes back to Current once the draft was accepted, discarded or gone, and opens the next on Draft", async () => {
  await stage(dir, "a", null, title("A"));
  await stage(dir, "b", null, title("B"));
  const { session } = opened();
  await session.open();
  await session.run(async () => "agentAccess.blocked");
  expect(session.get().version).toBe("draft");
  const versions = new Set<string>();
  const off = session.subscribe(() => {
    if (!session.get().busy) versions.add(session.get().version);
  });
  await session.run(async () => "");
  off();
  expect([...versions]).toEqual(["current"]);
  session.show("draft");
  expect(session.get().version).toBe("current");
  await session.pick("Agent/a");
  expect(session.get().version).toBe("draft");
  const draft = chosenOf(session.get());
  if (!draft || !("revision" in draft)) throw new Error("no draft");
  await discardForCreator(dir, { agent: "Agent", id: "a" }, draft.revision);
  await session.projectChanged();
  expect(session.get().version).toBe("current");
});

it("keeps Draft off with the reason while its review fails", async () => {
  await stage(dir, "a", null, title("A"));
  const { session } = opened((n) => (n === 2 ? no("draft.invalid") : undefined));
  await session.open();
  await session.projectChanged();
  expect(session.get().version).toBe("current");
  expect(undrawnOf(session.get())).toEqual({ code: "draft.invalid", detail: "" });
  session.show("draft");
  expect(session.get().version).toBe("current");
  await session.projectChanged();
  expect(undrawnOf(session.get())).toBeUndefined();
  session.show("draft");
  expect(session.get().version).toBe("draft");
});

it("goes back to Current when the draft on screen can't be drawn, until its next review", async () => {
  await stage(dir, "a", null, title("A"));
  const { session } = opened();
  await session.open();
  const seen = session.get().look?.review as DraftReview;
  await session.projectChanged();
  // the drawing of an earlier review says nothing about this one
  session.undrawable(seen, "draft.notDrawn");
  expect(session.get().version).toBe("draft");
  session.undrawable(session.get().look?.review as DraftReview, "draft.notDrawn", "Bad file");
  expect(session.get().version).toBe("current");
  expect(undrawnOf(session.get())).toEqual({ code: "draft.notDrawn", detail: "Bad file" });
  session.show("draft");
  expect(session.get().version).toBe("current");
  await session.toggle(0, false);
  expect(undrawnOf(session.get())).toBeUndefined();
});

it("turns on what a change needs in one step, and counts the other rows that went on or off", async () => {
  const a = await stage(dir, "a", null, title("A"));
  const b = await stage(dir, "a", a, title("B"));
  await stage(dir, "a", b, title("C"));
  const { session, asked, statuses } = opened();
  await session.open();
  expect(session.get().moved).toBeUndefined();
  await session.toggle(0, false);
  expect(statuses()).toEqual(["skipped", "blocked", "blocked"]);
  expect(session.get().moved).toEqual({ on: 0, off: 2 });
  await session.toggle(0, true);
  expect(session.get().moved).toEqual({ on: 2, off: 0 });
  await session.toggle([0, 1], false);
  expect(session.get().moved).toEqual({ on: 0, off: 1 });
  const before = asked.reviews.length;
  const turning = session.toggle([0, 1], true);
  // cleared first, so that two turns with the same count are both read out
  expect(session.get().moved).toBeUndefined();
  await turning;
  expect(asked.reviews.length).toBe(before + 1);
  expect(statuses()).toEqual(["selected", "selected", "selected"]);
  expect(session.get().moved).toEqual({ on: 1, off: 0 });
  // not the creator's own turn
  await session.projectChanged();
  expect(session.get().moved).toBeUndefined();
});
