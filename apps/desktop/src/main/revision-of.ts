import { createHash } from "node:crypto";

/** The revision of project.json's bytes (revisions.ts keeps them). Apart from that file, so that
    what only reads can name a revision without a way to write one. */
export function revisionOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}
