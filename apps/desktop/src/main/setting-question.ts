/**
 * What Kinetic's question about a setting says, as the end of "wants to": always from what to what,
 * and what goes for good. A value is shown whole, in plain words, or the setting has words of its
 * own in `OWN`; with neither, nothing is asked and only the user changes it (a test holds that no
 * setting of Kinetic's own is left without).
 */
import { isDeepStrictEqual } from "node:util";
import { LAYOUT_PRESETS_ID, RUNS_KEPT_ID, SNAPSHOTS_KEPT_ID } from "../shared/settings/core.js";
import type { AnySettingDef } from "../shared/settings/types.js";
import { snapshotsLost } from "../shared/snapshots-lost.js";
import { formatMessage } from "../shared/strings/format.js";
import { en } from "../shared/strings/index.js";
import type { SettingChange } from "./agent-settings.js";
import { MAX_QUOTED, quote } from "./mcp/quote.js";
import { english } from "./setting-levels.js";
import { listSnapshots } from "./snapshots.js";

interface Asked {
  def: AnySettingDef;
  /** The value in use now. */
  was: unknown;
  change: SettingChange;
  /** The project folder, for a setting kept in one. */
  project?: string;
  /** What the question calls it (`projectNamed`). */
  projectName?: string;
  /** The old value is too long for the answer to give it back. */
  lost: boolean;
}

interface Own {
  /** The value in words, when its kind has none. */
  words?(value: unknown): string;
  /** Whole sentences on what the change does besides. */
  effect(was: unknown, next: unknown, project: string | undefined): string | Promise<string>;
}

const presetsIn = (value: unknown) => value as { name: string }[];

const OWN: Readonly<Record<string, Own>> = {
  [RUNS_KEPT_ID]: {
    effect: (was, next) =>
      (next as number) < (was as number)
        ? "The Output logs of older runs are deleted for good when Kinetic next starts."
        : "",
  },
  [SNAPSHOTS_KEPT_ID]: {
    async effect(_, next, project) {
      const count = project === undefined ? 0 : (await listSnapshots(project)).length;
      const gone = snapshotsLost(count, next as number);
      // the window's own words for it
      const { text } = en["settings.project.snapshotsKept.lower.body"];
      return gone === 0 ? "" : formatMessage(text, { count: gone }, "en");
    },
  },
  [LAYOUT_PRESETS_ID]: {
    words(value) {
      const n = presetsIn(value).length;
      return n === 0 ? "no presets" : `${n} preset${n === 1 ? "" : "s"}`;
    },
    effect(was, next) {
      // what is in both as it is, then what kept its name; each one counts once
      const added = [...presetsIn(next)];
      const take =
        (same: (a: { name: string }, b: { name: string }) => boolean) =>
        (old: { name: string }) => {
          const at = added.findIndex((x) => same(old, x));
          if (at >= 0) added.splice(at, 1);
          return at < 0;
        };
      const other = presetsIn(was).filter(take(isDeepStrictEqual));
      const removed = other.filter(take((a, b) => a.name === b.name));
      const changed = other.length - removed.length;
      const parts = [
        ...(removed.length > 0 ? [`removes ${removed.length}`] : []),
        ...(changed > 0 ? [`changes ${changed}`] : []),
        ...(added.length > 0 ? [`adds ${added.length}`] : []),
      ];
      if (parts.length === 0)
        return isDeepStrictEqual(was, next) ? "" : "This changes their order.";
      const last = parts.pop();
      const all = `This ${parts.length > 0 ? `${parts.join(", ")} and ` : ""}${last}.`;
      return other.length > 0 ? `${all} Undo in Kinetic doesn't bring the old ones back.` : all;
    },
  },
};

/** The value whole, in words; null when it can't be. */
function wordsFor({ id, kind }: AnySettingDef, value: unknown): string | null {
  switch (kind.type) {
    case "boolean":
      return value ? "on" : "off";
    case "number": {
      const n = value as number;
      if (kind.unit === "%") return `${Number((n * 100).toFixed(4))}%`;
      return kind.unit ? `${n} ${kind.unit}` : String(n);
    }
    case "enum": {
      const option = kind.options.find((o) => o.value === value);
      return quote(option?.name ?? english(option?.title ?? String(value)));
    }
    case "string": {
      const text = value as string;
      // as `quote` counts it, once it has composed the letters: some get longer
      const length = JSON.stringify(text.normalize("NFC")).length - 2;
      return length <= MAX_QUOTED ? quote(text) : null;
    }
    default:
      return OWN[id]?.words?.(value) ?? null;
  }
}

/** Whether a question can say every value of `def` whole. */
export const canAskAbout = ({ id, kind }: AnySettingDef): boolean =>
  kind.type === "json"
    ? OWN[id]?.words !== undefined
    : kind.type !== "string" || kind.maxLength <= MAX_QUOTED;

/** The end of "wants to", without its last full stop; null when a value can't be said whole. */
export async function questionAbout(asked: Asked): Promise<string | null> {
  const { def, was, change, project, projectName, lost } = asked;
  const next = change ? change.value : def.default;
  const [from, to] = [wordsFor(def, was), wordsFor(def, next)];
  if (from === null || to === null) return null;
  const title = quote(english(def.title));
  const where = projectName ?? "Kinetic's settings";
  const what = change
    ? `set ${title} from ${from} to ${to} in ${where}`
    : `reset ${title} from ${from} to its default, ${to}, in ${where}`;
  const sentences = [
    what,
    (await OWN[def.id]?.effect(was, next, project))?.replace(/\.$/, ""),
    lost ? "The old value is too long for the agent to get it back" : "",
  ];
  return sentences.filter(Boolean).join(". ");
}
