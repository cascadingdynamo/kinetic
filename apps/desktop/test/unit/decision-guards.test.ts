/**
 * Four decisions kept by reading the sources, each with its short list of exceptions:
 * - project.json is written by the project writer alone; every other change is an operation
 *   (hard rules 2 and 3);
 * - a project path never goes through a name ending in .asar, so a new file that reaches the disk
 *   says how its paths are checked;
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
  "main/import-files.ts":
    "only reads project.json; copies new files into assets/, and its caller writes the edit",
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

const CHECKED = "asks way-out.ts (wayOut, traceLinks, refuseAsarFile) before it uses a path";
const GIVEN = "opens only paths that project-folder.ts or output-guard.ts checked";
const FIXED = "only fixed names in the project folder or .kinetic, never one the project gives";
const TRACED = "opens project.json where projectFileOf in agent-drafts.ts traced it";
const SEAM = "file steps that callers give a checked path";
const NEW_FOLDER = "makes a new project from Kinetic's own resources, in a folder the user picked";
const OWN = "Kinetic's own files, the user's profile or a file the user picked, not a project's";

/** Files of main that reach the disk, and why none opens a project path that goes through a name
    ending in .asar, which Electron's `node:fs` reads as an archive (shared/asar-name.ts).
    shortcut: it knows files, not reads: a new unchecked read in a file listed here passes, so
    review looks at those. Upgrade: a type that only `traceLinks` gives, taken by every read. */
const DISK_USERS: Record<string, string> = {
  "agent-access.ts": OWN,
  "agent-drafts.ts": CHECKED,
  "agent-import.ts":
    "starter-font.ts writes in the project folder, once import-files.ts has checked that folder",
  "agent-requests.ts": FIXED,
  "agent-settings.ts": FIXED,
  "agent-write.ts": FIXED,
  "app-export.ts":
    "the folder comes from the system dialog; output-guard.ts checks the video's path first",
  "app-frame.ts": "the file comes from the system dialog; app-export.ts checks it first",
  "app-import.ts": "hands files to import-files.ts, which asks the check itself",
  "asset-choice.ts": CHECKED,
  "atomic-file.ts": SEAM,
  "bounded-file.ts": SEAM,
  "bundle-components.ts": CHECKED,
  "bundler/components-plugin.ts": "asks project-boundary.ts (withinProject) before it reads",
  "bundler/esbuild-wasm-guarded.ts": OWN,
  "bundler/index.ts": OWN,
  "cli-apply.ts": FIXED,
  "cli-import.ts": "only the project folder's own real path; import-files.ts checks the files",
  "cli.ts": CHECKED,
  "code-files.ts": CHECKED,
  "crash-marker.ts": OWN,
  "draft-review.ts": TRACED,
  "draft-view.ts": TRACED,
  "editor.ts": CHECKED,
  "export-checks.ts": "looks only at paths that render-host.ts asked output-guard.ts about",
  "export-partial.ts": GIVEN,
  "free-space.ts": "opens nothing: asks how full the drive of a folder is",
  "gone-screen.ts": OWN,
  "import-files.ts": CHECKED,
  "ipc.ts": "hands main's file steps to the modules listed here",
  "keyed-file.ts": FIXED,
  "launch-args.ts": "only asks whether a folder the user gave is there",
  "library-folder.ts": OWN,
  "library.ts": OWN,
  "load-payload.ts": GIVEN,
  "local-folder.ts": FIXED,
  "locales.ts": OWN,
  "mcp/export-file.ts": CHECKED,
  "mcp/friction.ts": OWN,
  "mcp/powers.ts": CHECKED,
  "mcp/projects.ts": CHECKED,
  "mcp/seen.ts": FIXED,
  "moved-files.ts": CHECKED,
  "mp4-check.ts": GIVEN,
  "output-guard.ts": CHECKED,
  "output-log.ts": OWN,
  "pending-file.ts": OWN,
  "project-boundary.ts": CHECKED,
  "project-cache.ts": FIXED,
  "project-folder.ts": CHECKED,
  "project-local.ts": FIXED,
  "project-session.ts": "watches the folder, and opens project.json through project-folder.ts",
  "project-write.ts": FIXED,
  "render-host.ts": GIVEN,
  "render-recovery.ts": OWN,
  "revisions.ts": FIXED,
  "safe-zone-files.ts": OWN,
  "settings-migrate.ts": OWN,
  "settings-transfer.ts": OWN,
  "settings.ts": OWN,
  "snapshot-restore.ts": "changes code through code-files.ts",
  "snapshot-session.ts":
    "reads copies through snapshots.ts, project.json through project-folder.ts",
  "snapshots.ts": "skips such a name in its walk of components/",
  "staged-file.ts": SEAM,
  "sound-files.ts": CHECKED,
  "start.ts": OWN,
  "starter-font.ts": FIXED,
  "state.ts": OWN,
  "techniques.ts": "skips such a name in its walk of techniques/",
  "templates/create-project.ts": NEW_FOLDER,
  "templates/creates-in-flight.ts": NEW_FOLDER,
  "templates/make-generated.ts": NEW_FOLDER,
  "templates/make-resource.ts": NEW_FOLDER,
  "templates/stale-builds.ts": NEW_FOLDER,
  "ui-window.ts": OWN,
  "update-download.ts": "only the verified release's package, in the user's Downloads folder",
  "waveform-files.ts": GIVEN,
  "way-out.ts": "the check itself",
  "window-app.ts": OWN,
  "write-lock.ts": FIXED,
};
const usesDisk = (code: string) =>
  /["'](?:node:)?(?:original-)?fs(?:\/promises)?["']|\bREAL_IO\b|\bioOf\(|\bFileIo\b/.test(code);

describe("project paths through a name ending in .asar are refused", () => {
  it("only the listed files of main reach the disk, and those marked so ask the check", () => {
    const files = uiFiles(/./, join(SRC, "main"))
      .filter(isUiScript)
      .map((f) => ({ name: relative(join(SRC, "main"), f).split(sep).join("/"), code: read(f) }));
    expect(
      checkOptOuts(
        files.filter((f) => usesDisk(f.code)).map((f) => f.name),
        DISK_USERS,
      ),
      "A file outside the list reaches the disk. Electron reads a project path through a name " +
        "ending in .asar differently, so a path that a project or an agent names goes through " +
        "wayOut or traceLinks (main/way-out.ts) first. Then list the file in DISK_USERS with the " +
        "reason; take out an entry that is gone.",
    ).toEqual(NONE);
    const unasked = files.filter(
      (f) => DISK_USERS[f.name] === CHECKED && !/\/way-out\.js["']/.test(f.code),
    );
    expect(unasked.map((f) => f.name)).toEqual([]);
  });

  it("finds each way to the disk", () => {
    for (const code of [
      'import { readFile } from "node:fs/promises";',
      'import fs from "fs";',
      'const { readFileSync } = require("original-fs");',
      "const bytes = await REAL_IO.readFile(path);",
      "const io = ioOf(part);",
      "export const read = (io: FileIo, path: string) => io.readFile(path);",
    ])
      expect(usesDisk(code)).toBe(true);
    expect(usesDisk('import { join } from "node:path";')).toBe(false);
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
  "busy-elsewhere.ts":
    "notices that the user acted since the focus was handed on; runs nothing and leaves the key be",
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
