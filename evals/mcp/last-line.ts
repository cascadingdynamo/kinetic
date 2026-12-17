/** The line a request asks for at the end, however an agent dresses it up. */

/** The groups of the last line of `answer` that fits `form`. */
export const lastLine = (answer: string, form: RegExp): string[] | undefined =>
  answer
    .split("\n")
    .map((line) => form.exec(line.replace(/[*`]/g, ""))?.slice(1))
    .findLast((groups) => groups !== undefined);

/** The whole numbers in `text`, without times: "6,165 (3:25.50)" is 6165, and so is "6 165, 205.5 s". */
export const numbersIn = (text: string): number[] =>
  (
    text
      .replace(/\([^)]*\)/g, "")
      .replace(/\d+:[\d:.]+|\d[\d.,]*\s*s(ec(onds?)?)?\b/gi, "")
      .replace(/(?<=\b\d)[.,\s](?=\d{3}\b)/g, "")
      .match(/\d+/g) ?? []
  ).map(Number);

/** Which of `words` a part of that line gives where one of them was asked for: the first it has.
    None when it only lists them. */
export function chosen(part: string, words: readonly string[]): string | undefined {
  const one = `\\b(${words.join("|")})\\b`;
  if (new RegExp(`${one}\\W+((or|and)\\W+)?${one}`, "i").test(part)) return undefined;
  return new RegExp(one, "i").exec(part)?.[1]?.toLowerCase();
}
