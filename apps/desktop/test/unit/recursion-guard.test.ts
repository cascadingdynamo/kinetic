/**
 * Guard for #263: a function that calls itself once per level of a value overflows the stack on
 * user JSON nested thousands of levels deep. Every such function in packages/* and the app's
 * source is listed here with why it is safe: it walks only values a gate bounded first
 * (`MAX_JSON_DEPTH` at every place JSON enters: parseProjectText, the operation payload check,
 * parseJsonText, checkPlainJson), it has a small depth cap of its own, or it never walks
 * user JSON. A new one fails this test until it is listed: prefer a loop (copyJson, tooDeepAt,
 * firstDifference and isPlainJson in the shared walks are loops) or a gate.
 *
 * The scan reads source as text (TypeScript 7 has no JS API): a function, arrow or method
 * declaration and the lines indented under it, then a call of its own name there, or the name
 * passed on as a callback (`.map(walk)`, `.flatMap(ids)`). It does not see mutual recursion (two
 * functions calling each other): a walk split that way needs the same care and a reviewer's eye.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { stripComments } from "./look-scan.js";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ROOTS = ["packages/engine/src", "packages/project/src", "apps/desktop/src"];

/** Walks only values a gate bounded first: nested at most `MAX_PAYLOAD_DEPTH` levels, far inside
    the stack (simple recursion holds about 10000). */
const GATED = (what: string) => `after a depth gate: ${what}`;
/** Calls another function of the same name (an import, a closure) or retries later (a frame, a
    promise): no recursion at all. */
const NOT_RECURSION = "not recursion: another function of the same name, or a later retry";

/** Hands itself to an event source to add or remove it (`removeListener(x, listener)`). */
const LISTENER = "not recursion: a listener adding or removing itself";

