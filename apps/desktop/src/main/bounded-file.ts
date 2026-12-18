import { constants } from "node:fs";
import * as fsp from "node:fs/promises";

/** On Windows these flags don't exist (Node gives undefined): there they are simply left out. */
export const PLAIN_READ_FLAGS =
  constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export class FileSizeChanged extends Error {}

/** Reads at most `max` bytes from an open file. */
export async function readCapped(h: fsp.FileHandle, max: number): Promise<Buffer> {
  const buf = Buffer.alloc(max);
  let n = 0;
  while (n < max) {
    const { bytesRead } = await h.read(buf, n, max - n, n);
    if (bytesRead === 0) break;
    n += bytesRead;
  }
  return buf.subarray(0, n);
}

/** Check on the open handle before allocating. A concurrent append or truncation
 * makes the file unusable, and can never extend the read past the probe byte. */
export async function readPlainFile(path: string, maxBytes: number): Promise<Buffer> {
  const h = await fsp.open(path, PLAIN_READ_FLAGS);
  try {
    const st = await h.stat();
    // coded, so a caller tells the cases apart (`reasonOf`): a folder as reading one does
    if (!st.isFile())
      throw Object.assign(new Error("Expected a plain file"), {
        code: st.isDirectory() ? "EISDIR" : "ENOTFILE",
      });
    if (st.size > maxBytes)
      throw Object.assign(new Error("Expected a file within the size limit"), { code: "EFBIG" });
    const bytes = await readCapped(h, st.size + 1);
    if (bytes.length !== st.size) throw new FileSizeChanged("File size changed during read");
    return bytes;
  } finally {
    await h.close();
  }
}
