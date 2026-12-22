/** Exporting in words: why one didn't start, by its code (main's own message can hold words meant
    for agents), and how long a video is. */
import { roomToFree } from "../../shared/disk-room.js";
import { currentLocale, t } from "../../shared/strings/index.js";
import type { NoticeError } from "../look/kit/Notice.js";

/** What went wrong and what to do. `missing`: the bytes to free, where they are known. */
export function problemWords(code: string, missing?: number): NoticeError {
  switch (code) {
    case "export.running":
      return { what: t("export.problem.running"), fix: t("export.problem.running.fix") };
    case "export.notSaved":
      return { what: t("export.problem.unsaved"), fix: t("export.problem.unsaved.fix") };
    case "export.noPlace":
    case "export.noFolder":
      return { what: t("export.problem.folder"), fix: t("export.problem.folder.fix") };
    case "export.cannotWrite":
      return { what: t("export.problem.write"), fix: t("export.problem.write.fix") };
    case "export.folderThere":
      return { what: t("export.problem.taken"), fix: t("export.problem.taken.fix") };
    case "export.inUse":
      return { what: t("export.problem.inUse"), fix: t("export.problem.inUse.fix") };
    case "export.nothing":
      return { what: t("export.problem.empty"), fix: t("export.problem.empty.fix") };
    case "export.blocked":
      return { what: t("export.problem.blocked"), fix: t("export.problem.blocked.fix") };
    case "export.badRange":
      return { what: t("export.problem.range"), fix: t("export.problem.range.fix") };
    case "export.closed":
      return { what: t("export.problem.closed"), fix: t("export.problem.closed.fix") };
    case "export.noSpace":
      return { what: t("export.problem.space"), fix: spaceFix(missing) };
    default:
      return { what: t("export.problem.other"), fix: t("export.problem.other.fix") };
  }
}

function spaceFix(missing: number | undefined) {
  if (missing === undefined) return t("export.problem.space.fix");
  const room = roomToFree(missing);
  return "gb" in room
    ? t("export.problem.space.fixGB", room)
    : t("export.problem.space.fixMB", room);
}

/** How long `frames` last: "4 s", "9.97 s", "2 min 5 s". */
export function videoTime(frames: number, fps: number) {
  const number = (n: number) =>
    new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 2 }).format(n);
  const hundredths = Math.round((frames / fps) * 100);
  const m = Math.floor(hundredths / 6000);
  const s = number((hundredths % 6000) / 100);
  return m === 0 ? t("export.time.seconds", { s }) : t("export.time.minutes", { m: number(m), s });
}