/** `<file>: <name>` → why recursing there can't overflow on user JSON. */
const ALLOWED: Record<string, string> = {
  "packages/project/src/serialize.ts: canonical": GATED(
    "the project document (parseProjectText, each operation's result)",
  ),
  "packages/project/src/json-edit.ts: print": GATED(
    "a value an operation writes (payload gate, result gate)",
  ),
  "apps/desktop/src/main/issued-calls.ts: canonical": GATED(
    "batches the page sends (batchOf's checkPlainJson) and undos made from gated documents",
  ),
  "apps/desktop/src/main/settings-migrate.ts: sameJson": GATED("settings files (parseJsonText)"),
  "apps/desktop/src/ui/layout/validate.ts: node": GATED(
    "a saved layout (settings and state: checkPlainJson, parseJsonText)",
  ),
  "apps/desktop/src/ui/layout/dock-tree.ts: conv": GATED("a layout validateLayout passed"),
  "apps/desktop/src/ui/layout/dock-tree.ts: node": GATED(
    "the dock tree built from a checked layout",
  ),
  "apps/desktop/src/ui/layout/dock-tree.ts: normalize": GATED(
    "the dock tree built from a checked layout",
  ),
  "apps/desktop/src/ui/layout/dock-tree.ts: rec": GATED(
    "the dock tree built from a checked layout",
  ),
  "apps/desktop/src/ui/extension-api/host.ts: deepFreeze": GATED("setting values (checkPlainJson)"),
  "apps/desktop/src/diagnostics/report-text.ts: walk": GATED(
    "a crash report (readReport; Kinetic writes them sanitized, 8 levels at most)",
  ),
  "apps/desktop/src/main/code-files.ts: walk":
    "its own cap: a folder's depth under components/, its names bounded by codeFileRefusal (1024 characters, so at most 512 levels; folder links are never walked), and it awaits each level",
  "apps/desktop/src/ui/code/view/theme.ts: tagOf":
    "not user JSON: a theme's tag names are Kinetic's own (fn(...) wraps one plain name, one level)",
  "apps/desktop/src/diagnostics/sanitize.ts: clean":
    "its own caps: 8 levels (MAX_DEPTH) and SANITIZE_BUDGET",
  "packages/project/src/operations/set-project-pref.ts: walk": "its own cap: MAX_PREF_DEPTH (100)",
  "apps/desktop/src/shared/component-table.ts: propDef": "its own cap: 8 levels",
  "apps/desktop/src/worker/describe-components.ts: describeProp": "its own cap: 8 levels",
  "packages/engine/src/props.ts: checkPropDef":
    "a component's prop definitions, written in code, not JSON",
  "packages/engine/src/props.ts: stripping":
    "a component's prop definitions, checked by checkPropDef",
  "packages/engine/src/metadata.ts: walk":
    "a component's or modifier's prop definitions, written in code, not JSON",
  "packages/project/src/operations/unknown-member.ts: inItem":
    "three levels: a track, its clips, their modifiers",
  "packages/project/src/seen.ts: left": "one level: a whole item's members, which have no parts",
  "packages/project/src/parse.ts: value":
    "only after JSON.parse failed, to find where; an overflow there is caught and gives no position",
  "packages/project/src/validate.ts: emit": "zod's issues, nested as deep as the project schema",
  "packages/project/src/formats.ts: gcd": "numbers: Euclid's steps, a few dozen at most",
  "packages/project/src/frame-values.ts: walk":
    "follows the project schema's nesting only (a few levels), never the document's own depth",
  "apps/desktop/src/shared/strings/format.ts: walk":
    "a message pattern: a plural can't hold a plural, so two levels",
  "apps/desktop/src/main/snapshots.ts: walk":
    "a folder on disk, as deep as the system's path limit allows",
  "apps/desktop/src/main/snapshots.ts: removeTree":
    "a folder on disk, as deep as the system's path limit allows",
  "apps/desktop/src/main/techniques.ts: walk": "its own cap: 3 levels of folders",
  "apps/desktop/src/main/mcp/topics.ts: typeText":
    "an operation's payload schema, written in code, not JSON",
  "apps/desktop/src/main/templates/stale-builds.ts: removeTree":
    "a folder on disk, as deep as the system's path limit allows",
  "apps/desktop/src/ui/look/kit/Menu.tsx: countEntries": "the app's own menus",
  "apps/desktop/src/ui/panels/timeline/model/model.ts: mergeRuns":
    "halves the list of tracks each call: log2 of the track count deep",
  "apps/desktop/src/ui/look/kit/Menu.tsx: flat": "the app's own menus",
  "apps/desktop/src/ui/look/kit/Menu.tsx: filterEntries": "the app's own menus",
  "apps/desktop/src/ui/panels/inspector/inspector-model.ts: hasKeys": GATED(
    "a clip's values in the project document (parseProjectText)",
  ),
  "apps/desktop/src/ui/panels/inspector/inspector-model.ts: itemDefault":
    "a prop definition from the component table, which caps it at 8 levels",
  "apps/desktop/src/ui/panels/inspector/inspector-model.ts: withMember":
    "a member path from a prop definition (the component table caps it at 8 levels)",
  "packages/engine/src/props.ts: checkWords":
    "a component's prop definitions, checked by checkPropDef",
  "packages/project/src/safe-zones/builtins.ts: deepFreeze": "built-in constants",
  "apps/desktop/src/ui/layout/validate.ts: walk": GATED(
    "a saved layout (settings and state: checkPlainJson, parseJsonText)",
  ),
  "apps/desktop/src/ui/layout/api.ts: any": GATED("a layout validateLayout passed"),
  "apps/desktop/src/ui/layout/dock-tree.ts: clone": GATED(
    "the dock tree built from a checked layout",
  ),
  "apps/desktop/src/ui/layout/dock-tree.ts: leavesOf": GATED(
    "the dock tree built from a checked layout",
  ),
  "apps/desktop/src/ui/layout/dock-tree.ts: shape": GATED(
    "the dock tree built from a checked layout",
  ),
  "apps/desktop/src/ui/layout/presets.ts: ids": "the built-in presets' dock trees, made in code",
  "apps/desktop/src/ui/layout/seams.ts: visit": GATED("the dock tree built from a checked layout"),
  "apps/desktop/src/ui/layout/seams.ts: sigOf": GATED("the dock tree built from a checked layout"),
  "packages/project/src/operations/neighbours.ts: placedAsIn":
    "the call inside a restoreRemoved, from a payload applyOperation capped (MAX_PAYLOAD_DEPTH)",
  "packages/project/src/operations/about.ts: typesOf":
    "an operation's payload schema, written in code",
  "apps/desktop/src/main/mcp/tool-lint.ts: holdsNumber":
    "a tool's own schemas, written in code; one that holds itself is followed once",
  "apps/desktop/src/main/mcp/tool-lint.ts: visit":
    "a tool's own schemas, written in code; one that holds itself is followed once",
  "apps/desktop/src/main/smoke.ts: listener": LISTENER,
  "apps/desktop/src/ui/extension-api/host.ts: un": LISTENER,
  "apps/desktop/src/ui/layout/dockview-adapter.ts: done": LISTENER,
  "apps/desktop/src/ui/shell/Dock.tsx: check": LISTENER,
  "apps/desktop/src/main/ipc.ts: requireUi": NOT_RECURSION,
  "apps/desktop/src/ui/layout/keep-scroll.ts: again": NOT_RECURSION,
  "apps/desktop/src/ui/panels/preview/playback.ts: tick": NOT_RECURSION,
  "apps/desktop/src/ui/panels/timeline/TimelinePanel.tsx: step": NOT_RECURSION,
  "apps/desktop/src/ui/panels/timeline/add-clip.ts: title": NOT_RECURSION,
  "apps/desktop/src/ui/settled.ts: tick": NOT_RECURSION,
  "packages/engine/src/sandbox.ts: SandboxDate": NOT_RECURSION,
  "apps/desktop/src/main/project-session.ts: onWatchError": NOT_RECURSION,
  "apps/desktop/src/main/update-checks.ts: schedule": NOT_RECURSION,
  "apps/desktop/src/ui/extension-api/host.ts: registerCheckSource": NOT_RECURSION,
  "apps/desktop/src/ui/extension-api/host.ts: registerPanel": NOT_RECURSION,
  "apps/desktop/src/ui/extension-api/host.ts: registerStatusItem": NOT_RECURSION,
  "apps/desktop/src/ui/layout/api.ts: attempt": NOT_RECURSION,
  "apps/desktop/src/ui/look/kit/focus-modality.ts: attempt": NOT_RECURSION,
  "apps/desktop/src/ui/layout/api.ts: createElement": NOT_RECURSION,
  "apps/desktop/src/ui/layout/api.ts: focusTab": NOT_RECURSION,
  "apps/desktop/src/ui/layout/api.ts: go": NOT_RECURSION,
  "apps/desktop/src/ui/layout/tab-overflow.ts: focusTabCell": NOT_RECURSION,
  "apps/desktop/src/ui/panels/preview/commands.ts: does": NOT_RECURSION,
  "apps/desktop/src/ui/panels/preview/commands.ts: title": NOT_RECURSION,
  "apps/desktop/src/ui/panels/preview/playback.ts: pump": NOT_RECURSION,
  "apps/desktop/src/ui/shell/start.ts: nextNotice": NOT_RECURSION,
};

