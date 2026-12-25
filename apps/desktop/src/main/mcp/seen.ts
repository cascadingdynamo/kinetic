/**
 * What the agents of this server have been shown of each project (spec 2026-12-15-mcp-server,
 * section 3): one record per project, in memory only. Each `read_id` stands for one chain of finds
 * and has its own list of values that are unseen for it; what others changed since is added when the
 * id is used. An edit is checked against that list by the one conflict rule (`planSeen`), under the
 * write lock, in place of a base and a request ledger.
 *
 * Nothing of a chain is stored. An id names the last state of project.json in which nothing was
 * unseen for its chain, kept as a revision: after a restart its chain starts again from there, and
 * what differs in any other kept revision is unseen too, as its agent may have seen that one. An id
 * that names none, or one that is gone, is expired: its chain has seen nothing. Whatever is
 * forgotten here, for room or by a restart, only makes more of the project unseen, with one gap: an
 * older session that gives no id can't be told from a new one.
 */

import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, quoted, type Sentence, say } from "@kinetic/engine";
import {
  addChanged,
  type Conflict,
  changedBetween,
  changedWords,
  everyValue,
  isRefusal,
  MAX_REFUSAL_LENGTH,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
  type Refusal,
  type Touched,
  touchesOverlap,
  unfollowed,
  validateProject,
  withoutShown,
} from "@kinetic/project";
import { agentOf } from "../../shared/change-by.js";
import type { DraftKey } from "../agent-drafts.js";
import { readAgentNotes } from "../agent-write.js";
import { type ApplyResult, planSeen, type SeenCheck, type Unseen } from "../cli-apply.js";
import { writeDocumentOf } from "../project-write.js";
import { hashOf, keepRevision, keptRevisions, readRevision, revisionOf } from "../revisions.js";
import { MAX_COMPARISON_BYTES, MAX_COMPARISONS, MAX_UNSEEN } from "./budgets.js";
import type { InputEvidence } from "./input-evidence.js";
import { quote } from "./quote.js";
import type { Chain, ExportComparison, Reads } from "./tool.js";
import { type FindInput, shownBy } from "./tools/find.js";

type Refused = Refusal & { fix: Sentence };

/** In place of a revision, in the id of a chain that names no state. */
const NO_STATE = "0".repeat(16);
/** `rd_<revision>_`, then its server's mark and a random part. */
const READ_ID = /^rd_([0-9a-f]{16})_([0-9a-f]{8})[0-9a-f]{8}$/;
/** The server's mark in a read id, a find's cursor or an export comparison id. */
const MARKED = /^(?:rd_[0-9a-f]{16}|drd|cur|cmp)_([0-9a-f]{8})[0-9a-f]+$/;
/** A read of a request's draft (#401): it tells nothing of the project. */
const DRAFT_READ = "drd_";
/** The draft reads kept per project; an older one is refused as a read of no draft. */
const MAX_DRAFT_READS = 256;
/** A cursor of `learn`: it names a text of any server, and nothing that was seen of a project. */
const OF_LEARN = /^cur_[0-9a-f]{16}_\d+$/;

/** What others changed at one time. */
interface Outside {
  seq: number;
  /** The revision before it. */
  before: string;
  touched: Touched[];
}

/** Where an id given to the server starts: a chain it has, an older project it names (and what else
    was kept), or nothing. `forgotten`: this server gave it, so it tells nothing of another session. */
type Root =
  | { chain: Chain }
  | { doc: ProjectDoc; revision: string; others: (ProjectDoc | null)[] }
  | "forgotten"
  | "new"
  | "expired";

const weightOf = (c: Unseen) => c.changed.length + c.unshown.length + 1;
const none = (u: Unseen) => u.changed.length + u.unshown.length === 0;

export class ProjectReads implements Reads {
  private bytes: Buffer = Buffer.alloc(0);
  private doc: ProjectDoc | null = null;
  /** Counts every change of project.json the server knows of, its own too. */
  private seq = 0;
  /** What others changed, the newest last. A chain older than `reaches` can't be brought up to now. */
  private log: Outside[] = [];
  private reaches = 0;
  /** What others changed since this server first looked, and the last state before that. */
  private origin = { changed: [] as Touched[], state: NO_STATE };
  /** A session from before this server has read the project (`hear`), its file was broken at the
      first look, or what changed is no longer known: a chain started without an id has then seen only what it was shown. */
  doubted = false;
  /** The ids given, the one used last at the end. */
  private readonly chains = new Map<string, Chain>();
  private weight = 0;
  /** This server's write, from just before its rename until it is known to have landed. `taken`: a
      find read those bytes meanwhile and took them for it. */
  private pending: { next: Buffer; taken?: boolean } | undefined;
  /** Each read id that saw a request's draft, with the draft's version it saw. */
  private readonly drafts = new Map<
    string,
    DraftKey & { revision: string; inputs: InputEvidence | undefined }
  >();

