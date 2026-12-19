import { canonicalShortcut, eventToShortcut } from "../../commands/keys.js";
import { getCommands, shortcutIn } from "../../commands/registry.js";
import type { Draft } from "./draft.js";

export interface History {
  past: Draft[];
  now: Draft;
  future: Draft[];
  live?: Draft;
}

export const history = (now: Draft): History => ({ past: [], now, future: [] });

/** Scrubs and drawing share one transient draft. A selection change never consumes an undo. */
export function step(
  state: History,
  change: Draft | "undo" | "redo" | "commit" | "cancel",
  mode?: "preview",
): History {
  const { past, now, future, live } = state;
  if (change === "cancel") return { past, now, future };
  if (change === "undo") {
    const prev = past.at(-1);
    return prev ? { past: past.slice(0, -1), now: prev, future: [now, ...future] } : state;
  }
  if (change === "redo") {
    const next = future[0];
    return next ? { past: [...past, now], now: next, future: future.slice(1) } : state;
  }
  const next = change === "commit" ? live : change;
  if (!next) return state;
  if (mode === "preview") return { ...state, live: next };
  if (next.set === now.set || JSON.stringify(next.set) === JSON.stringify(now.set))
    return { past, now: next, future };
  return { past: [...past.slice(-99), now], now: next, future: [] };
}

type Key = Pick<
  KeyboardEvent,
  "key" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey" | "defaultPrevented" | "isComposing"
>;

/** The editor borrows the project keys even when the project itself has nothing to undo. */
export function historyKeys(direction: "undo" | "redo") {
  const command = getCommands().find((c) => c.id === `app.${direction}`);
  if (!command) return [];
  const { shortcut, altShortcuts = [] } = shortcutIn(command);
  return (shortcut ? [shortcut, ...altShortcuts] : altShortcuts).map(canonicalShortcut);
}

/** Only a focused row or the screen owns deletion and nudges. Leave text undo to the browser. */
export function keyAction(e: Key, from: "field" | "control" | "row" | "canvas") {
  if (e.isComposing || e.defaultPrevented || e.altKey || from === "field") return;
  if (e.metaKey || e.ctrlKey) {
    const key = eventToShortcut(e);
    if (key && historyKeys("undo").includes(key)) return "undo";
    if (key && historyKeys("redo").includes(key)) return "redo";
    return;
  }
  if (from === "control") return;
  if (e.key === "Delete" || e.key === "Backspace") return "remove";
  const by = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case "ArrowLeft":
      return { dx: -by, dy: 0 };
    case "ArrowRight":
      return { dx: by, dy: 0 };
    case "ArrowUp":
      return { dx: 0, dy: -by };
    case "ArrowDown":
      return { dx: 0, dy: by };
  }
}
