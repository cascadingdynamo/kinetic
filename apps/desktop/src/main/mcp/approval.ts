/**
 * Ask First over MCP: the question, and the one use of its answer. The question travels to the AI
 * app and back with a signed state, which says what was asked; the answer proves only that the app
 * sent Allow Once, so nothing here or elsewhere says that a person did. The form itself is the
 * server's (server.ts): a card in Kinetic can show the same `Question` (#23).
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Refusal } from "@kinetic/project";
import { cut } from "./items.js";

export const ALLOW_ONCE = "Allow Once";
export const DONT_ALLOW = "Don't Allow";

/** How long an answer is taken, from the question. */
const LIFE_MS = 10 * 60_000;

/** A question, ready to show. */
export interface Question {
  /** One sentence by Kinetic. */
  text: string;
  /** What it is about, exactly, as a hash: the tool, the client, the arguments, the action. */
  action: string;
  /** When an answer comes too late, in milliseconds since 1970. */
  expires: number;
}

/** What came back for a question. Both are the client's: nothing in them is trusted. */
export interface Reply {
  state: string | undefined;
  /** MCP's answer to a form: `{ action, content? }`; undefined when there is none. */
  answer: unknown;
}

/** One Allow Once, for one call. Only this file can make one: the class itself isn't exported. */
class OneUse {
  readonly #take: (exact: unknown) => boolean;
  constructor(take: (exact: unknown) => boolean) {
    this.#take = take;
  }
  /** Whether it is for exactly this action, in time and not used yet: it is used up then, before
      the action starts. */
  use(exact: unknown): boolean {
    return this.#take(exact);
  }
}
export type Approval = OneUse;

const hashOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The questions of one running server. The key is made here and kept nowhere else, so a state
    from before a restart is nobody's. */
export class Approvals {
  readonly #key = randomBytes(32);
  /** The used ids, each with the time after which its state is refused anyway. */
  readonly #used = new Map<string, number>();

  /** `call`: the tool, the client and the arguments. `exact`: the action and the project's
      revision. */
  ask(text: string, call: unknown, exact: unknown): { question: Question; state: string } {
    const question = { text, action: hashOf([call, exact]), expires: Date.now() + LIFE_MS };
    const { action, expires } = question;
    const body = Buffer.from(JSON.stringify({ id: randomUUID(), action, expires }));
    const signed = body.toString("base64url");
    return { question, state: `${signed}.${this.#sign(signed)}` };
  }

  /** The Allow Once that came with `state`, for `call`; null when the state isn't ours. */
  read(state: string | undefined, call: unknown): Approval | null {
    const [signed = "", signature = "", ...more] = (state ?? "").split(".");
    const given = Buffer.from(signature);
    const right = Buffer.from(this.#sign(signed));
    if (more.length > 0 || given.length !== right.length || !timingSafeEqual(given, right))
      return null;
    const { id, action, expires } = JSON.parse(Buffer.from(signed, "base64url").toString()) as {
      id: string;
      action: string;
      expires: number;
    };
    return new OneUse((exact) => {
      const now = Date.now();
      for (const [used, until] of this.#used) if (until <= now) this.#used.delete(used);
      if (expires <= now || this.#used.has(id) || action !== hashOf([call, exact])) return false;
      this.#used.set(id, expires);
      return true;
    });
  }

  #sign(text: string): string {
    return createHmac("sha256", this.#key).update(text).digest("base64url");
  }
}

/** Why `answer` isn't an Allow Once; null when it is one. Anything else is a no. */
export function refusedAnswer(answer: unknown): (Refusal & { fix: string }) | null {
  const { action, content } = (answer ?? {}) as { action?: unknown; content?: unknown };
  if (action === undefined)
    return {
      code: "approval.unanswered",
      message: "Kinetic's question went unanswered. Nothing was changed.",
      fix: "Tell the user that Kinetic asks before this. Call again when they can answer.",
    };
  const { choice } = (content ?? {}) as { choice?: unknown };
  if (action === "accept" && choice === ALLOW_ONCE) return null;
  return {
    code: "approval.declined",
    message: `The answer to Kinetic's question wasn't ${ALLOW_ONCE}. Nothing was changed.`,
    fix: "Leave it. Ask the user what they want instead, and don't work around it.",
  };
}

/** Text of the agent or a project, as Kinetic's own sentence may hold it: in quotes it can't close,
    on one line, in reading order, and short. */
export const quote = (text: string): string =>
  `"${cut(text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replaceAll('"', "'"), 80)}"`;