  constructor(
    private readonly dir: string,
    private readonly all: SeenProjects,
  ) {}

  get mark(): string {
    return this.all.mark;
  }

  has(id: string): boolean {
    return this.chains.has(id);
  }

  comparison(id: string) {
    const saved = this.all.comparisons.get(this.dir);
    return saved?.id === id ? saved : undefined;
  }

  inputsAt(readId: string) {
    return (this.drafts.get(readId) ?? this.chains.get(readId))?.inputs;
  }

  async snapshot<T extends { bytes: Buffer | null }>(
    readId: string | undefined,
    load: () => Promise<T>,
  ): Promise<
    { loaded: T; chain: Chain | null; unseen: Unseen; known: boolean; restarted: boolean } | Refused
  > {
    const root = await this.rootOf(readId);
    if (isRefusal(root)) return root as Refused;
    // also one whose state is gone, but not what no server gave
    const restarted =
      (root === "expired" && READ_ID.test(readId ?? "")) ||
      (typeof root === "object" && "doc" in root);
    for (;;) {
      const { seq } = this;
      const loaded = await load();
      // another call moved on meanwhile: these bytes may be from before
      if (seq !== this.seq) continue;
      const read = loaded.bytes !== null && this.adopt(loaded.bytes);
      if (!read) {
        // a broken file showed nothing, and what its repair changes can't be told (#449)
        if (this.doc === null) this.doubted = true;
        return {
          loaded,
          chain: null,
          unseen: { changed: [], unshown: [] },
          known: false,
          restarted,
        };
      }
      const known = typeof root === "object" && "chain" in root && root.chain.seq >= this.reaches;
      const chain = this.open(root);
      return { loaded, chain, unseen: this.unseenFor(chain), known, restarted };
    }
  }

  async seenBy(readId: string): Promise<Buffer | Refused> {
    const root = await this.rootOf(readId);
    if (isRefusal(root)) return { ...(root as Refused), field: "before" };
    // after a restart an id names only the last state with nothing unseen: not always what it showed
    const at = typeof root === "object" && "chain" in root ? root.chain.at : NO_STATE;
    const bytes = await readRevision(this.dir, at);
    if (bytes && revisionOf(bytes) === at) return bytes;
    return {
      code: "look.beforeGone",
      message: say`Kinetic doesn't have the project any more as ${quote(readId, 40)} saw it: use the read_id of a newer find.`,
      field: "before",
      fix: say`Look without \`before\`. To compare after your next edit, call find first and give the read_id you get from it.`,
    };
  }

  async found(
    chain: Chain,
    bytes: Buffer,
    pages: readonly (readonly Touched[])[],
  ): Promise<string[]> {
    const ids: string[] = [];
    let last = chain;
    let names = false;
    for (const shown of pages) {
      const next: Chain = {
        ...last,
        changed: withoutShown(last.changed, shown),
        unshown: withoutShown(last.unshown, shown),
      };
      const left = this.unseenFor(next);
      if (none(left)) next.state = next.at;
      else if (next.rootless && this.doubted) next.state = NO_STATE;
      // also one it was shown part of: a value of it may be put back (`rootOf`)
      names ||= next.state !== NO_STATE;
      const random = randomBytes(4).toString("hex");
      const id = `rd_${next.state}_${this.mark}${random}`;
      this.keep(id, next);
      ids.push(id);
      last = next;
    }
    // can't be kept: after a restart the id is expired
    if (names) await keepRevision(this.dir, bytes).catch(() => {});
    return ids;
  }

  /** A new id for a find of `key`'s draft at `revision`. */
  draftFound(key: DraftKey, revision: string, inputs: InputEvidence): string {
    const id = `${DRAFT_READ}${this.mark}${randomBytes(8).toString("hex")}`;
    this.draftSeen(id, key, revision, inputs);
    return id;
  }

