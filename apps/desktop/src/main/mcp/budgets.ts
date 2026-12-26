/** How much text an agent is given at once, in characters (about four to a token). Every limit of
    the server is here; the trials (spec, T5) settle the numbers. */
import { noHiddenBreaks } from "@kinetic/engine";

/** Measure and send exactly the same JSON. Some line breaks take six characters once escaped. */
export const jsonLine = (value: unknown): string => noHiddenBreaks(JSON.stringify(value) ?? "");
export const sizeOf = (value: unknown): number => jsonLine(value).length;

/** An answer, as its JSON. `detailed` is for an agent that asked for every value. */
export const MAX_ANSWER = { concise: 8000, detailed: 32_000 } as const;
/** Optional media details share one deadline: an MP3 can require a scan of every frame. */
export const MAX_FIND_MEDIA_MS = 5000;
/** The value a setting had, as `set_setting` gives it back: an answer has room for it. */
export const MAX_OLD_VALUE = MAX_ANSWER.detailed - 2000;
/** Leaves room for all else an export's answer can't leave out, each number at its longest
    (mcp-export.test.ts builds that answer). */
export const MAX_EXPORT_FILE = MAX_ANSWER.concise - 1900;
export const exportFileFits = (file: string) => sizeOf(file) <= MAX_EXPORT_FILE;
/** How many values the record of what agents have seen keeps, per project, in its chains of reads and
    again in its list of changes. About 20 MB at most. */
export const MAX_UNSEEN = 200_000;
/** One labelled strip per project, at most 32 MiB of pictures per server. The pairs at full size come
    on top, for one comparison only: `MAX_FULL_BYTES` (worker/protocol.ts), and once more that while
    exports run. */
export const MAX_COMPARISONS = 4;
export const MAX_COMPARISON_BYTES = 8 * 1024 * 1024;
/** A refusal. Claude Code cuts an error's text above about 11,000 characters. */
export const MAX_REFUSAL = 8000;
/** A tool's description: every conversation carries it. */
export const MAX_DESCRIPTION = 4000;
/** A tool's example, as JSON: a longer one would crowd out the refusal it is shown in. */
export const MAX_EXAMPLE = 1500;

/** `work`, or a rejection as soon as `signal` stops. */
export const within = <T>(signal: AbortSignal, work: Promise<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
