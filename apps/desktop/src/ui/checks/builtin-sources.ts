/**
 * The app's own check sources, registered through the extension API exactly as an outside
 * extension would: project checks (project.json, component builds, missing files, the preview
 * worker's findings) and clips that failed to draw, grouped under their clip id.
 */
import type { ClipError } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { componentName } from "../../shared/clip-name.js";
import { codeFileRefusal } from "../../shared/code-files.js";
import { ipcCode, ipcMessage } from "../../shared/project-error.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { reportFailure } from "../command-errors.js";
import { openSettings } from "../commands/overlays.js";
import type { ApiCheck, KineticApi, Unregister } from "../extension-api/index.js";
import { appendOutput } from "../output/log.js";
import { pageComponents, subscribePageComponents } from "../page-components.js";
import { allProblems, useStore } from "../store.js";
import { projectCheckTitle } from "./check-titles.js";
import { bindCodeLocation } from "./code-location.js";
import { bindMissingFile, missingFiles } from "./missing-file.js";

export { ipcMessage };

const error = (what: UiText<"errorWhat">, fix: UiText<"errorFix">) =>
  t("app.error.toast", { what, fix });

/** The toast's words for a file the editor didn't get, from main's code (E18); null for a
    failure main gave no code (an application issue). */
export function editorFailureText(e: unknown): UiText<"toast"> | null {
  const coded = ipcCode(e);
  if (!coded) return null;
  const v = coded.values;
  const file = userText(v.file ?? "");
  switch (coded.code) {
    case "noEditor":
      return error(t("editor.noEditor.what"), t("editor.noEditor.fix"));
    case "notFound":
      return error(
        t("editor.notFound.what", { command: userText(v.command ?? "") }),
        t("editor.command.fix"),
      );
    case "notStarted":
      return error(
        t("editor.notStarted.what", { command: userText(v.command ?? "") }),
        t("editor.command.fix"),
      );
    case "badCommand":
      return error(t("editor.badCommand.what"), t("editor.command.fix"));
    case "missing":
      return error(t("editor.file.what", { file }), t("editor.file.missing"));
    case "outside":
      return error(t("editor.file.what", { file }), t("editor.file.outside"));
    case "asar":
      return error(
        t("editor.file.what", { file }),
        t("project.asar.fix", { item: userText(v.item ?? "") }),
      );
    case "invalid":
      return error(t("editor.file.what", { file }), t("editor.file.invalid"));
    case "notFile":
      return error(t("editor.file.what", { file }), t("editor.file.notFile"));
    case "notOpenable":
      return error(t("editor.file.what", { file }), t("editor.file.notOpenable"));
    default:
      return null;
  }
}

/** Opens a project file at a line; a failure becomes a toast saying why (main's English words
    go to Output, which keeps details such as a Windows editor's path trouble). */
export async function openSource(file: string, line?: number): Promise<void> {
  try {
    await window.kinetic.project.openInEditor(file, line);
  } catch (e) {
    const text = editorFailureText(e);
    if (!text) {
      // no code: not the user's setup but an application issue (diagnostics, one toast)
      reportFailure({ id: "project.openInEditor", title: t("checks.row.open") }, e);
      return;
    }
    // the user's own setup (an editor, a file): its English details belong in Output
    appendOutput({ level: "error", source: "Editor", text: ipcMessage(e) });
    // No editor yet, or one that isn't there or doesn't start: the way forward is one click away,
    // in Settings.
    const settings = ipcCode(e)?.code;
    if (
      settings === "noEditor" ||
      settings === "notFound" ||
      settings === "notStarted" ||
      settings === "badCommand"
    ) {
      useStore.getState().toast(text, "warn", [
        {
          label: t("checks.openSettings"),
          run: () => openSettings({ settingId: "kinetic.editing.editorCommand" }),
        },
      ]);
    } else useStore.getState().toast(text, "bad");
  }
}