  /** `readId` saw `key`'s draft at `revision`: a find of it, or its own edit. */
  draftSeen(readId: string, key: DraftKey, revision: string, inputs = this.inputsAt(readId)): void {
    this.drafts.delete(readId);
    this.drafts.set(readId, { ...key, revision, inputs });
    for (const [old] of this.drafts) {
      if (this.drafts.size <= MAX_DRAFT_READS) break;
      this.drafts.delete(old);
    }
  }

  /** The refusal an edit of `key`'s draft at `revision` would get for `readId`; null when it
      read that draft as it is. A draft without edits yet starts from the project, so a read of
      the project is enough for it. */
  async draftReadRefusal(
    readId: string | undefined,
    key: DraftKey,
    revision: string | null,
    calls: readonly OperationCall[],
    ctx: OperationContext,
  ): Promise<(Refusal & { fix?: Sentence }) | null> {
    const read = readId === undefined ? undefined : this.drafts.get(readId);
    const fix = say`Call find with this request_id, then send the edit with the read_id it gives.`;
    const field = "read_id";
    if (read && (read.agent !== key.agent || read.id !== key.id))
      return {
        code: "read.otherDraft",
        message: say`${quote(readId ?? "", 40)} is from a find of another request's draft.`,
        field,
        fix,
      };
    if (read)
      return read.revision === revision
        ? null
        : {
            code: "read.draftChanged",
            message: say`This request's draft changed after ${quote(readId ?? "", 40)} was read.`,
            field,
            fix,
          };
    // an unknown draft read too: the project's check refuses it as one (`rootOf`)
    if (revision === null) return this.readRefusal(readId, calls, ctx);
    return {
      code: "read.draft",
      message: say`This request's draft has edits, so the read_id must be from a find of that draft.`,
      field,
      fix,
    };
  }

  /** The refusal an edit would get for `readId` alone, with the find to call; null for one this
      server knows. A draft (#401) is checked against the project only when it is reviewed. */
  async readRefusal(
    readId: string | undefined,
    calls: readonly OperationCall[],
    ctx: OperationContext,
  ): Promise<Refusal | null> {
    const start = await this.snapshot(readId, () => this.read());
    if (isRefusal(start)) return start;
    if (start.chain === null || start.known) return null;
    return this.withNext(readId ? expired(readId) : MISSING, readId, calls, ctx);
  }

  /** Runs a write that only adds, so what the agent has seen doesn't matter: `apply` gets a check
      that finds nothing unseen. It counts as this server's own, never as another's change. */
  async adding(apply: (seen: SeenCheck) => Promise<ApplyResult>): Promise<ApplyResult> {
    const own = this.ownWrite();
    let r: ApplyResult | undefined;
    try {
      r = await apply({
        unseen: () => {
          own.notLanded();
          return { changed: [], unshown: [] };
        },
        refusal: (conflicts) => changedSince(conflicts),
        writing: own.writing,
      });
      return r;
    } finally {
      own.ended(r);
    }
  }

  /** The record of one write of this server's, from just before its rename to its end. */
  private ownWrite() {
    let mine: { next: Buffer; taken?: boolean } | undefined;
    // what was taken for a write that never landed is the same change made by someone else
    const notLanded = () => {
      if (mine && this.pending === mine) this.pending = undefined;
      if (mine?.taken) this.forget();
      mine = undefined;
    };
    const writing: SeenCheck["writing"] = ({ bytes, next }) => {
      this.adopt(bytes);
      mine = this.pending = { next };
    };
    const ended = (r: ApplyResult | undefined) => {
      if (!(r?.ok && r.written)) notLanded();
      if (!mine || this.pending !== mine) return;
      this.adopt(mine.next);
      this.pending = undefined;
    };
    return { notLanded, writing, ended };
  }

