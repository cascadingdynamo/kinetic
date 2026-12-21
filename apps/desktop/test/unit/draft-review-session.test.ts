/** When the draft review dialog asks main for a list or a review, on real drafts (#401). */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createOperationContext, exampleProject, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, expect, it } from "vitest";
import { DraftError, draftRefusal, listDrafts } from "../../src/main/agent-drafts.js";
import { reviewForCreator } from "../../src/main/draft-review.js";
import { readDraftView } from "../../src/main/draft-view.js";
import type { DraftChoice, DraftReview } from "../../src/shared/bridge.js";
import { acceptable } from "../../src/ui/drafts/review-model.js";
import { draftSession } from "../../src/ui/drafts/review-session.js";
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
function opened(answer: (nth: number) => Answer | undefined | Promise<never> = () => undefined) {
  const asked = { lists: 0, reviews: [] as { id: string; choices: DraftChoice[] }[] };
  const session = draftSession({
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
  });
  const canAccept = () => {
    const { review, reviewedFor, choices } = session.get();
    return acceptable(review, reviewedFor, choices);
  };
  const statuses = () => session.get().review?.steps.map((s) => s.change.status);
  // an answer that asked again would do so after this
  const settle = () => new Promise((done) => setTimeout(done, 30));
  return { session, asked, canAccept, statuses, settle };
}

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
  expect(statuses()).toEqual(["selected", "selected"]);
  expect(canAccept()).toBe(true);
  // their choice is gone, and the dialog says so
  expect(session.get().refused).toBe("draft.changed");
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
