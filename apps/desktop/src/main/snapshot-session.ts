/** Snapshot names never authorize a write. A preview binds the selected bytes
 * and the live revision to this open. Undo and Redo hold their own preimages
 * in main, independent of the snapshot retention setting. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { SnapshotAnswer, SnapshotPreview } from "../shared/bridge.js";
import type { FileIo } from "./atomic-file.js";
import { bundleComponents } from "./bundle-components.js";
import { buildLoadPayload } from "./load-payload.js";
import { loadProjectFolder } from "./project-folder.js";
import { LOCAL_DIR } from "./project-local.js";
import type { ProjectSession } from "./project-session.js";
import { documentOf } from "./project-write.js";
import { type RenderRecovery, recoveryFile } from "./render-recovery.js";
import { restoreSnapshot, snapshotDigest } from "./snapshot-restore.js";
import { MAX_SNAPSHOT_BYTES, type ProjectSnapshots, SNAPSHOTS_DIR } from "./snapshots.js";

type Files = Map<string, Buffer>;
const refuse = (code: string, message: string) => ({
  refusal: { code: `snapshot.${code}`, message },
});
export const snapshotExpired = () => refuse("expired", "This snapshot is no longer available.");
const size = (files: Files) => Array.from(files.values()).reduce((n, b) => n + b.length, 0);

export class SnapshotSession {
  private readonly steps = new Map<string, { target: Files; expected: string; written: Buffer }>();
  private previewed?: { token: string; target: Files; expected: string };
  private selection = 0;

  constructor(
    private readonly dir: string,
    readonly store: ProjectSnapshots,
    private readonly live: ProjectSession | undefined,
    private readonly io: Partial<FileIo> = {},
    private readonly recovery?: RenderRecovery,
  ) {}

  async preview(name: unknown): Promise<SnapshotPreview> {
    const selection = ++this.selection;
    delete this.previewed;
    if (typeof name !== "string") return snapshotExpired();
    try {
      const target = await this.store.read(name);
      const bytes = target.get("project.json");
      if (!bytes) return snapshotExpired();
      const expected = snapshotDigest(await this.store.current());
      const root = join(this.dir, LOCAL_DIR, SNAPSHOTS_DIR, name);
      const loaded = await loadProjectFolder(this.dir, {
        bytes,
        io: this.io,
        bundle: () => bundleComponents(root, this.dir),
      });
      const load = await buildLoadPayload(loaded);
      if (load && this.recovery)
        load.recovery = this.recovery.read(recoveryFile(this.dir, load.componentCode));
      if (!this.live && (!load || load.readOnly))
        return refuse("invalid", "The saved copy cannot be opened for recovery.");
      if (selection !== this.selection) return snapshotExpired();
      const verified = await this.store.read(name);
      if (selection !== this.selection || snapshotDigest(verified) !== snapshotDigest(target))
        return snapshotExpired();
      const token = randomUUID();
      this.previewed = { token, target, expected };
      return { token, load };
    } catch {
      return refuse("invalid", "The snapshot could not be read.");
    }
  }

  async restore(request: unknown, current: () => boolean): Promise<SnapshotAnswer> {
    if (
      !request ||
      typeof request !== "object" ||
      !("token" in request) ||
      typeof request.token !== "string"
    )
      return snapshotExpired();
    const { token } = request;
    const selected = this.previewed?.token === token;
    const step = selected ? this.previewed : this.steps.get(token);
    if (!step || !current()) return snapshotExpired();
    // A merged edit followed by Undo can write 1 where the snapshot held
    // 1.00. Accept that exact internal write only if the values and every
    // component byte still match. The transaction checks again under lock.
    let expected = step.expected;
    const own = this.live?.lastOwnDocument();
    const written = this.steps.get(token)?.written;
    if (own && written && !own.equals(written)) {
      const previous = documentOf(written);
      if (previous && isDeepStrictEqual(documentOf(own), previous)) {
        const files = await this.store.current();
        files.set("project.json", written);
        if (snapshotDigest(files) !== expected)
          return refuse("changed", "The component files changed.");
        files.set("project.json", own);
        expected = snapshotDigest(files);
      }
    }
    const r = await restoreSnapshot({
      dir: this.dir,
      snapshots: this.store,
      target: step.target,
      expected,
      current,
      io: this.io,
      ...(this.live ? { watch: this.live.writeWatch() } : { recovery: true }),
    });
    if (!r.ok) return refuse(r.code, r.reason);
    this.steps.delete(token);
    this.selection++;
    delete this.previewed;
    if ((!r.changed && selected) || !this.live) return { ok: true, touched: [] };
    // Undo still moves history if the last edit already normalized the bytes
    // to our destination. Redo must bring back the exact restored spelling.
    if (written) r.before.set("project.json", written);
    if (r.changed) this.store.edited();
    const write = r.changed ? { write: r.write ?? this.live.noteWrite() } : {};
    const undo = randomUUID();
    const expired: string[] = [];
    this.steps.set(undo, {
      target: r.before,
      expected: r.digest,
      written: step.target.get("project.json") as Buffer,
    });
    // Keep at least the most recent inverse even at the size ceiling.
    let total = 0;
    for (const [id, entry] of [...this.steps].reverse()) {
      total += size(entry.target) + entry.written.length;
      if (id !== undo && total > MAX_SNAPSHOT_BYTES) {
        this.steps.delete(id);
        expired.push(id);
      }
    }
    return {
      ok: true,
      undo,
      expired,
      ...write,
      touched: r.touched,
      changes: r.changes,
      doc: r.doc,
    };
  }
}