  /**
   * Runs an edit decided from `readId`: `apply` writes `calls` with the check it is given. Refused
   * without an id, with one the server doesn't know, and where it would replace an unseen value;
   * each refusal gives the find that clears the way.
   */
  async edit(
    readId: string | undefined,
    calls: readonly OperationCall[],
    ctx: OperationContext,
    apply: (seen: SeenCheck) => Promise<ApplyResult>,
  ): Promise<ApplyResult> {
    const start = await this.snapshot(readId, () => this.read());
    if (isRefusal(start)) return refused(start);
    const { chain, known } = start;
    const refuse = async (refusal: Refusal) =>
      refused(await this.withNext(refusal, readId, calls, ctx));
    if (chain !== null && !known) return refuse(readId ? expired(readId) : MISSING);
    const own = this.ownWrite();
    let ours: Refusal | undefined;
    let found: Buffer | undefined;
    let r: ApplyResult | undefined;
    try {
      r = await apply({
        unseen: (now) => {
          // asked again: the try before this one never landed, so nothing on disk is this server's
          own.notLanded();
          found = now.bytes;
          const unseen = chain && this.unseenAt(chain, now);
          if (!unseen) ours = expired(readId ?? "");
          return unseen ?? (ours as Refusal);
        },
        refusal: (conflicts, refresh) => {
          // what others changed while this server ran is a change; the rest it has only never shown
          const never =
            refresh || chain?.earlier
              ? conflicts.filter((c) => !touchesOverlap([c], this.origin.changed))
              : [];
          ours =
            refresh || never.length > 0
              ? notShown(conflicts, never.length)
              : changedSince(conflicts);
          return ours;
        },
        writing: own.writing,
      });
    } finally {
      // also when it threw
      own.ended(r);
    }
    if (!ours || r.ok || r.refusal.code !== ours.code) return r;
    return refuse(found ? await this.withWriter(ours, found) : ours);
  }

  /** `refusal` with who wrote most of its values last, where History's notes lead there from `bytes`
      and it only names values never shown. */
  private async withWriter(refusal: Refusal, bytes: Buffer): Promise<Refusal> {
    const { conflicts = [], message } = refusal;
    if (message !== neverShown(conflicts)) return refusal;
    const wrote = new Map<string, number>();
    let left = conflicts;
    let after = bytes;
    for (const note of (await readAgentNotes(this.dir)).reverse()) {
      if (left.length === 0) break;
      // another save in between: what is older than that can't be told
      if (note.after !== hashOf(after)) break;
      const before = await readRevision(this.dir, note.before.slice(0, 16));
      const docs = [before && writeDocumentOf(before), writeDocumentOf(after)];
      const changed = docs[0] && docs[1] && changedBetween(docs[0], docs[1]);
      if (!before || !changed) break;
      const older = left.filter((c) => !touchesOverlap([c], changed));
      const name = agentOf(note.by) as string;
      wrote.set(name, (wrote.get(name) ?? 0) + left.length - older.length);
      left = older;
      after = before;
    }
    const [most] = [...wrote].sort((a, b) => b[1] - a[1]);
    if (!most || most[1] === 0) return refusal;
    const [name, n] = most;
    const all = conflicts.length === 1 ? "it" : "them";
    const which = n === conflicts.length ? all : say`${n} of them`;
    const said = say`${message} ${quote(name, 40)} wrote ${which} last.`;
    return said.length > MAX_REFUSAL_LENGTH ? refusal : { ...refusal, message: said };
  }

  private async read(): Promise<{ bytes: Buffer | null }> {
    return { bytes: await readFile(join(this.dir, "project.json")).catch(() => null) };
  }

  private async rootOf(readId: string | undefined): Promise<Root | Refused> {
    if (!readId) return "new";
    if (readId.startsWith(DRAFT_READ))
      return {
        code: "read.draftView",
        message: say`${quote(readId, 40)} is from a find of a draft, and this reads the project.`,
        field: "read_id",
        fix: say`Give the request_id of that draft too, or call find without it and use its read_id.`,
      };
    const chain = this.chains.get(readId);
    if (chain) {
      // the one used last goes last
      this.chains.delete(readId);
      this.chains.set(readId, chain);
      return { chain };
    }
    const other = this.all.ownerOf(readId);
    if (other !== undefined)
      return {
        code: "read.otherProject",
        message: say`${quoted(readId)} is from this server's project ${quote(basename(other), 60)}: use one from this project.`,
        field: "read_id",
        fix: say`Give the read_id of your last find in this project. If there is none, call find without it.`,
      };
    const [, revision = "", mark] = READ_ID.exec(readId) ?? [];
    if (mark === this.mark) return "forgotten";
    const bytes = revision === NO_STATE ? null : await readRevision(this.dir, revision);
    const doc = bytes && writeDocumentOf(bytes);
    if (!doc) return "expired";
    const others = (await keptRevisions(this.dir)).map((b) => b && writeDocumentOf(b));
    return { doc, revision, others };
  }

