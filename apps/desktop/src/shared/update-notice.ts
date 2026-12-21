/**
 * What an update check found, how its download goes, and the words for them (#27). Main checks
 * (`main/update-checks.ts`) and downloads (`main/update-download.ts`); the page shows the badge, the
 * row in Settings and the answer to a manual check. Shared: no Node, no electron.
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

/** Why a download failed: GitHub didn't send the whole file (no connection, a limit, a removed
    file), bytes that aren't the release's, too little disk space, a Downloads folder Kinetic can't
    write to, or a file that can't get the system's "downloaded from the internet" mark. */
export type UpdateProblem = "connection" | "altered" | "space" | "folder" | "unmarked";

/** A newer verified release: the badge shows while there is one. */
export interface UpdateNotice {
  version: string;
  /** The size of its package for this install. */
  bytes: number;
  /** Its download, once the user chose it. `done`: the file matched the verified proof. */
  download?:
    | { kind: "running"; percent: number }
    | { kind: "failed"; problem: Exclude<UpdateProblem, "space"> }
    /** `free`: the bytes to free before it fits. */
    | { kind: "failed"; problem: "space"; free: number }
    | { kind: "done" };
}

/** The badge's words, for its tooltip and accessible name; without `percent`, to be said aloud. */
export function updateBadgeText(
  { version, download }: UpdateNotice,
  percent = true,
): UiText<"status"> {
  switch (download?.kind) {
    case undefined:
      return t("updates.available", { version });
    case "running":
      return percent
        ? t("updates.downloading", { version, percent: download.percent })
        : t("updates.downloading.started", { version });
    case "failed":
      return t("updates.notDownloaded", { version });
    case "done":
      return t("updates.downloaded", { version });
  }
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
