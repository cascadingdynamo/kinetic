import { currentLocale, t, userText } from "../../shared/strings/index.js";

/** Two copies may show the same wall time (rapid restores or the clocks going
 * back). Number only those copies, from oldest to newest, before filtering. */
export function snapshotLabels(times: readonly number[]) {
  const format = new Intl.DateTimeFormat(currentLocale(), {
    dateStyle: "medium",
    timeStyle: "medium",
  });
  const titles = times.map((time) => format.format(time));
  const count = new Map<string, number>();
  for (const title of titles) count.set(title, (count.get(title) ?? 0) + 1);
  const seen = new Map<string, number>();
  return titles
    .reverse()
    .map((title) => {
      if (count.get(title) === 1) return userText(title);
      const number = (seen.get(title) ?? 0) + 1;
      seen.set(title, number);
      return t("snapshots.numbered", { number, time: userText(title) });
    })
    .reverse();
}