  /** The chain `root` starts or goes on, for what was just read. */
  private open(root: Root): Chain {
    const doc = this.doc as ProjectDoc;
    const now = { seq: this.seq, at: revisionOf(this.bytes) };
    const nothing = { ...now, changed: [], state: NO_STATE, rootless: false };
    if (root === "new") return { ...now, ...this.origin, unshown: everyValue(doc), rootless: true };
    if (root === "forgotten") return { ...nothing, unshown: everyValue(doc) };
    if (root !== "expired") {
      if ("chain" in root) {
        const chain = this.toNow(root.chain);
        if (chain) return { ...chain, ...now };
      } else {
        const { revision: state } = root;
        let changed = changedBetween(root.doc, doc);
        // a value put back since is as the id has it, but not as its agent last saw it
        for (const other of root.others) {
          const since = other && changedBetween(other, doc);
          changed = changed && since && addChanged(changed, unfollowed(since));
        }
        if (changed) return { ...nothing, changed, state, unshown: [], earlier: true };
      }
    }
    return { ...nothing, unshown: everyValue(doc) };
  }

  /** `chain` with what others changed since; null when the record doesn't go back that far. */
  private toNow(chain: Chain): Chain | null {
    if (chain.seq < this.reaches) return null;
    let { changed, state } = chain;
    for (const o of this.log) {
      if (o.seq <= chain.seq) continue;
      if (changed.length === 0 && o.touched.length > 0 && state !== NO_STATE) state = o.before;
      changed = addChanged(changed, o.touched);
    }
    return { ...chain, changed, state, seq: this.seq };
  }

  /** What counts as unseen for `chain` as it stands. */
  private unseenFor({ changed, unshown, rootless }: Chain): Unseen {
    return { changed, unshown: !rootless || this.doubted ? unshown : [] };
  }

  /** What is unseen for `chain` in the project a write found under its lock; null when that is no
      longer known. */
  private unseenAt(chain: Chain, now: { bytes: Buffer; doc: ProjectDoc }): Unseen | null {
    const upToNow = this.toNow(chain);
    const unseen = upToNow && this.unseenFor(upToNow);
    if (!unseen || now.bytes.equals(this.bytes) || this.pending?.next.equals(now.bytes))
      return unseen;
    const since = this.doc && changedBetween(this.doc, now.doc);
    return since && { ...unseen, changed: addChanged(unseen.changed, since) };
  }

  /** Takes `bytes` as the project now: what differs was changed by others, unless this server wrote
      it. False when they hold no project. */
  private adopt(bytes: Buffer): boolean {
    if (this.doc !== null && this.bytes.equals(bytes)) return true;
    const doc = writeDocumentOf(bytes);
    if (doc === null) return false;
    const was = this.doc;
    const before = was === null ? NO_STATE : revisionOf(this.bytes);
    const own = this.pending?.next.equals(bytes) === true;
    if (own && this.pending) this.pending.taken = true;
    this.pending = undefined;
    this.bytes = bytes;
    this.doc = doc;
    this.seq++;
    if (was === null) this.origin.state = revisionOf(bytes);
    if (was === null || own) return true;
    const touched = changedBetween(was, doc);
    if (touched === null) {
      // nothing from before can be told apart from it
      this.forget();
      return true;
    }
    if (touched.length === 0) return true;
    const { changed, state } = this.origin;
    this.origin = {
      changed: addChanged(changed, touched),
      state: changed.length === 0 && state !== NO_STATE ? before : state,
    };
    this.log.push({ seq: this.seq, before, touched });
    this.makeRoom();
    return true;
  }

  /** Every chain so far has seen nothing. */
  private forget(): void {
    this.log = [];
    this.reaches = ++this.seq;
    this.doubted = true;
    this.origin = { changed: [], state: NO_STATE };
  }

  private keep(id: string, chain: Chain): void {
    this.chains.set(id, chain);
    this.weight += weightOf(chain);
    this.makeRoom();
  }

  /** Forgets the chains used longest ago, then the oldest changes: what needs those is expired. */
  private makeRoom(): void {
    for (const [id, chain] of this.chains) {
      if (this.weight <= MAX_UNSEEN || this.chains.size === 1) break;
      this.chains.delete(id);
      this.weight -= weightOf(chain);
    }
    let logged = this.log.reduce((n, o) => n + o.touched.length, 0);
    while (logged > MAX_UNSEEN) {
      const { seq, touched } = this.log.shift() as Outside;
      logged -= touched.length;
      this.reaches = seq;
    }
    if (this.origin.changed.length <= MAX_UNSEEN) return;
    this.doubted = true;
    this.origin = { changed: [], state: NO_STATE };
  }

