/** What a packaged app has in it, small enough to make in a test: its app.asar and notices. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STARTER_FONTS } from "../../apps/desktop/src/shared/starter-fonts.js";

/** The packaged UI bundle: React's production build (issue #40). */
export const UI_PRODUCTION =
  "// node_modules/react/cjs/react.production.js\nthrow Error('Minified React error #' + c);\n";
const repo = join(import.meta.dirname, "../..");
export const ENCODER = "dist/mediabunny-aac-encoder.worker.js";
export const encoder = readFileSync(
  join(repo, "node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js"),
);
export const notices = readFileSync(join(repo, "THIRD_PARTY_NOTICES.md"));

/**
 * A minimal asar archive listing `files` (paths with "/"), all empty, plus `contents` (path ->
 * text). dist/ui.js is the production UI, and the sound encoder the real one, unless `contents`
 * says otherwise (null: not there).
 */
export function asar(files: string[], contents: Record<string, string | null> = {}): Buffer {
  const all: Record<string, string | Buffer | null> = {
    [ENCODER]: encoder,
    "dist/ui.js": UI_PRODUCTION,
    ...Object.fromEntries(files.map((f) => [f, ""])),
    ...contents,
  };
  const header: { files: Record<string, unknown> } = { files: {} };
  const data: Buffer[] = [];
  let offset = 0;
  for (const [f, body] of Object.entries(all)) {
    if (body === null) continue;
    let node = header;
    const parts = f.split("/");
    for (const dir of parts.slice(0, -1)) {
      node.files[dir] ??= { files: {} };
      node = node.files[dir] as typeof header;
    }
    const bytes = Buffer.from(body);
    node.files[parts.at(-1) as string] = { size: bytes.length, offset: String(offset) };
    data.push(bytes);
    offset += bytes.length;
  }
  const json = Buffer.from(JSON.stringify(header));
  const aligned = json.length + ((4 - (json.length % 4)) % 4);
  const head = Buffer.alloc(16 + aligned);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(8 + aligned, 4);
  head.writeUInt32LE(4 + aligned, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  return Buffer.concat([head, ...data]);
}

/** The starter fonts' files, each with its licence, under the app's resources. */
export const STARTER_FONT_FILES = [
  ...new Set(STARTER_FONTS.flatMap((f) => [f.font, f.licence].map((p) => `${f.resource}/${p}`))),
];
