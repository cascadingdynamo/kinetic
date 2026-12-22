/**
 * The status bar's count of agents' drafts that wait for the creator (#401), one Kinetic can't read
 * included. Main says when they may have changed (`onDrafts`) and is asked again: never a poll. A
 * click opens the review; nothing opens by itself.
 */
import { useEffect, useState } from "react";
import type { KineticBridge } from "../../shared/bridge.js";
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { AgentIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { Announce } from "../look/kit/VisuallyHidden.js";

export interface Waiting {
  files: readonly string[];
  /** The count a screen reader hears: as it was when a draft last arrived, 0 once one went. */
  said: number;
  /** How many times drafts arrived: each is heard, also when the words are the same. */
  nth: number;
}
export const NONE_WAITING: Waiting = { files: [], said: 0, nth: 0 };

function after(was: Waiting, files: readonly string[]): Waiting {
  const had = new Set(was.files);
  if (files.some((f) => !had.has(f))) return { files, said: files.length, nth: was.nth + 1 };
  return { ...was, files, said: files.length < was.files.length ? 0 : was.said };
}

/** Shows what waits, now and after each change, until the returned function is called. */
export function watchDrafts(
  api: Pick<KineticBridge["project"], "waitingDrafts" | "onDrafts">,
  show: (waiting: Waiting) => void,
): () => void {
  let now = NONE_WAITING;
  // the newest ask: an answer to an earlier one is dropped
  let turn = 0;
  const ask = async () => {
    const mine = ++turn;
    // none, not the count before: that may be another project's
    const files = await api.waitingDrafts().catch(() => []);
    if (mine !== turn) return;
    now = after(now, files);
    show(now);
  };
  const off = api.onDrafts(() => void ask());
  void ask();
  return () => {
    off();
    turn++;
  };
}

function DraftStatus({ api }: { api: KineticApi }) {
  const [{ files, said, nth }, show] = useState(NONE_WAITING);
  useEffect(() => {
    const project = window.kinetic?.project;
    return project && watchDrafts(project, show);
  }, []);
  const count = files.length;
  const words = (n: number) => (n > 0 ? api.t("drafts.waiting", { count: n }) : "");
  return (
    <span data-status="drafts" data-count={count}>
      <BadgeGroup
        label={words(count)}
        onClick={() => void api.runCommand("edit.reviewDrafts")}
        announce={false}
        badges={[
          count > 0 && (
            <Badge key="drafts" name="drafts" tone="ok" icon={<AgentIcon />} count={count} />
          ),
        ]}
      />
      <Announce nth={nth}>{words(said)}</Announce>
    </span>
  );
}

/** A held slot beside the update badge's (3), right of every item that comes and goes. */
export function registerDraftStatus(api: KineticApi): Unregister {
  return api.registerStatusItem({
    id: "drafts.waiting",
    side: "right",
    order: 4,
    component: DraftStatus,
  });
}
