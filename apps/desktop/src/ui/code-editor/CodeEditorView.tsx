/**
 * The Code Editor window's content (plan Task 48; look picks C3 A and C4 A): the system draws the
 * title bar; the window's own row holds the file tabs, then Go to File (Ctrl+P) and Keep on Top
 * at its end; the code fills the middle; the status bar at the bottom shows whether the file
 * shown is saved, as a badge with its short name (the main window keeps its own state there too).
 *
 * - **Tabs**: the kit's FileTabs (one strip with an orientation, so Task 49 can stand it on its
 *   side): a fixed width name that ends in "…", the whole path in the tooltip, one slot for the
 *   dirty dot or the close X (pointer only: Ctrl+W closes from the keyboard). Arrows move between
 *   tabs; Tab goes on to the code.
 * - **The code** is the shared code view in edit mode (`ui/code/view/`), made once: another tab
 *   shows in the same view (`open`); a tab renamed goes on in place; a new text from the history
 *   (Undo, Redo) shows in place, the cursor kept (`setDoc`). Its saves go to the session.
 * - **Nothing moves**: the row, the code area and the status bar keep their size in every state;
 *   the empty state and "File not found" lie over the code area, which stays mounted.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { t, userText } from "../../shared/strings/index.js";
import { type CodeViewHandle, loadCodeView } from "../code/load.js";
import { CommandButton } from "../commands/CommandButton.js";
import { formatShortcut } from "../commands/keys.js";
import {
  AlertIcon,
  CheckIcon,
  CodeIcon,
  FileMissingIcon,
  KeepOnTopIcon,
  SearchIcon,
  UnsavedIcon,
} from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { Button } from "../look/kit/Button.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { FileTabs, fileTabId } from "../look/kit/FileTabs.js";
import { Kbd } from "../look/kit/Kbd.js";
import { keepOnTop, subscribeWindows } from "../windows/index.js";
import { editorAsks } from "./asks.js";
import "./code-editor.css";
import { codeEditor } from "./editor.js";
import { FilesMenu } from "./FilesMenu.js";
import { NameDialog } from "./NameDialog.js";
import type { EditorTab } from "./session.js";
import { nameOf } from "./words.js";

/** Puts the keyboard in the code (the mounted view's), after Go to File picked a file. */
let focusCode: (() => void) | null = null;

const languageOf = (file: string) =>
  /\.(ts|tsx|mts|cts)$/i.test(file) ? "typescript" : "javascript";

export function CodeEditorView({ windowKey }: { windowKey: string }) {
  const { tabs, active } = useSyncExternalStore(codeEditor.subscribe, codeEditor.get);
  const asks = useSyncExternalStore(editorAsks.subscribe, editorAsks.get);
  const onTop = useSyncExternalStore(subscribeWindows, () => keepOnTop(windowKey));
  const goTo = useRef<HTMLSpanElement>(null);
  const shown = tabs.find((tab) => tab.file === active) ?? null;
  const panel = useId();
  return (
    <div className="k-code-editor" data-code-editor>
      <div className="k-ce-row">
        <Tabs tabs={tabs} active={active} panel={panel} />
        <span className="k-ce-goto-box" ref={goTo}>
          <Button
            variant="ghost"
            size="sm"
            className="k-ce-goto"
            icon={<SearchIcon />}
            aria-haspopup="menu"
            aria-expanded={asks.files}
            aria-keyshortcuts="Control+P"
            onClick={() => editorAsks.set({ files: !asks.files })}
          >
            <span className="k-ce-goto-text">{t("codeEditor.goToFile.button")}</span>
            <Kbd className="k-ce-goto-key">{formatShortcut("Ctrl+P")}</Kbd>
          </Button>
        </span>
        <CommandButton
          id="codeEditor.keepOnTop"
          size="sm"
          icon={<KeepOnTopIcon />}
          pressed={onTop}
        />
      </div>
      <div
        className="k-ce-body"
        id={panel}
        role="tabpanel"
        {...(shown ? { "aria-labelledby": fileTabId(panel, String(shown.id)) } : {})}
      >
        <CodeHost />
        {tabs.length === 0 ? (
          <div className="k-ce-over">
            <EmptyState
              icon={<CodeIcon />}
              title={t("codeEditor.empty")}
              actions={
                <Button onClick={() => editorAsks.set({ files: true })}>
                  {t("command.codeEditor.goToFile")}
                </Button>
              }
            />
          </div>
        ) : (
          shown?.gone && (
            <div className="k-ce-over">
              <EmptyState icon={<FileMissingIcon />} title={t("codeEditor.gone")} />
            </div>
          )
        )}
      </div>
      <div className="k-ce-status">
        <SaveState tab={shown} />
      </div>
      {asks.files && (
        <FilesMenu
          opener={goTo.current?.querySelector("button") ?? null}
          onClose={() => editorAsks.set({})}
          onNew={() => editorAsks.set({ name: { kind: "new" } })}
          onPick={(file: string) => {
            editorAsks.set({});
            void codeEditor.open(file).then(() => focusCode?.());
          }}
        />
      )}
      {asks.name && <NameDialog ask={asks.name} onClose={() => editorAsks.set({})} />}
    </div>
  );
}