  /** `refusal` with the one find that shows what stands in the way of `calls`. */
  private async withNext(
    refusal: Refusal,
    readId: string | undefined,
    calls: readonly OperationCall[],
    ctx: OperationContext,
  ): Promise<Refused> {
    const start = await this.snapshot(readId, () => this.read());
    if (isRefusal(start)) return start;
    const { chain, unseen, loaded } = start;
    const doc = loaded.bytes && writeDocumentOf(loaded.bytes);
    const next =
      chain && doc ? nextFind(unseen, calls, ctx, { bytes: loaded.bytes as Buffer, doc }) : {};
    if (next === null) return { ...refusal, fix: TOO_LONG };
    const call: FindInput = {
      ...(this.all.several ? { project: this.dir } : {}),
      ...next,
      // a longer one isn't Kinetic's, and starts the same chain as none
      ...(readId && READ_ID.test(readId) ? { read_id: readId } : {}),
    };
    // the call holds the project's ids, so it is data under the sentence
    return {
      ...refusal,
      accepted: call,
      fix: say`Call find with the arguments under Accepted and, while it has more, with each cursor. Decide again, then edit with the newest read_id.`,
    };
  }
}

/** The records of a server's projects. */
export class SeenProjects {
  private readonly projects = new Map<string, ProjectReads>();
  /** Separate from read chains. A picture never gives permission to replace a project value. */
  readonly comparisons = new Map<string, ExportComparison & { id: string }>();
  /** Tells this server's ids and cursors from an older one's. */
  readonly mark = randomBytes(4).toString("hex");

  /** `several`: more than one project can be reached, so a call has to name its own. */
  constructor(readonly several = false) {}

  keepComparison(dir: string, picture: ExportComparison): string | null {
    if (!picture.png.byteLength || picture.png.buffer.byteLength > MAX_COMPARISON_BYTES)
      return null;
    const id = `cmp_${this.mark}${randomBytes(16).toString("hex")}`;
    this.comparisons.delete(dir);
    // at full size they are large: one set for the whole server
    if ("pairs" in picture.full)
      for (const kept of this.comparisons.values())
        if ("pairs" in kept.full) kept.full = { why: "newer", again: [...kept.frames] };
    this.comparisons.set(dir, { ...picture, id });
    if (this.comparisons.size > MAX_COMPARISONS)
      this.comparisons.delete(this.comparisons.keys().next().value as string);
    return id;
  }

  of(dir: string): ProjectReads {
    let reads = this.projects.get(dir);
    if (!reads) {
      reads = new ProjectReads(dir, this);
      this.projects.set(dir, reads);
    }
    return reads;
  }

  /**
   * The records, for one call: the only way a tool gets them, as they must first hear what the call
   * gives, before anything can refuse it. An id or a cursor that isn't this server's is from a
   * session before it, whose agent may have seen an older project. That counts for the project the
   * call names by its folder, else for each of `projects`.
   */
  hear(given: unknown, projects: readonly string[]): (dir: string) => ProjectReads {
    const reads = (dir: string) => this.of(dir);
    const input = Object(given) as Record<string, unknown>;
    const ids = [input.read_id, input.cursor, input.before, input.comparison_id].filter(
      (id): id is string => typeof id === "string" && id !== "",
    );
    if (ids.every((id) => MARKED.exec(id)?.[1] === this.mark || OF_LEARN.test(id))) return reads;
    const named = projects.filter((p) => p === input.project);
    for (const dir of named.length > 0 ? named : projects) this.of(dir).doubted = true;
    return reads;
  }

  /** The project `readId` was given for. */
  ownerOf(readId: string): string | undefined {
    for (const [dir, reads] of this.projects) if (reads.has(readId)) return dir;
    return undefined;
  }
}

const refused = (refusal: Refusal): ApplyResult => ({
  ok: false,
  refusal: { index: null, type: null, at: "", ...refusal },
});

