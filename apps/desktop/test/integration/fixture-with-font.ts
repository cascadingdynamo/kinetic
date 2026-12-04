/**
 * A test fixture that uses the shared test font: copies test/fixtures/<name> into a temp folder
 * and puts test/fixtures/fonts/Inter-Bold.ttf at assets/fonts/Inter-Bold.ttf, so fixtures do not
 * each carry their own copy of the font (asset paths must stay inside the project folder).
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

export function fixtureWithFont(name: string): { dir: string; dispose(): void } {
  const root = mkdtempSync(join(tmpdir(), `kinetic-${name}-`));
  const dir = join(root, name);
  cpSync(join(fixtures, name), dir, { recursive: true });
  mkdirSync(join(dir, "assets", "fonts"), { recursive: true });
  cpSync(join(fixtures, "fonts", "Inter-Bold.ttf"), join(dir, "assets", "fonts", "Inter-Bold.ttf"));
  return { dir, dispose: () => rmSync(root, { recursive: true, force: true }) };
}
