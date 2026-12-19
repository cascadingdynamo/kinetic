/**
 * Three decisions kept by reading the sources, each with its short list of exceptions:
 * - project.json is written by the project writer alone; every other change is an operation
 *   (hard rules 2 and 3);
 * - the Inspector asks the clip source what a clip's content is, never `clip.component` (ADR 0015);
 * - shortcuts live in commands, so a key listener on a window or a container is listed (ADR 0005).
 *
 * Known limits: they read names, one file at a time. A path to project.json handed in from another
 * file, a key compared inside a helper and an alias of a clip's member are left to review.
 */
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkOptOuts,
  finding,
  inKit,
  isUiScript,
  rel,
  stripComments,
  UI_DIR,
  uiFiles,
  uiSources,
} from "./look-scan.js";

const read = (f: string) => stripComments(readFileSync(f, "utf8"), "ts");
const NONE = { unlisted: [], stale: [], noReason: [] };

const SRC = join(UI_DIR, "..");

/** Files that write to disk and name project.json, or replace a file of the user's. */
const PROJECT_WRITERS: Record<string, string> = {
  "main/project-write.ts": "the project writer: every operation is saved here",
  "main/snapshot-restore.ts": "puts a whole snapshot back, after taking one of what was there",
  "main/snapshots.ts": "copies project.json into .kinetic/snapshots, never onto it",
  "main/code-files.ts": "replaces component code only: its paths are all inside components/",
  "main/agent-drafts.ts": "only replaces proposals in .kinetic/drafts under the project write lock",
  "main/safe-zone-files.ts":
    "only replaces an opened set in the Safe Zones library and always exports to a new file",
  "main/staged-file.ts": "checks a temporary file on behalf of the listed replacement callers",
  "main/cli.ts": "writes a rendered picture; names project.json only in what it prints",
  "main/templates/make-generated.ts": "makes a new project's first project.json",
  "main/templates/make-resource.ts": "makes a new project's first project.json from a template",
};