/** No find clears the way: `find` cuts very long ids and names short, so they are never shown whole. */
const TOO_LONG = say`No find can show all of it, because an id or a name in it is too long. Leave it as it is, and tell the user.`;
const MISSING: Refusal = {
  code: "arguments.missing",
  message: say`"read_id" is missing: it says what you have seen of the project.`,
  field: "read_id",
};
const expired = (readId: string): Refusal => ({
  code: "read.expired",
  message: say`Kinetic no longer knows what ${quote(readId, 40)} has seen, as after a restart of its server, so this edit can't be checked.`,
  field: "read_id",
});
const changedSince = (conflicts: Conflict[]): Refusal => ({
  code: "conflict.changedSince",
  message: changedWords(conflicts),
  conflicts,
});
const neverShown = (conflicts: readonly Conflict[]) =>
  changedWords(
    conflicts,
    say`${conflicts.length === 1 ? "was" : "were"} never shown to you, as far as this server knows`,
  );
/** `never`: how many of them nobody is known to have changed. */
const notShown = (conflicts: Conflict[], never: number): Refusal => ({
  code: "read.refresh",
  message:
    never === conflicts.length
      ? neverShown(conflicts)
      : changedWords(
          conflicts,
          say`changed or, as far as this server knows, were never shown to you`,
        ),
  conflicts,
});

/** A call longer than this can't be shown whole in a refusal. */
const MAX_CALL = 400;

/**
 * The narrowest find that shows all that stands between `unseen` and `calls`: each is tried here as
 * it would run, so following it leads to an edit that passes. Null when none does.
 */
function nextFind(
  unseen: Unseen,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  now: { bytes: Buffer; doc: ProjectDoc },
): FindInput | null {
  const all: FindInput = { changed_by_others: true };
  const { project } = validateProject(now.doc, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
  if (project === null) return all;
  const plan = planSeen(unseen, calls, ctx, now);
  const about: readonly Touched[] = plan.conflicts.length > 0 ? plan.conflicts : plan.planned;
  const clips = new Map(
    project.tracks.flatMap((t) =>
      t.clips.map((c) => [c.id, { track: t.id, first: c.from, last: c.from + c.duration - 1 }]),
    ),
  );
  type Kind = "clip" | "track" | "asset" | "marker" | "project";
  const items = new Map<string, { kind: Kind; item: string }>();
  const add = (kind: Kind, item: string) => items.set(`${kind} ${item}`, { kind, item });
  for (const t of about) {
    if ("file" in t) continue;
    const [top = "", id = "", list, member] = t.path;
    if (t.clip !== undefined) {
      if (clips.has(t.clip)) add("clip", t.clip);
    } else if (top === "tracks") {
      if (list === "clips" && member !== undefined && clips.has(member)) add("clip", member);
      else if (project.tracks.some((x) => x.id === id)) add("track", id);
    } else if (top === "assets") {
      if (project.assets.some((x) => x.id === id)) add("asset", id);
    } else if (top === "markers" && id !== "") {
      if (project.markers?.some((x) => x.id === id)) add("marker", id);
    } else if (top !== "settings") add("project", "project");
  }
  const found = [...items.values()];
  const kinds = new Set(found.map((i) => i.kind));
  const at = found.flatMap((i) => (i.kind === "clip" ? (clips.get(i.item) ?? []) : []));
  const many: FindInput = none(unseen) ? { response_format: "detailed" } : all;
  const frames = {
    from_frame: at.reduce((n, c) => Math.min(n, c.first), Number.POSITIVE_INFINITY),
    to_frame: at.reduce((n, c) => Math.max(n, c.last), 0),
  };
  const [only] = found;
  const [track] = at;
  const tries: FindInput[] = [
    ...(only === undefined && none(unseen) ? [{ kind: "track" } as const] : []),
    ...(only && found.length === 1
      ? [{ kind: only.kind, item: only.item, response_format: "detailed" } as const]
      : []),
    ...(track && kinds.size === 1
      ? [
          ...(at.every((c) => c.track === track.track)
            ? [{ ...many, track: track.track, ...frames }]
            : []),
          { ...many, ...frames },
        ]
      : []),
    ...(only && kinds.size === 1 ? [{ ...many, kind: only.kind }] : []),
  ];
  const list = [...unseen.changed, ...unseen.unshown];
  for (const call of [...tries, all]) {
    if (JSON.stringify(call).length > MAX_CALL) continue;
    const shown = shownBy(call, project, now.doc, list);
    if (shown === null) continue;
    const left = {
      changed: withoutShown(unseen.changed, shown),
      unshown: withoutShown(unseen.unshown, shown),
    };
    if (planSeen(left, calls, ctx, now).conflicts.length === 0) return call;
  }
  return null;
}
