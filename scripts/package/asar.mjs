// Reads files out of an app.asar without unpacking it.
import { open } from "node:fs/promises";

/**
 * An asar archive's header: the JSON tree after 16 bytes, and where file data starts (after the
 * header pickle, whose size is at byte 4).
 */
async function asarHeader(fh) {
  const head = Buffer.alloc(16);
  if ((await fh.read(head, 0, 16, 0)).bytesRead !== 16) throw new Error("app.asar is cut short");
  const len = head.readUInt32LE(12);
  const json = Buffer.alloc(len);
  if ((await fh.read(json, 0, len, 16)).bytesRead !== len) {
    throw new Error("app.asar's header is cut short");
  }
  return { tree: JSON.parse(json.toString("utf8")), dataStart: 8 + head.readUInt32LE(4) };
}

/** The file paths an asar archive lists. */
export async function asarFiles(file) {
  const fh = await open(file, "r");
  try {
    const { tree } = await asarHeader(fh);
    const out = [];
    const visit = (node, prefix) => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const p = prefix ? `${prefix}/${name}` : name;
        if (child.files) visit(child, p);
        else out.push(p);
      }
    };
    visit(tree, "");
    return out;
  } finally {
    await fh.close();
  }
}

/**
 * The bytes of `path` ("/" separated) inside an asar archive, or undefined if it is not packed in
 * it. Throws if the archive ends before the file does (a short read would leave a zero-filled
 * tail, which no check could tell from real text).
 */
export async function asarBytes(file, path) {
  const fh = await open(file, "r");
  try {
    const { tree, dataStart } = await asarHeader(fh);
    let node = tree;
    for (const part of path.split("/")) node = node?.files?.[part];
    if (!node || node.files || node.unpacked || node.offset === undefined) return undefined;
    const buf = Buffer.alloc(node.size);
    const { bytesRead } = await fh.read(buf, 0, node.size, dataStart + Number(node.offset));
    if (bytesRead !== node.size) {
      throw new Error(`app.asar is cut short in ${path} (read ${bytesRead} of ${node.size} bytes)`);
    }
    return buf;
  } finally {
    await fh.close();
  }
}
