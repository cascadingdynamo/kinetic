/**
 * Failures main reports to the window by code, never by text (owner decision 3: main sends keys,
 * the page says them in its own language). A `CodedError` carries a code from a fixed list, a few
 * values (a file name, a program) and its English words for Output and the diagnostics log. It
 * survives Electron's IPC, which keeps only the message: the code and values ride in front of the
 * words behind `CODE_MARK`, and `ipcMessage` (project-error.ts) drops them again, so people never
 * see them. No Node, no electron.
 */

/** Why a file couldn't be handed to the code editor (main/editor.ts). */
export type EditorFailureCode =
  | "noEditor"
  | "notFound"
  | "notStarted"
  | "badCommand"
  | "missing"
  | "outside"
  | "asar"
  | "invalid"
  | "notFile"
  | "notOpenable";

/** Every code: the editor's, and an app that has to be moved first (main/mcp/projects.ts). */
export type FailureCode = EditorFailureCode | "appNotInstalled";

export const CODE_MARK = "[code] ";

const CODED = /^\[code\] (\{[^\n]*\})\n/;

export class CodedError extends Error {
  constructor(
    readonly code: FailureCode,
    readonly values: Readonly<Record<string, string>>,
    english: string,
  ) {
    super(`${CODE_MARK}${JSON.stringify({ code, values })}\n${english}`);
    this.name = "CodedError";
  }
}

/** A message without its code part: the English words. */
export function withoutCode(message: string): string {
  return message.replace(CODED, "");
}

/** The code and values of a `CodedError`, also after it crossed IPC (its message, unwrapped). */
export function codeOf(
  message: string,
): { code: FailureCode; values: Record<string, string> } | null {
  const m = CODED.exec(message);
  if (!m?.[1]) return null;
  try {
    const parsed = JSON.parse(m[1]) as { code?: unknown; values?: unknown };
    if (typeof parsed.code !== "string" || typeof parsed.values !== "object" || !parsed.values)
      return null;
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.values)) if (typeof v === "string") values[k] = v;
    return { code: parsed.code as FailureCode, values };
  } catch {
    return null;
  }
}
