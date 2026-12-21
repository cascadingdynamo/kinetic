/**
 * One clip's animatable places as the Inspector lists them: Transform, the content's props, then
 * each modifier's values, with the names its rows show. The Inspector draws its rows from the same
 * fields (`shownSections`, `TRANSFORM_FIELDS`), so the Timeline's keyframe rows, which read this,
 * can't name or order a value differently.
 */
import { t, userText } from "../../../shared/strings/index.js";
import type { ApiClipSections, ApiWords } from "../../extension-api/index.js";
import { clipSectionsOf } from "../../extension-host/clip-sections.js";
import { TRANSFORM_FIELDS } from "./inspector-model.js";

type Clip = Readonly<Record<string, unknown>>;
type Table = Parameters<typeof clipSectionsOf>[1];

/** Words as the host shows them (no owner to remember them for). */
const shownWords = (w: { title: string; description?: string; unit?: string }) =>
  w as unknown as ApiWords;

/** A clip's content and modifier sections, as the Inspector draws them. */
export const shownSections = (clip: Clip, table: Table): ApiClipSections =>
  clipSectionsOf(clip as Record<string, unknown>, table, shownWords);

export interface ClipValue {
  readonly section: "transform" | "content" | "modifiers";
  /** The same for the same value of another clip (a modifier by its type and its place among the
      clip's modifiers of that type, for its id is the clip's own). */
  readonly id: string;
  /** The operations' value path. */
  readonly path: readonly string[];
  readonly name: ReturnType<typeof userText>;
}

/** Every value of a visual clip, in the Inspector's order. */
export function clipValues(clip: Clip, table: Table): ClipValue[] {
  const { content, modifiers } = shownSections(clip, table);
  const ofType = new Map<string, number>();
  return [
    ...TRANSFORM_FIELDS.map((f) => ({
      section: "transform" as const,
      id: f.key,
      path: ["transform", f.key],
      name: userText(f.title()),
    })),
    ...content.flatMap((s) =>
      s.fields.map((f) => ({
        section: "content" as const,
        // two components' props share a row only when they read the same
        id: JSON.stringify([f.path[1], f.words.title]),
        path: f.path,
        name: userText(f.words.title),
      })),
    ),
    ...modifiers.flatMap((s) => {
      const type = s.words.title;
      const nth = ofType.get(type) ?? 0;
      ofType.set(type, nth + 1);
      return s.fields.map((f) => ({
        section: "modifiers" as const,
        id: JSON.stringify([type, nth, f.path[3]]),
        path: f.path,
        name: userText(t("history.value.modifierProp", { prop: f.words.title, modifier: type })),
      }));
    }),
  ];
}
