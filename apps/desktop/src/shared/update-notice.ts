/**
 * What an update check found and the words for it (#27). Main checks (`main/update-checks.ts`); the
 * page shows the badge and the answer to a manual check. Shared: no Node, no electron.
 */
import { t, type UiText } from "./strings/index.js";

/** `verified` is the only offer: its proof was checked (`main/update-offer.ts`). */
export type CheckResult =
  | { kind: "unsupported" | "current" | "unavailable" | "cancelled" | "busy" }
  | { kind: "rate-limited"; retryAt: number }
  | {
      kind: "verified";
      tag: string;
      commit: string;
      name: string;
      bytes: number;
      sha256: string;
      platform: string;
      arch: string;
      /** The package's own address for this install, from the verified tag and name. */
      url: string;
    };

/** A newer verified release: the badge shows while there is one. `url` downloads its package for
    this install. The proof covers the release; Kinetic doesn't check the file the user downloads. */
export interface UpdateNotice {
  version: string;
  url: string;
}

/** The badge's words, for its tooltip and accessible name. */
export function updateBadgeText({ version }: UpdateNotice): UiText<"status"> {
  return t("updates.available", { version });
}

/** The answer to a check the user asked for; undefined when it ended without one. GitHub's answer
    can hold a release back, so nothing here promises that this is the newest one. */
export function checkAnswerText(result: CheckResult): UiText<"toast"> | undefined {
  switch (result.kind) {
    case "verified":
      return t("updates.found", { version: result.tag.slice(1) });
    case "current":
      return t("updates.current");
    case "unavailable":
    case "rate-limited":
      return t("updates.failed");
    case "unsupported":
      return t("updates.unsupported");
    case "cancelled":
    case "busy":
      return undefined;
  }
}
