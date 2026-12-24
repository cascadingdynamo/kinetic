/**
 * Guard: a dialog clears its own state as it closes (the effect's cleanup), not in an effect after
 * it opened: until that second render its field still holds the old text, and letters typed then
 * are lost. It reads source as text, in modules with a `<Dialog>`: an effect that starts with
 * `if (!open) return;` (any name) and then empties a state before its first block.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rel, stripComments, uiSources } from "./look-scan.js";

const LATE_CLEAR =
  /Effect\(\(\) => \{\s*if \(!\w+\) return;[^{}]*?\b(set[A-Z]\w*)\((?:""|null|undefined|false)\)/g;

const lateClears = (code: string) =>
  code.includes("<Dialog")
    ? [...stripComments(code, "ts").matchAll(LATE_CLEAR)].map((m) => m[1])
    : [];

describe("a dialog clears its state as it closes", () => {
  it("no dialog empties it in an effect after opening", () => {
    const found = uiSources("script").flatMap((f) =>
      lateClears(readFileSync(f, "utf8")).map((set) => `${rel(f)}: ${set}`),
    );
    expect(
      found,
      "clear it in the effect's cleanup: a late clear drops letters typed first",
    ).toEqual([]);
  });

  it("tells the late clear from the one on closing", () => {
    const dialog = (body: string) =>
      `useEffect(() => { if (!open) return; ${body} }, [open]); return <Dialog open={open} />;`;
    expect(lateClears(dialog('focusName(); setName("");'))).toEqual(["setName"]);
    expect(lateClears(dialog('focusName(); return () => { setName(""); };'))).toEqual([]);
  });
});