async function openClip(c: ClipError): Promise<void> {
  const where = await window.kinetic.project
    .locateClip({ clipId: c.clipId, component: c.component, kind: c.kind })
    .catch(() => null);
  if (!where) {
    useStore.getState().toast(t("checks.clip.notFound", { clip: userText(c.clipId) }), "bad");
    return;
  }
  await openSource(where.file, where.line);
}

function place(p: Pick<Problem, "file" | "line" | "column" | "path">): string {
  if (p.file === undefined) return p.path.length > 0 ? p.path.join(".") : "";
  const at =
    p.line === undefined ? "" : `:${p.line}${p.column === undefined ? "" : `:${p.column}`}`;
  return `${p.file}${at}`;
}

/** A file of the project's code (a component and what it imports), not its data or media. */
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;

function fromProject(p: Problem): ApiCheck {
  const target = p.file ?? (p.path.length > 0 ? "project.json" : undefined);
  const check: ApiCheck = {
    severity: p.severity,
    message: p.message,
    code: p.code,
    where: place(p),
    kind: p.file !== undefined && CODE_FILE.test(p.file) ? "code" : "project",
    ...(p.clipId !== undefined ? { clip: p.clipId } : {}),
    ...(p.file !== undefined ? { file: p.file } : {}),
    ...(target !== undefined ? { open: () => void openSource(target, p.line) } : {}),
  };
  if (
    p.file &&
    p.line &&
    (check.kind === "code" || (p.code === "component-build" && !codeFileRefusal(p.file)))
  )
    return bindCodeLocation(check, {
      file: p.file,
      line: p.line,
      ...(p.lineHash !== undefined ? { lineHash: p.lineHash } : {}),
    });
  return check;
}

function fromClip(c: ClipError): ApiCheck {
  const at = c.location;
  const frame = t("checks.clip.where", {
    component: componentName(c.component, pageComponents()),
    frame: c.frame,
  });
  const check: ApiCheck = {
    severity: "error",
    message: c.message,
    code: c.kind,
    where: at ? `${frame} · ${place({ ...at, path: [] })}` : frame,
    group: { id: c.clipId, title: t("checks.clip.title", { clip: userText(c.clipId) }) },
    clip: c.clipId,
    // a clip fails to draw because of its component's code
    kind: "code",
    ...(at ? { file: at.file } : {}),
    open: at ? () => void openSource(at.file, at.line) : () => void openClip(c),
  };
  return at ? bindCodeLocation(check, at) : check;
}

/** Registers the built-in sources through `api` (owner "checks"); returns one function that removes both. */
export function registerBuiltInCheckSources(api: KineticApi): Unregister {
  const offProject = api.registerCheckSource({
    id: "checks.project",
    get: () => {
      const s = useStore.getState();
      const missing = missingFiles(s);
      return allProblems(s).map((p) => bindMissingFile(fromProject(p), missing.get(p)));
    },
    // each check's name (Mute and Unmute say it, never the code)
    titleOf: projectCheckTitle,
    subscribe: (onChange) => {
      let last = allProblems(useStore.getState());
      return useStore.subscribe((s) => {
        const next = allProblems(s);
        if (next === last) return;
        last = next;
        onChange();
      });
    },
  });
  try {
    const offClips = api.registerCheckSource({
      id: "checks.clips",
      get: () => useStore.getState().clipErrors.map(fromClip),
      subscribe: (onChange) => {
        let last = useStore.getState().clipErrors;
        const offStore = useStore.subscribe((s) => {
          if (s.clipErrors === last) return;
          last = s.clipErrors;
          onChange();
        });
        // a component's shown name depends on the project's own
        const offNames = subscribePageComponents(() => {
          if (last.length > 0) onChange();
        });
        return () => {
          offStore();
          offNames();
        };
      },
    });
    return () => {
      offClips();
      offProject();
    };
  } catch (e) {
    offProject();
    throw e;
  }
}
