/**
 * One length, one resolver (#273): the project's length is worked out only by the engine's
 * `projectLength`. Code never reads `settings.durationFrames` for a length, since it may be "fit"
 * (Match Length to Final Clip) and then the clips decide it. Any mention of the name in code (a
 * property read, a destructuring, a string key, a type: comments aside) is allowed only where
 * listed here, each with why it is not a second calculation; a listed file that no longer
 * mentions it fails too, so the list stays true.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../../..");
const SOURCES = ["packages/engine/src", "packages/project/src", "apps/desktop/src"];

/** Files that may mention `durationFrames`, and why. */
const ALLOWED: Record<string, string> = {
  "packages/engine/src/length.ts": "the resolver itself",
  "packages/engine/src/resolve.ts": "the settings type the resolver reads",
  "packages/project/src/schema.ts": "the member's schema",
  "packages/project/src/serialize.ts": "the settings' key order when written",
  "packages/project/src/validate.ts":
    "a set length can end before a clip: checks the mode (a number or fit), not a length",
  "packages/project/src/draft-independence.ts":
    "names the setting whose change holds back a draft's clip timing, reads no length",
  "packages/project/src/operations/update-settings.ts": "the payload member that sets it",
  "packages/project/src/operations/restore-members.ts": "the settings members an undo puts back",
  "packages/project/src/operations/example-project.ts": "writes the example's set length",
  "apps/desktop/src/main/templates/make-generated.ts": "writes a new project's mode",
  "apps/desktop/src/main/cli.ts": "says whether the length matches the final clip (the mode)",
  "apps/desktop/src/main/mcp/tools/find.ts": "says whether the length follows the clips (the mode)",
  "apps/desktop/src/main/mcp/items.ts": "names the settings every find shows, reads none",
  "apps/desktop/src/main/mcp/shown.ts": "compares the stored value with the one an agent was told",
  "apps/desktop/src/shared/editor-timing.ts":
    "checks the stored value is a length at all (the mode)",
  "apps/desktop/src/ui/drafts/change-names.ts": "says the length or mode a draft proposes",
  "apps/desktop/src/ui/settings/video.tsx": "the Length row shows and edits the stored mode",
  "apps/desktop/src/ui/extension-api/index.ts":
    "the extension API's name for the length (the resolver's value)",
  "apps/desktop/src/ui/extension-api/host.ts": "passes the resolver's length under that name",
  "apps/desktop/src/shared/strings/en/dock.ts": "words naming the member in project.json",
};

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

/** Source without comments, so a doc mention isn't a read. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

describe("the project's length has one resolver", () => {
  it("no code mentions durationFrames outside the listed files", () => {
    const readers = SOURCES.flatMap((d) => files(join(ROOT, d)))
      .filter((f) => /\bdurationFrames\b/.test(code(readFileSync(f, "utf8"))))
      .map((f) => relative(ROOT, f).split("\\").join("/"));
    expect(readers.filter((f) => !(f in ALLOWED))).toEqual([]);
    expect(Object.keys(ALLOWED).filter((f) => !readers.includes(f))).toEqual([]);
  });
});
