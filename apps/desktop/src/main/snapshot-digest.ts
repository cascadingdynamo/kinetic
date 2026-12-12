import { createHash } from "node:crypto";

/** Order independent, with unambiguous boundaries between each name and content. */
export function snapshotDigest(
  files: ReadonlyMap<string, Buffer>,
  skipped: readonly string[] = [],
): string {
  const hash = createHash("sha256");
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name);
    if (bytes) hash.update(JSON.stringify([name, bytes.length])).update(bytes);
  }
  if (skipped.length) hash.update(JSON.stringify(["omitted", skipped]));
  return hash.digest("hex");
}
