/**
 * What the Assets panel shows, from the open project: one row for each file it lists, how many
 * clips use it, and whether its file is there. Plain code, no page.
 */
import { clipsByAsset, createOperationContext, type Problem } from "@kinetic/project";
import { assetName, textOf } from "../../../shared/clip-name.js";
import type { ComponentTable } from "../../../shared/component-table.js";
import { fold } from "../../../shared/fold.js";
import type { AssetsSort } from "../../../shared/settings/core.js";
import { t, type UiText, userText } from "../../../shared/strings/index.js";

const KINDS = ["image", "audio", "font"] as const;
export type AssetKind = (typeof KINDS)[number];

export interface AssetRow {
  /** Its id, told apart where a file lists one id twice. */
  key: string;
  id: string;
  kind: AssetKind;
  /** Its file's name. */
  name: string;
  /** The name, or the whole path where two assets have the same name. */
  fullName: string;
  /** How many clips use it. */
  uses: number;
  /** "arriving": just added, and main hasn't read its file yet. */
  file: "ok" | "arriving" | "missing" | "unreadable";
}

export interface AssetsInput {
  doc: unknown;
  components: ComponentTable | null;
  /** Every problem of the project (`allProblems`). */
  problems: readonly Problem[];
  /** Those of them the preview's worker found: its files are there, whatever the code. */
  workerProblems: readonly Problem[];
  /** `awaitedAssets()`. */
  awaited: readonly string[];
}

/** The rows in the project's order: what came in last is at the end. */
export function assetRows(o: AssetsInput): AssetRow[] {
  const doc = o.doc as { assets?: unknown } | null | undefined;
  const list: unknown[] = Array.isArray(doc?.assets) ? doc.assets : [];
  if (list.length === 0) return [];
  const users = clipsByAsset(
    doc as Parameters<typeof clipsByAsset>[0],
    createOperationContext(o.components),
  );
  const fileOf = (id: string): AssetRow["file"] => {
    if (o.awaited.includes(id)) return "arriving";
    // a warning (a sound that is slow, or changed) stops nothing
    const found = o.problems.find((p) => p.asset === id && p.severity === "error");
    if (!found) return "ok";
    return found.code === "missing-asset-file" && !o.workerProblems.includes(found)
      ? "missing"
      : "unreadable";
  };
  const names = new Map<string, number>();
  const keys = new Set<string>();
  const rows = list.flatMap((entry, index) => {
    const a = (entry ?? {}) as Record<string, unknown>;
    const kind = KINDS.find((k) => k === a.type);
    if (typeof a.id !== "string" || !kind) return [];
    const name = assetName(a);
    names.set(name, (names.get(name) ?? 0) + 1);
    const key = keys.has(a.id) ? `${a.id}#${index}` : a.id;
    keys.add(key);
    const uses = users.get(a.id)?.length ?? 0;
    return [{ key, id: a.id, kind, name, path: textOf(a.path), uses, file: fileOf(a.id) }];
  });
  return rows.map(({ path, ...row }) => ({
    ...row,
    fullName: (names.get(row.name) ?? 0) > 1 ? (path ?? row.name) : row.name,
  }));
}

// built once: making one takes longer than sorting with it
const byName = new Intl.Collator(undefined, { numeric: true });

/** `rows` (the project's order) in the order the person chose; the newer of two equal ones first. */
export function sorted(rows: readonly AssetRow[], by: AssetsSort): AssetRow[] {
  const newest = [...rows].reverse();
  if (by === "newest") return newest;
  return newest.sort(
    (a, b) =>
      (by === "kind" ? KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) : 0) ||
      byName.compare(a.name, b.name),
  );
}

export const matching = (rows: readonly AssetRow[], query: string): AssetRow[] => {
  const q = fold(query);
  return rows.filter((r) => fold(r.name).includes(q));
};

const whyNoFile = (r: Pick<AssetRow, "file">): UiText<"description"> | undefined => {
  if (r.file === "missing") return t("assets.place.missing");
  if (r.file === "unreadable") return t("assets.place.unreadable");
  return r.file === "arriving" ? t("assets.place.arriving") : undefined;
};
/** Why it can't become a clip; undefined when it can. */
export const whyNotPlaceable = (r: AssetRow): UiText<"tooltip" | "description"> | undefined =>
  r.kind === "font" ? t("assets.place.font") : whyNoFile(r);
/** Why it can't be played by itself; undefined when it can. */
export const whyNotPlayable = (
  r: Pick<AssetRow, "kind" | "file">,
): UiText<"description"> | undefined =>
  r.kind === "audio" ? whyNoFile(r) : t("command.assets.play.notSound");
/** Why its file can't be replaced; undefined when it can. A missing one is found (Find File…). */
export const whyNotReplaceable = (r: Pick<AssetRow, "file">): UiText<"description"> | undefined =>
  r.file === "unreadable" ? undefined : whyNoFile(r);
export const placeable = (r: AssetRow): boolean => whyNotPlaceable(r) === undefined;

const plainLabel = (r: AssetRow): UiText<"aria"> => {
  const said = { name: userText(r.fullName), count: r.uses };
  if (r.kind === "image") return t("assets.row.image", said);
  if (r.kind === "audio") return t("assets.row.audio", said);
  return t("assets.row.font", said);
};

/** The row in words: its accessible name and its tooltip. */
export function assetLabel(r: AssetRow, playing = false): UiText<"aria"> {
  const row = plainLabel(r);
  if (r.file === "missing") return t("assets.row.missing", { row });
  if (r.file === "unreadable") return t("assets.row.unreadable", { row });
  return playing ? t("assets.row.playing", { row }) : row;
}

/** Which rows are in view (`to` not included) of `count` rows `rowHeight` high, scrolled by `top` in a
    box `height` high. */
export function rowsInView(o: { top: number; height: number; rowHeight: number; count: number }): {
  from: number;
  to: number;
} {
  const from = Math.max(0, Math.floor(o.top / o.rowHeight));
  const to = Math.min(o.count, Math.ceil((o.top + o.height) / o.rowHeight));
  return { from: Math.min(from, to), to };
}

/** The row an arrow, Home or End moves to from row `at`; undefined for any other key. */
export function rowForKey(key: string, at: number, count: number): number | undefined {
  const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: count - 1 }[key];
  return to === undefined ? undefined : Math.max(0, Math.min(count - 1, to));
}
