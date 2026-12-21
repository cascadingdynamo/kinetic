/** When the draft review dialog asks main for a list or a review, on real drafts (#401). */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createOperationContext,
  exampleProject,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, expect, it } from "vitest";
import { DraftError, draftRefusal, listDrafts } from "../../src/main/agent-drafts.js";
import {
  acceptanceHooks,
  discardForCreator,
  reviewForCreator,
} from "../../src/main/draft-review.js";
import { readDraftView } from "../../src/main/draft-view.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import type { DraftChoice, DraftReview } from "../../src/shared/bridge.js";
import { acceptable, countsOf, rowsOf } from "../../src/ui/drafts/review-model.js";
import { chosenOf, draftSession, type Kept, rowOf } from "../../src/ui/drafts/review-session.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Answer = DraftReview | { refusal: { code: string; message: string } };
const ctx = createOperationContext();
const title = (value: string) => ({
  type: "setProp",
  payload: { clip: "title", path: ["props", "text"], value },
});
const width = { type: "setProp", payload: { clip: "box", path: ["props", "w"], value: 340 } };
const no = (code: string) => ({ refusal: { code, message: "" } });
let dir: string;
beforeEach(() => {
  dir = realTempDir("kinetic-draft-session-");
  writeFileSync(join(dir, "project.json"), JSON.stringify(exampleProject()));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function stage(id: string, revision: string | null, ...calls: OperationCall[]) {
  const view = await readDraftView(dir, { agent: "Agent", id }, revision, ctx);
  const r = await view.stage(calls, { allowed: async () => true });
  if ("problem" in r || !r.revision) throw new Error("not staged");
  return r.revision;
}

/** A session on the drafts in `dir`. `answer` stands in for a review when it gives one; `asked`
    counts the lists and keeps what each review was asked for. */
function opened(
  answer: (nth: number) => Answer | undefined | Promise<never> = () => undefined,
  kept?: Kept,
) {
  const asked = { lists: 0, reviews: [] as { id: string; choices: DraftChoice[] }[] };
  const session = draftSession(
    {
      drafts: () => {
        asked.lists++;
        return listDrafts(dir) as ReturnType<Parameters<typeof draftSession>[0]["drafts"]>;
      },
      reviewDraft: async (agent, id, revision, choices) => {
        asked.reviews.push({ id, choices });
        const given = await answer(asked.reviews.length);
        if (given) return given;
        try {
          return await reviewForCreator(dir, { agent, id }, revision, choices, ctx);
        } catch (e) {
          if (e instanceof DraftError) return { refusal: draftRefusal(e.code) };
          throw e;
        }
      },
    },
    kept,
  );
  const canAccept = () => {
    const { review, reviewedFor, choices } = session.get();
    return acceptable(review, reviewedFor, choices);
  };
  const statuses = () => session.get().review?.steps.map((s) => s.change.status);
  // an answer that asked again would do so after this
  const settle = () => new Promise((done) => setTimeout(done, 30));
  /** What Accept writes now, as the dialog sends it: null when it is off, else the title and width
      project.json then has and how many changes it asks about first. */
  const accept = async () => {
    const state = session.get();
    const { review, reviewedFor, choices } = state;
    const draft = chosenOf(state);
    if (!draft || !("revision" in draft) || !acceptable(review, reviewedFor, choices)) return null;
    const { agent, id } = draft;
    const { revision, project, ids, calls } = review;
    const r = await applyProjectBatch(
      dir,
      calls,
      {},
      undefined,
      undefined,
      seededContext(ctx, ids),
      undefined,
      acceptanceHooks(
        dir,
        { agent, id, revision, project, choices: review.steps.map((_, i) => choices[i] ?? null) },
        calls,
        ids,
        ctx,
        async () => ({ values: {} }) as never,
      ),
    );
    if ("problem" in r) return { refused: r.refusal?.code };
    return { id, ...values(), asksAbout: countsOf(rowsOf(review)).dropped };
  };
  return { session, asked, canAccept, statuses, settle, accept };
}

type Doc = { tracks: { clips: { id: string; props: Record<string, unknown> }[] }[] };
const clip = (d: Doc, id: string) =>
  d.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.props ?? {};
const values = () => {
  const d = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
  return { text: clip(d, "title").text, w: clip(d, "box").w };
};
/** The creator's own edit of the title; none puts the project back as it was. */
function ownTitle(text?: string) {
  const d = JSON.parse(JSON.stringify(exampleProject()));
  if (text !== undefined) clip(d, "title").text = text;
  writeFileSync(join(dir, "project.json"), JSON.stringify(d));
}
/** The row listed first: the names of the files are hashes. */
const firstRow = async () => rowOf((await listDrafts(dir))[0] as never);
const hello = "Hello";

it("asks once for a review that always fails, and again only on an event", async () => {
  await stage("a", null, title("A"));
  for (const answer of [() => no("draft.invalid"), () => Promise.reject(new Error("ipc"))]) {
    const { session, asked, settle } = opened(answer);
    await session.open();
    await settle();
    expect(asked).toMatchObject({ lists: 1, reviews: [{ choices: [] }] });
    expect(session.get()).toMatchObject({ review: null, failed: expect.stringMatching(/./) });
    await session.projectChanged();
    await settle();
    expect(asked.reviews).toHaveLength(2);
  }
});

it("goes back to the reviewed choices when a choice's review fails, so Accept works", async () => {
  await stage("a", await stage("a", null, title("A")), width);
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
  await stage("a", null, title("A"));
  const { session, canAccept } = opened();
  await session.open();
  for (const code of ["agentAccess.blocked", "project.unsaved", "draft.reviewChanged"]) {
    session.begin();
    expect(session.get()).toMatchObject({ busy: true, refused: "" });
    // the project as Accept wrote it: the end reviews it
    await session.projectChanged();
    await session.end(code);
    // reviewed again, also after another change of the project, and it is still there
    await session.projectChanged();
    expect(canAccept()).toBe(true);
    expect(session.get()).toMatchObject({ busy: false, refused: code });
  }
  await session.toggle(0, false);
  expect(session.get().refused).toBe("");
});

it.each([1, 8])("recovers in one list when a draft changed during a choice, of %i", async (n) => {
  const revision = await stage("a", null, title("A"));
  for (let i = 1; i < n; i++) await stage(`o${i}`, null, title(`O${i}`));
  const { session, asked, canAccept, statuses, settle } = opened();
  await session.open();
  await session.pick("Agent/a");
  const before = { lists: asked.lists, reviews: asked.reviews.length };
  await stage("a", revision, width);
  // as in the dialog: the project's document can change at the same moment
  await Promise.all([session.toggle(0, false), session.projectChanged()]);
  await settle();
  expect(asked.lists - before.lists).toBe(1);
  expect(asked.reviews.length - before.reviews).toBeLessThanOrEqual(3);
  // their choice stays, and the dialog says that there is more to look at
  expect(statuses()).toEqual(["skipped", "selected"]);
  expect(canAccept()).toBe(true);
  expect(session.get().refused).toBe("draft.reviewChanged");
});

it("stops listing a draft that changes under every review", async () => {
  await stage("a", null, title("A"));
  const { session, asked, settle } = opened(() => no("draft.changed"));
  await session.open();
  await settle();
  expect(asked.lists).toBe(4);
  expect(session.get()).toMatchObject({ review: null, failed: "draft.changed" });
});

it("never sends one draft's choices for another", async () => {
  await stage("a", await stage("a", null, title("A")), width);
  await stage("b", null, title("B"));
  const { session, asked } = opened((n) => (n === 4 ? no("draft.invalid") : undefined));
  await session.open();
  await session.pick("Agent/a");
  await session.toggle(0, false);
  await session.pick("Agent/b");
  expect(asked.reviews.at(-1)).toEqual({ id: "b", choices: [] });
  expect(session.get()).toMatchObject({ choices: [], reviewedFor: null, failed: "draft.invalid" });
});

it("drops the answers still on their way once it closed", async () => {
  await stage("a", null, title("A"));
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
    await stage("a", await stage("a", null, title("A")), width);
    const { session, accept } = opened();
    await session.open();
    await session.toggle(0, false);
    session.begin();
    await session.end(code);
    expect(session.get().refused).toBe(code);
    expect(await accept()).toEqual({ id: "a", text: hello, w: 340, asksAbout: 1 });
  },
);

it("keeps what is off when the draft grew, and says that it changed", async () => {
  const first = await stage("a", null, title("A"));
  const { session, accept } = opened();
  await session.open();
  await session.toggle(0, false);
  expect(session.get().refused).toBe("");
  await stage("a", first, width);
  session.begin();
  await session.end("draft.changed");
  expect(session.get().refused).toBe("draft.reviewChanged");
  expect(await accept()).toEqual({ id: "a", text: hello, w: 340, asksAbout: 1 });
});

it("shows a replaced change as a new one, and says so", async () => {
  const revision = await stage("a", null, title("A"));
  const { session, accept } = opened();
  await session.open();
  await session.toggle(0, false);
  await discardForCreator(dir, { agent: "Agent", id: "a" }, revision);
  rmSync(join(dir, ".kinetic", "drafts"), { recursive: true });
  await stage("a", null, title("Other"));
  await session.projectChanged();
  expect(session.get().refused).toBe("draft.reviewChanged");
  expect(await accept()).toMatchObject({ text: "Other", asksAbout: 0 });
});

it("stays on the draft it showed when another one is listed before it", async () => {
  await stage("a", null, title("A"));
  const { session, accept } = opened();
  await session.open();
  for (let i = 0; (await firstRow()) === "Agent/a"; i++) await stage(`n${i}`, null, title("New"));
  session.begin();
  await session.end("project.unsaved");
  expect(await accept()).toMatchObject({ id: "a", text: "A" });
});

it("picks no other draft when the one on screen is gone, and says so", async () => {
  const revision = await stage("a", null, title("A"));
  const { session, accept } = opened();
  await session.open();
  await stage("b", null, title("B"));
  await discardForCreator(dir, { agent: "Agent", id: "a" }, revision);
  session.begin();
  await session.end("draft.missing");
  expect(chosenOf(session.get())).toBeUndefined();
  expect(session.get().refused).toBe("draft.reviewChanged");
  expect(await accept()).toBeNull();
  await session.pick("Agent/b");
  expect(await accept()).toMatchObject({ id: "b", text: "B" });
});

it("has no draft ready for a second Accept after one was accepted or discarded", async () => {
  await stage("a", null, title("A"));
  await stage("b", null, title("B"));
  const { session, accept } = opened();
  await session.open();
  session.begin();
  await accept();
  await session.end();
  expect(session.get()).toMatchObject({ drafts: [{}], review: null, refused: "", failed: "" });
  expect(await accept()).toBeNull();
});

it("keeps the choices of each draft, also over a look at another and a closed dialog", async () => {
  await stage("a", await stage("a", null, title("A")), width);
  await stage("b", null, title("B"));
  const kept: Kept = new Map();
  const one = opened(undefined, kept);
  await one.session.open();
  await one.session.pick("Agent/a");
  // not reviewed yet when the creator looks elsewhere
  void one.session.toggle(0, false);
  await one.session.pick("Agent/b");
  expect(one.statuses()).toEqual(["selected"]);
  await one.session.pick("Agent/a");
  expect(one.statuses()).toEqual(["skipped", "selected"]);
  one.session.close();
  const two = opened(undefined, kept);
  await two.session.open();
  await two.session.pick("Agent/a");
  expect(await two.accept()).toEqual({ id: "a", text: hello, w: 340, asksAbout: 1 });
});

it("never turns a change on by itself: Current stays when the project goes back", async () => {
  await stage("a", await stage("a", null, title("A")), width);
  ownTitle("Mine");
  const { session, accept, statuses } = opened();
  await session.open();
  expect(statuses()).toEqual(["conflict", "selected"]);
  ownTitle();
  await session.projectChanged();
  expect(await accept()).toEqual({ id: "a", text: hello, w: 340, asksAbout: 1 });
});

it("keeps Proposed when the project goes back to the value the draft started from", async () => {
  await stage("a", null, title("A"));
  ownTitle("Mine");
  const { session, accept, statuses } = opened();
  await session.open();
  await session.toggle(0, true);
  ownTitle();
  await session.projectChanged();
  expect(statuses()).toEqual(["selected"]);
  expect(await accept()).toMatchObject({ text: "A", asksAbout: 0 });
});

it("goes back to Current, and says so, when the value compared with changed", async () => {
  await stage("a", await stage("a", null, title("A")), width);
  ownTitle("Mine");
  const { session, accept, statuses } = opened();
  await session.open();
  await session.toggle(0, true);
  ownTitle("Mine again");
  await session.projectChanged();
  expect(statuses()).toEqual(["conflict", "selected"]);
  expect(session.get().refused).toBe("draft.reviewChanged");
  expect(await accept()).toEqual({ id: "a", text: "Mine again", w: 340, asksAbout: 1 });
});

it("takes a choice made while the project changed as the creator's", async () => {
  await stage("a", await stage("a", null, title("A")), width);
  const { session, accept } = opened();
  await session.open();
  await session.toggle(0, false);
  await session.toggle(1, false);
  ownTitle("Hello");
  writeFileSync(join(dir, "project.json"), `${readFileSync(join(dir, "project.json"), "utf8")}\n`);
  await session.toggle(1, true);
  expect(await accept()).toEqual({ id: "a", text: hello, w: 340, asksAbout: 1 });
});
