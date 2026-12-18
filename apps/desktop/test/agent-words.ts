import { AVOID, BANNED } from "../src/shared/strings/lint.js";

// A terminal has no error icon. Tracks unlock and loops can be seamless.
const literal = ["Error:", "unlock", "seamless"];
const rules = [...BANNED, ...AVOID].filter(
  ({ pattern }) => !literal.some((word) => pattern.test(word)),
);

/** Check the prose around inline code, quoted values and examples. Keep timing phrases. */
export function agentWordProblems(text: string | undefined): string[] {
  if (!text) return ["Missing text"];
  const prose = text
    .replace(/`[^`\n]*`|"(?:[^"\\\n]|\\.)*"/g, " ")
    .replace(/\bjust (?=(before|after|now)\b)/gi, "");
  return rules.flatMap(({ pattern, why }) => {
    const match = pattern.exec(prose);
    return match ? [`"${match[0]}" (${why})`] : [];
  });
}