function sources(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return n === "node_modules" ? [] : sources(p);
      return /\.(ts|tsx|mts|cts|js|mjs)$/.test(n) && !n.endsWith(".d.ts") ? [p] : [];
    });
}

const KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "function",
  "constructor",
]);
const DECL = [
  /^(\s*)(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]/,
  /^(\s*)(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|(?:<[^>]*>)?\(|[A-Za-z_$][\w$]*\s*=>)/,
  // a method: its parameters run on, or it ends `) {` / `): T {` (a call never has both)
  /^(\s+)(?:(?:private|public|protected|static|async|override|get|set)\s+)*#?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\((?:$|[^;=]*\)\s*(?::[^{};=]+)?\{\s*$)/,
];
const indentOf = (l: string) => (/^\s*/.exec(l) as RegExpExecArray)[0].length;

/** Every function that calls itself, as `<rel file>: <name>`. */
function selfCalling(): string[] {
  const out = new Set<string>();
  for (const root of ROOTS)
    for (const file of sources(join(REPO, root))) {
      const lines = stripComments(readFileSync(file, "utf8"), "ts").split("\n");
      lines.forEach((line, i) => {
        for (const re of DECL) {
          const m = re.exec(line);
          if (!m) continue;
          const [, pad, name] = m as unknown as [string, string, string];
          if (KEYWORDS.has(name)) break;
          let end = i + 1;
          while (end < lines.length) {
            const l = lines[end] as string;
            if (l.trim() !== "" && indentOf(l) <= pad.length) break;
            end++;
          }
          const body = [line.slice(m[0].length), ...lines.slice(i + 1, end)].join("\n");
          const n = name.replace("$", "\\$");
          // a call of its own name, or the name handed on as a callback (`.map(walk)`)
          const call = new RegExp(
            `(?:^|[^\\w$.#])${n}\\s*\\(|this\\.#?${n}\\s*\\(|[(,]\\s*${n}\\s*[),]`,
          );
          if (call.test(body)) out.add(`${relative(REPO, file).split(sep).join("/")}: ${name}`);
          break;
        }
      });
    }
  return [...out].sort();
}

describe("recursion over unknown JSON (#263)", () => {
  it("every function that calls itself is listed with why it can't overflow", () => {
    const found = selfCalling();
    expect(found.filter((f) => !(f in ALLOWED))).toEqual([]);
    expect(Object.keys(ALLOWED).filter((f) => !found.includes(f))).toEqual([]);
  });
});
