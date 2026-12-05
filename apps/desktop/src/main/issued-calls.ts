/**
 * The undo calls main handed out (#205, plan Task 18). The page may ask for any public operation,
 * but an internal one (`restoreValue`, `restoreMembers`, `replaceClips`: undo steps;
 * `replaceDocument`: outside edits and snapshot restores) only when main itself issued exactly
 * that call, as the inverse of a write it answered, to the project open now. So the page can undo
 * and redo what was written, and nothing else through those doors.
 *
 * Calls are kept as hashes of their canonical JSON (keys sorted), at most `limit` of them, the
 * oldest dropped first (one issued again counts as new). Forgotten when a project opens or closes.
 */
import { createHash } from "node:crypto";
import { getOperation, type OperationCall } from "@kinetic/project";

/** Enough for a long session of edits; each is a 64-character hash. */
const LIMIT = 100_000;

/** JSON with every object's keys sorted, so the same call hashes the same however it was built. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

const hashOf = (call: OperationCall) =>
  createHash("sha256")
    .update(canonical({ type: call.type, payload: call.payload }))
    .digest("hex");

export class IssuedCalls {
  private readonly hashes = new Set<string>();

  constructor(private readonly limit = LIMIT) {}

  /** Main answered a write with these undo calls: the page may run them. */
  remember(calls: readonly OperationCall[]): void {
    for (const call of calls) {
      const h = hashOf(call);
      this.hashes.delete(h);
      this.hashes.add(h);
    }
    while (this.hashes.size > this.limit) {
      const oldest = this.hashes.values().next().value;
      if (oldest === undefined) break;
      this.hashes.delete(oldest);
    }
  }

  /**
   * Why the page may not run `calls`, or null: an unknown operation, or an internal one main did
   * not issue.
   */
  refusal(calls: readonly OperationCall[]): string | null {
    for (const call of calls) {
      const op = getOperation(call.type);
      if (!op) return `Unknown operation "${call.type}"`;
      if (op.internal && !this.hashes.has(hashOf(call)))
        return `"${call.type}" is an internal operation, and this call is not one Kinetic issued as an undo`;
    }
    return null;
  }

  /** A project opened or closed: nothing issued before counts. */
  clear(): void {
    this.hashes.clear();
  }
}
