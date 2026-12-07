/**
 * Loads the shared code view (`ui/code/view/`) on first use: it is its own bundle
 * (`dist/code-view.js`, about 0.9 MB as the app builds), so start-up pays nothing for CodeMirror.
 * The Code viewer (plan Task 25) and the Code Editor window (Task 48) call `loadCodeView()` and
 * mount with the `create` it gives; its words (CodeMirror's phrases) come from the strings here,
 * in the page's language.
 */
import { t } from "../../shared/strings/index.js";
import type { CodeViewHandle, CodeViewOptions, createCodeView, ScrollMark } from "./view/index.js";

export type { CodeViewHandle, ScrollMark };

/** What a caller gives: everything but CodeMirror's words, which the loader adds. */
export type CodeViewArgs = Omit<CodeViewOptions, "phrases">;
export type CreateCodeView = (parent: HTMLElement, o: CodeViewArgs) => CodeViewHandle;

/** What the code view's module gives (its types only are imported here: an arch rule). */
interface ViewModule {
  createCodeView: typeof createCodeView;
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

/**
 * The code view's `create`, once its bundle has loaded (once per page). Rejects when it can't
 * load (the next call tries again).
 */
export async function loadCodeView(): Promise<CreateCodeView> {
  // a URL, not a module name, so the page's bundle leaves it to the browser (build.mjs)
  const url = new URL("code-view.js", document.baseURI).href;
  loading ??= (import(url) as Promise<ViewModule>).catch((e: unknown) => {
    loading = undefined;
    throw e;
  });
  const mod = await loading;
  return (parent, o) => mod.createCodeView(parent, { ...o, phrases: codeMirrorPhrases() });
}