const NAMES_PROJECT = /["'`/]project\.json["'`]/;
const WRITES =
  /\b(?:writeFile(?:Sync)?|writeNew(?:File)?|createStagedFile|write(?:Text|Json|Bytes)Atomic|writeJsonSync|appendFile(?:Sync)?|createWriteStream|copyFile(?:Sync)?|cp(?:Sync)?|rename(?:Sync|WithRetry)?|moveToFree)\s*\(/;

/** Whether `code` can write project.json: it names it and writes, or replaces a file in place. */
const writesProject = (code: string) =>
  (NAMES_PROJECT.test(code) && WRITES.test(code)) ||
  /\breplace(?:IfUnchanged|StagedFile)\s*[(<]/.test(code);

describe("project.json has one writer", () => {
  it("only the listed files may write it", () => {
    const found = uiFiles(/./, SRC)
      .filter(isUiScript)
      .map((f) => ({ name: relative(SRC, f).split(sep).join("/"), code: read(f) }))
      // where replaceIfUnchanged is defined
      .filter((f) => f.name !== "main/atomic-file.ts" && writesProject(f.code))
      .map((f) => f.name);
    expect(
      checkOptOuts(found, PROJECT_WRITERS),
      "A file outside the list can write project.json. Every change to a project is an operation, " +
        "so that it is checked, kept in History and undone (hard rules 2 and 3): send it through " +
        "applyProjectBatch (main/project-write.ts). If the file doesn't change a project, list it " +
        "in PROJECT_WRITERS with the reason; take out an entry that is gone.",
    ).toEqual(NONE);
  });

  it("finds a write beside the name, and a replace without it; a read is fine", () => {
    expect(writesProject('await writeFile(join(dir, "project.json"), JSON.stringify(doc));')).toBe(
      true,
    );
    expect(writesProject('await io.writeNew(dir + "/project.json", text);')).toBe(true);
    expect(writesProject('await createStagedFile(dir + "/project.json", bytes, io);')).toBe(true);
    expect(writesProject("await replaceIfUnchanged(file, was, next, io, failed);")).toBe(true);
    expect(writesProject("await replaceStagedFile(file, was, next, io, current);")).toBe(true);
    expect(writesProject('await readFile(join(dir, "project.json"), "utf8");')).toBe(false);
    expect(writesProject('await writeFile(join(dir, "state.json"), text);')).toBe(false);
  });
});

/** Lines of the Inspector that read a `component` member. */
const COMPONENT_READS: Record<string, string> = {
  "panels/inspector/InspectorPanel.tsx: const Body = entry.component;":
    "the section's React component, not a clip's",
  "panels/inspector/builtin-sections.tsx: const names = new Set(c.map((x) => x.clip.component));":
    "known gap (#551): whether the selected clips share their content. It needs an answer from the clip source before a second kind of clip ships, which would have no content section here",
};

/** The source lines of `code` that ask a clip for its component. */
const componentReads = (code: string): string[] =>
  code
    .split("\n")
    .filter((l) =>
      /\.component\b|\[\s*["'`]component["'`]\s*\]|\bgetComponent\b|\{[^{}]*\bcomponent\b[^{}]*\}\s*=(?![=>])/.test(
        l,
      ),
    );

describe("the Inspector asks the clip source (ADR 0015)", () => {
  it("reads no clip's component itself", () => {
    const files = uiSources("script").filter((f) => /^(?:panels\/)?inspector\//.test(rel(f)));
    expect(files.length).toBeGreaterThan(5);
    expect(
      checkOptOuts(
        files.flatMap((f) => componentReads(read(f)).map((l) => finding(f, l))),
        COMPONENT_READS,
      ),
      "The Inspector reads a clip's component. A clip from another source (a video) has none, so " +
        "what a clip's content is comes from clipSectionsOf (ui/extension-host/clip-sections.ts, " +
        "the engine's clipContentSections; ADR 0015). Ask it, or list a read that isn't of a clip " +
        "in COMPONENT_READS with the reason; take out an entry that is gone.",
    ).toEqual(NONE);
  });

  it("finds each way to read it, and leaves a section's registration alone", () => {
    const bad = [
      "const def = table.get(clip.component);",
      'const name = clip["component"];',
      "const { component, props } = clip;",
      "const def = getComponent(name);",
    ];
    expect(componentReads(bad.join("\n"))).toEqual(bad);
    expect(componentReads("      component: ClipSection,\n  readonly component: FC;")).toEqual([]);
  });
});

/** Files that listen for keys with a listener of their own, not a control's `onKeyDown`. */
const KEY_LISTENERS: Record<string, string> = {
  "commands/registry.ts": "the one handler that runs commands from their shortcuts",
  "extension-host/user-action.ts": "notes that the user pressed something; acts on no key",
  "layout/api.ts": "Escape cancels a panel drag, only while one is under way",
  "layout/dockview-adapter.ts":
    "menu, arrow and Delete keys on a focused tab, as Dockview has them",
  "look/kit/focus-modality.ts": "notes whether the keyboard was used last; acts on no key",
  "look/kit/keystroke.ts": "drops the rest of a keystroke whose press opened or closed something",
  "look/kit/number-scrub.ts": "Escape cancels a number drag, only while one is under way",
  "settings/SettingsView.tsx":
    "known gap (#551): the Settings window's Ctrl+F (its search field) and Escape (close) are not commands",
  "test-hooks.ts": "the tests' key barrier",
};

/** Whether `code` adds a key listener itself: it names the event, or sets `onkeydown`. */
const listensForKeys = (code: string) =>
  /(["'`])key(?:down|up|press)\1|\.onkey(?:down|up|press)\s*=(?!=)/.test(code);

/** Keys a focused control or list may handle itself: moving, choosing, leaving, its menu. */
const CONTROL_KEY =
  /^(?:Arrow(?:Up|Down|Left|Right)|Home|End|Page(?:Up|Down)|Enter| |Tab|Escape|Backspace|Delete|ContextMenu|F10)$/;

/** The other keys that `code`, with an `onKeyDown` in its markup, compares with. */
const shortcutKeys = (code: string): string[] =>
  /\bonKey(?:Down|Up|Press)(?:Capture)?\b/.test(code)
    ? [...code.matchAll(/\.(?:key|code)\s*[!=]==?\s*(["'`])(.*?)\1/g)]
        .map((m) => m[2] as string)
        .filter((k) => !CONTROL_KEY.test(k))
    : [];

describe("shortcuts live in commands (ADR 0005)", () => {
  const fix =
    "A shortcut bound by hand is missing from the menus, the palette and the shortcut list, and can " +
    "clash with a command's. Give the action a command with a `shortcut` (registerCommand, " +
    "docs/guide/app-shell.md). ";

  it("only the listed files add a key listener", () => {
    const found = uiSources("script")
      .filter((f) => listensForKeys(read(f)))
      .map(rel);
    expect(
      checkOptOuts(found, KEY_LISTENERS),
      `${fix}A listener that is no shortcut is listed in KEY_LISTENERS with the reason; take out an entry that is gone.`,
    ).toEqual(NONE);
  });

  it("outside the kit, a control's onKeyDown handles only a control's keys", () => {
    const found = uiSources("script")
      .filter((f) => !inKit(rel(f)) && !(rel(f) in KEY_LISTENERS))
      .flatMap((f) => shortcutKeys(read(f)).map((k) => `${rel(f)}: ${k}`));
    expect(found, `${fix}A control's own keys are those in CONTROL_KEY.`).toEqual([]);
  });

  it("finds a listener and a shortcut in an onKeyDown; a list's arrow keys are fine", () => {
    expect(listensForKeys('window.addEventListener("keydown", onKey);')).toBe(true);
    expect(listensForKeys("document.onkeydown = onKey;")).toBe(true);
    expect(listensForKeys("<ul onKeyDown={onKey}>")).toBe(false);
    expect(
      shortcutKeys('<div onKeyDown={(e) => { if (e.ctrlKey && e.key === "s") save(); }} />'),
    ).toEqual(["s"]);
    expect(
      shortcutKeys('<ul onKeyDown={(e) => { if (e.key === "ArrowDown") next(); }} />'),
    ).toEqual([]);
  });
});
