/** Bounded reading of an untrusted file's header, for `media-header.ts` and `sound-length.ts`. */
import type { OpenFile } from "./atomic-file.js";

/** The header is cut short, contradicts itself or has no end. */
export class Damaged extends Error {}
/** Whether a reader stopped for what the file holds. A number past the end of a small part is Node's
    own range error; anything else is the disk's. */
export const isDamaged = (e: unknown) => e instanceof Damaged || e instanceof RangeError;

export const PIECE = 64 * 1024;
/** Pieces read for one header: 16 MB. A picture's size comes long before. */
const MOST_PIECES = 256;
/** Parts looked at in one header, however small they are: well under a second of work. */
const MOST_PARTS = 1_000_000;

/**
 * Reads small parts of a file through one piece kept in memory. It bounds the bytes read and the
 * parts asked for, and each piece is a real read, so other work goes on between two of them and a
 * cancel is heard. A caller must do no more work for a part than the part has bytes.
 */
export class Header {
  #piece = Buffer.alloc(0);
  #from = 0;
  #pieces = 0;
  #parts = 0;
  /** A sound in fragments has a small header every few seconds, each a piece of its own. */
  mostPieces = MOST_PIECES;
  constructor(
    readonly file: Pick<OpenFile, "read">,
    readonly size: number,
    readonly signal?: AbortSignal,
  ) {}

  /** Exactly `length` bytes at `at`. */
  async bytes(at: number, length: number): Promise<Buffer> {
    if (at + length > this.size || ++this.#parts > MOST_PARTS) throw new Damaged();
    if (at < this.#from || at + length > this.#from + this.#piece.length) {
      this.signal?.throwIfAborted();
      if (++this.#pieces > this.mostPieces) throw new Damaged();
      const piece = Buffer.alloc(Math.min(Math.max(PIECE, length), this.size - at));
      this.#piece = piece.subarray(0, await this.file.read(piece, at));
      this.#from = at;
      if (this.#piece.length < length) throw new Damaged();
    }
    return this.#piece.subarray(at - this.#from, at - this.#from + length);
  }
}
