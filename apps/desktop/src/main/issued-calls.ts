/**
 * The undo calls main handed out (#205, plan Task 18). The page may ask for any public operation,
 * but an internal one (`restoreValue`, `restoreMembers`, `restoreAsset`, `restorePref`, `replaceClips`: undo steps;
 * `replaceDocument`: outside edits and snapshot restores) only when main itself issued exactly
 * that call, as the inverse of a write it answered (or of an outside save it told), to the project
 * open now. So the page can undo and redo what was written, and nothing else through those doors.
 *
 * Each issued call may run as often as it was issued: a write that runs it uses it up (`spend`),
 * so a replayed undo is refused. The bytes' hashes an answer gave (`exact`, for an undo that puts
 * the earlier bytes back verbatim) are honoured only with the very batch they were issued with
 * (`exactFor`): a public change, or an undo sent with other hashes, runs as its operations.
 *
 * Calls are kept as hashes of their canonical JSON (keys sorted), at most `limit` of them, the
 * oldest dropped first. Forgotten when a project opens or closes.
 */
import { createHash } from "node:crypto";
import { getOperation, type OperationCall } from "@kinetic/project";

/** Enough for a long session of edits; each is a 64-character hash. */
const LIMIT = 100_000;

/** JSON with every object's keys sorted, so the same call hashes the same however it was built.
    -0 is written "-0" (JSON.stringify writes 0): an undo putting back a -0 the file held is
    another call than one putting back 0 (#264). */
function canonical(v: unknown): string {
  if (Object.is(v, -0)) return "-0";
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

const hashText = (text: string) => createHash("sha256").update(text).digest("hex");
const hashOf = (call: OperationCall) =>
  hashText(canonical({ type: call.type, payload: call.payload }));
const batchHash = (calls: readonly OperationCall[]) => hashText(calls.map(hashOf).join(","));

/** The bytes' hashes of a write (`ExactBytes`). */
export interface IssuedExact {
  before: string;
  after: string;
}

export class IssuedCalls {
  /** Issued call hashes, with how many times each may still run (oldest first). */
  private readonly counts = new Map<string, number>();
  /** The bytes' hashes issued with each batch, by the batch's hash. */
  private readonly exacts = new Map<string, IssuedExact>();

  constructor(private readonly limit = LIMIT) {}

  /** Main answered a write (or told an outside save) with these undo calls and these bytes'
      hashes: the page may run them, once per time issued. */
  remember(calls: readonly OperationCall[], exact?: IssuedExact): void {
    for (const call of calls) {
      const h = hashOf(call);
      const n = this.counts.get(h) ?? 0;
      this.counts.delete(h);
      this.counts.set(h, n + 1);
    }
    if (exact && calls.length > 0) {
      const b = batchHash(calls);
      this.exacts.delete(b);
      this.exacts.set(b, exact);
    }
    while (this.counts.size > this.limit) {
      const oldest = this.counts.keys().next().value;
      if (oldest === undefined) break;
      this.counts.delete(oldest);
    }
    while (this.exacts.size > this.limit) {
      const oldest = this.exacts.keys().next().value;
      if (oldest === undefined) break;
      this.exacts.delete(oldest);
    }
  }

  /**
   * Why the page may not run `calls`, or null: an unknown operation, or an internal one main did
   * not issue (as many times as the batch names it).
   */
  refusal(calls: readonly OperationCall[]): string | null {
    const wanted = new Map<string, number>();
    for (const call of calls) {
      const op = getOperation(call.type);
      if (!op) return `Unknown operation "${call.type}"`;
      if (!op.internal) continue;
      const h = hashOf(call);
      const n = (wanted.get(h) ?? 0) + 1;
      wanted.set(h, n);
      if (n > (this.counts.get(h) ?? 0))
        return `"${call.type}" is an internal operation, and this call is not one Kinetic issued as an undo`;
    }
    return null;
  }

  /** `exact` when it is what main issued with exactly this batch; otherwise undefined. */
  exactFor(
    calls: readonly OperationCall[],
    exact: IssuedExact | undefined,
  ): IssuedExact | undefined {
    if (!exact || calls.length === 0) return undefined;
    const had = this.exacts.get(batchHash(calls));
    return had && had.before === exact.before && had.after === exact.after ? exact : undefined;
  }

  /** A write ran `calls`: each internal one is used up once, and so are the batch's hashes. */
  spend(calls: readonly OperationCall[]): void {
    let internal = false;
    for (const call of calls) {
      if (!getOperation(call.type)?.internal) continue;
      internal = true;
      const h = hashOf(call);
      const n = this.counts.get(h) ?? 0;
      if (n <= 1) this.counts.delete(h);
      else this.counts.set(h, n - 1);
    }
    if (internal) this.exacts.delete(batchHash(calls));
  }

  /** A project opened or closed: nothing issued before counts. */
  clear(): void {
    this.counts.clear();
    this.exacts.clear();
  }
}
