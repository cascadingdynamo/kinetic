/** How much text an agent is given at once, in characters (about four to a token). Every limit of
    the server is here; the trials (spec, T5) settle the numbers. */

/** An answer, as its JSON. `detailed` is for an agent that asked for every value. */
export const MAX_ANSWER = { concise: 8000, detailed: 32_000 } as const;
/** A refusal. Claude Code cuts an error's text above about 11,000 characters. */
export const MAX_REFUSAL = 8000;
/** A tool's description: every conversation carries it. */
export const MAX_DESCRIPTION = 4000;
/** A tool's example, as JSON: a longer one would crowd out the refusal it is shown in. */
export const MAX_EXAMPLE = 1500;
