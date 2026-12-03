/** Element ids for `aria-labelledby` / `aria-describedby`: the given ones, space-separated, or
    undefined when there are none (so the attribute is left out). */
export function idList(...ids: (string | false | null | undefined)[]): string | undefined {
  const list = ids.filter((x): x is string => typeof x === "string" && x !== "");
  return list.length === 0 ? undefined : list.reduce((all, x) => `${all} ${x}`);
}
