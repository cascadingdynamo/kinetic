/** Real drafts and main's own review and accept for the draft review tests (#401), without IPC. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { p } from "@kinetic/engine";
import {
  createOperationContext,
  exampleProject,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { DraftError, draftRefusal, listDrafts } from "../../src/main/agent-drafts.js";
import {
  acceptanceHooks,
  discardForCreator,
  reviewForCreator,
} from "../../src/main/draft-review.js";
import { readDraftView } from "../../src/main/draft-view.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import type { StoredSettings } from "../../src/shared/agent-access.js";
import type { DraftAcceptance, DraftChoice, KineticBridge } from "../../src/shared/bridge.js";

const ctx = createOperationContext();
/** The project's component Card, whose `pics` are images or, once an agent edited its file, texts. */
export function declareCard(pics: "images" | "texts") {
  const item = pics === "images" ? p.asset({ kind: "image" }) : p.text({});
  ctx.components = new Map([["Card", { props: { pics: p.list(item, { default: [] }) } }]]);
}
declareCard("images");
const setProp = (clip: string, prop: string, value: unknown): OperationCall => ({
  type: "setProp",
  payload: { clip, path: ["props", prop], value },
});
export const title = (value: string) => setProp("title", "text", value);
export const width = (value: number) => setProp("box", "w", value);
export const height = (value: number) => setProp("box", "h", value);
/** The logo `n` times. While these are images, it can't go in once the creator replaced the logo. */
export const pics = (n: number) => setProp("card", "pics", Array(n).fill("logo"));

type Clip = { id: string; props: Record<string, unknown> };
type Doc = { tracks: { clips: Clip[] }[]; assets: { id: string; path: string }[] };
const propsOf = (d: Doc, id: string) =>
  d.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.props ?? {};
/** What the calls above write. */
export function valuesIn(dir: string) {
  const d = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
  const { w, h } = propsOf(d, "box");
  return { text: propsOf(d, "title").text, w, h, pics: propsOf(d, "card").pics };
}
/** The example project with a Card, and the creator's own title and logo when there are any. */
export function writeProject(dir: string, text?: string, logo?: string) {
  const d = JSON.parse(JSON.stringify(exampleProject()));
  d.tracks[1].clips.push({ id: "card", component: "Card", from: 200, duration: 20, props: {} });
  if (text !== undefined) propsOf(d, "title").text = text;
  if (logo !== undefined) d.assets.find((a: { id: string }) => a.id === "logo").path = logo;
  writeFileSync(join(dir, "project.json"), JSON.stringify(d));
}

export async function stage(
  dir: string,
  id: string,
  revision: string | null,
  ...calls: OperationCall[]
) {
  const view = await readDraftView(dir, { agent: "Agent", id }, revision, ctx);
  const r = await view.stage(calls, { allowed: async () => true });
  if ("problem" in r || !r.revision) throw new Error("not staged");
  return r.revision;
}

const refused = (e: unknown) => {
  if (e instanceof DraftError) return { refusal: draftRefusal(e.code) };
  throw e;
};
type Api = Pick<KineticBridge["project"], "drafts" | "reviewDraft" | "discardDraft">;
export const draftApi = (dir: string): Api => ({
  drafts: () => listDrafts(dir) as ReturnType<Api["drafts"]>,
  reviewDraft: (agent, id, revision, choices) =>
    reviewForCreator(dir, { agent, id }, revision, choices as DraftChoice[], ctx).catch(refused),
  discardDraft: (agent, id, revision) =>
    discardForCreator(dir, { agent, id }, revision).then(() => ({ ok: true as const }), refused),
});

/** The accept of `calls` as main writes it: under the lock, only as reviewed. */
export const acceptIn = (
  dir: string,
  calls: OperationCall[],
  ids: readonly string[],
  draft: DraftAcceptance,
) =>
  applyProjectBatch(
    dir,
    calls,
    {},
    undefined,
    undefined,
    seededContext(ctx, ids),
    undefined,
    acceptanceHooks(dir, draft, calls, ids, ctx, async () => ({ values: {} }) as StoredSettings),
  );
