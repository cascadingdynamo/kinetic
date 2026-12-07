/**
 * A menu's open state that belongs to what it acts on (#277 M13). It closes once `owner` changes
 * (another clip selected, by you or an agent), so a menu opened for one clip never acts on another,
 * and stays closed when the first owner comes back. Every Inspector menu that acts on the
 * selection opens through it.
 */
import { useState } from "react";

export function useMenuFor<T>(owner: string): [T | null, (open: T | null) => void] {
  const [state, setState] = useState<{ owner: string; open: T } | null>(null);
  // Forget a menu of another owner during render (React's "adjust state on a prop change"), so
  // selecting its clips again doesn't bring it back.
  if (state !== null && state.owner !== owner) setState(null);
  const open = state !== null && state.owner === owner ? state.open : null;
  return [open, (next) => setState(next === null ? null : { owner, open: next })];
}

/** The owner of a menu that acts on `clips`: their ids, in order. */
export const clipsOwner = (clips: readonly { clip: { id: string } }[]): string =>
  JSON.stringify(clips.map((c) => c.clip.id));