/** The row of file tabs (the kit's FileTabs; Task 49 may stand it on its side). */
function Tabs({
  tabs,
  active,
  panel,
}: {
  tabs: readonly EditorTab[];
  active: string | null;
  panel: string;
}) {
  const byId = (v: string) => tabs.find((tab) => String(tab.id) === v);
  return (
    <FileTabs
      className="k-ce-tabs"
      label={t("codeEditor.tabs")}
      panel={panel}
      value={tabs.find((tab) => tab.file === active)?.id.toString() ?? null}
      onChange={(v) => {
        const tab = byId(v);
        if (tab) codeEditor.activate(tab.file);
      }}
      onClose={(v) => {
        const tab = byId(v);
        if (tab) void codeEditor.close(tab.file);
      }}
      tabs={tabs.map((tab) => ({
        value: String(tab.id),
        name: userText(nameOf(tab.file)),
        icon: <CodeIcon size="sm" />,
        tip: tab.dirty
          ? t("codeEditor.tab.unsaved", { file: userText(tab.file) })
          : userText(tab.file),
        dirty: tab.dirty,
        gone: tab.gone,
      }))}
    />
  );
}

/** The status bar's badge: Saved, Saving (typing not in the file yet) or Not saved. */
function SaveState({ tab }: { tab: EditorTab | null }) {
  const state = !tab
    ? null
    : tab.save === "failed"
      ? "failed"
      : tab.dirty || tab.save === "saving"
        ? "saving"
        : "saved";
  const words =
    state === "failed"
      ? t("codeEditor.state.failed")
      : state === "saving"
        ? t("codeEditor.state.saving")
        : state === "saved"
          ? t("codeEditor.state.saved")
          : "";
  return (
    <span className="k-ce-save" data-save={state ?? undefined}>
      <BadgeGroup
        place="inline"
        slots="caption"
        label={words}
        badges={[
          state === null ? null : (
            <Badge
              key={state}
              name={state}
              tone={state === "failed" ? "bad" : state === "saving" ? "dim" : "ok"}
              icon={
                state === "failed" ? (
                  <AlertIcon />
                ) : state === "saving" ? (
                  <UnsavedIcon />
                ) : (
                  <CheckIcon />
                )
              }
              caption={words}
            />
          ),
        ]}
      />
    </span>
  );
}

/**
 * The shared code view in edit mode, made once per window: the active tab shows in it (another
 * tab through `open`, at its top), its typing goes to the session (`typed`), its saves too
 * (`save`), and the session's new texts from the history show in place (`setDoc`).
 */
function CodeHost() {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<CodeViewHandle | undefined>(undefined);
  /** The tab the view shows (its id, and its file now: a rename changes the file). */
  const showing = useRef<{ id: number; file: string } | null>(null);
  const { tabs, active } = useSyncExternalStore(codeEditor.subscribe, codeEditor.get);
  const tab = tabs.find((x) => x.file === active && !x.gone) ?? null;
  const [failed, setFailed] = useState(false);

  // made once: a file comes through the effect below
  useEffect(() => {
    let gone = false;
    let made: CodeViewHandle | undefined;
    loadCodeView().then(
      (create) => {
        const el = host.current;
        if (gone || !el) return;
        const now = codeEditor.get();
        const first = now.tabs.find((x) => x.file === now.active && !x.gone);
        made = create(el, {
          doc: first?.text ?? "",
          language: languageOf(first?.file ?? ".ts"),
          label: first?.file ?? "",
          mode: "edit",
          onChange: (doc) => {
            if (showing.current) codeEditor.typed(showing.current.file, doc);
          },
          onSave: (doc) => {
            if (showing.current) void codeEditor.save(showing.current.file, doc);
          },
        });
        showing.current = first ? { id: first.id, file: first.file } : null;
        view.current = made;
        codeEditor.setFlusher(() => made?.flush());
        focusCode = () => made?.focus();
        // the first file is shown: put the keyboard in it
        if (first) made.focus();
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    const offShown = codeEditor.onShown((file, text) => {
      if (showing.current?.file === file) view.current?.setDoc(text);
    });
    return () => {
      gone = true;
      offShown();
      codeEditor.setFlusher(null);
      focusCode = null;
      made?.destroy();
      view.current = undefined;
      showing.current = null;
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v || !tab) return;
    const was = showing.current;
    if (was?.id === tab.id) {
      // the same tab: renamed, or the same file
      showing.current = { id: tab.id, file: tab.file };
      return;
    }
    // the view tells and saves what was pending for the tab it showed, then shows this one
    v.open({ doc: tab.text, language: languageOf(tab.file), label: tab.file });
    showing.current = { id: tab.id, file: tab.file };
    v.focus();
  }, [tab]);

  if (failed)
    return (
      <EmptyState
        icon={<FileMissingIcon />}
        title={t("code.viewer.unreadable")}
        hint={t("code.viewer.why.noView")}
      />
    );
  return <div ref={host} className="k-ce-code" />;
}
