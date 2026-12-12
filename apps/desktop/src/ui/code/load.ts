/**
 * Loads the shared code view (`ui/code/view/`) on first use: it is its own bundle
 * (`dist/code-view.js`, about 0.9 MB as the app builds), so start-up pays nothing for CodeMirror.
 * The Code viewer (plan Task 25) and the Code Editor window (Task 48) call `loadCodeView()` and
 * mount with the `create` it gives; its words (CodeMirror's phrases) come from the strings here,
 * in the page's language.
 */
import { t } from "../../shared/strings/index.js";
import type {
  CodeViewHandle,
  CodeViewOptions,
  createCodeView,
  mergeCode,
  ScrollMark,
} from "./view/index.js";

export type { CodeViewHandle, ScrollMark };

/** What a caller gives: everything but CodeMirror's words, which the loader adds. */
export type CodeViewArgs = Omit<CodeViewOptions, "phrases">;
export type CreateCodeView = (parent: HTMLElement, o: CodeViewArgs) => CodeViewHandle;

/** What the code view's module gives (its types only are imported here: an arch rule). */
interface ViewModule {
  createCodeView: typeof createCodeView;
  mergeCode: typeof mergeCode;
}

/** CodeMirror's English phrases (its own keys) to the app's strings, in the page's language:
    every phrase the bundled code view says (code-view-phrases.test.ts bundles it and checks, so
    an update or a package that adds one fails there). */
export function codeMirrorPhrases(): Record<string, string> {
  return {
    "Fold line": t("code.view.foldLine"),
    "Unfold line": t("code.view.unfoldLine"),
    "folded code": t("code.view.foldedCode"),
    unfold: t("code.view.unfold"),
    "Folded lines": t("code.view.foldedLines"),
    "Unfolded lines": t("code.view.unfoldedLines"),
    to: t("code.view.lineRangeTo"),
    "Selection deleted": t("code.view.selectionDeleted"),
  };
}

let loading: Promise<ViewModule> | undefined;

/** Load the editor and its shared line diff only on demand. */
function loadModule(): Promise<ViewModule> {
  // a URL, not a module name, so the page's bundle leaves it to the browser (build.mjs)
  const url = new URL("code-view.js", document.baseURI).href;
  loading ??= (import(url) as Promise<ViewModule>).catch((e: unknown) => {
    loading = undefined;
    throw e;
  });
  return loading;
}

/** Resolve a simultaneous save with the same line diff the view uses to keep the cursor. */
export async function mergeCodeText(
  base: string,
  typed: string,
  disk: string,
): Promise<string | null> {
  return (await loadModule()).mergeCode(base, typed, disk);
}

/**
 * The code view's `create`, once its bundle has loaded (once per page). Rejects when it can't
 * load (the next call tries again).
 */
export async function loadCodeView(): Promise<CreateCodeView> {
  const mod = await loadModule();
  return (parent, o) => mod.createCodeView(parent, { ...o, phrases: codeMirrorPhrases() });
}
