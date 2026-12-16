import { createHash } from "node:crypto";

export const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The revision of project.json's bytes (revisions.ts keeps them). Apart from that file, so that
    what only reads can name a revision without a way to write one. */
export const revisionOf = (bytes: Uint8Array) => hashOf(bytes).slice(0, 16);
