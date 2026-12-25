/** The asset chosen in the Assets panel: what its commands act on, and Find File… when its file is
    missing. */
import { commandStatesChanged } from "../../commands/registry.js";
import type { AssetRow } from "./assets-view.js";

export type Chosen = Pick<AssetRow, "id" | "uses" | "kind" | "file" | "fullName">;
let chosen: Chosen | null = null;
export const chosenAsset = (): Chosen | null => chosen;

/** The list says which row the keyboard or a click was on last, null without one. */
export function setChosenAsset(row: Chosen | null): void {
  const told = ["id", "uses", "kind", "file", "fullName"] as const;
  if (told.every((k) => row?.[k] === chosen?.[k])) return;
  chosen = row;
  commandStatesChanged();
}
