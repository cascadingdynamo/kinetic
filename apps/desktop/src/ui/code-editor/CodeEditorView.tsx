import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
/**
 * The Code Editor window's content (plan Task 48; look picks C3 A and C4 A): the system draws the
 * title bar; the window's own row holds the file tabs, then Go to File (Ctrl+P) and Keep on Top
 * at its end; the code fills the middle; the status bar at the bottom shows whether the file
 * shown is saved, as a badge with its short name (the main window keeps its own state there too).
 *
 * - **Tabs**: the kit's FileTabs (one strip above the code or down its left edge):
 *   a fixed width name that ends in "…", the whole path in the tooltip, one slot for the
 *   dirty dot or the close X (pointer only: Ctrl+W closes from the keyboard). Arrows move between
 *   tabs and keep the keyboard there; a click, Go to File or the list of tabs with no room puts
 *   it in the code. Tab goes on to the code. Tabs with no room go into the strip's More list.
 * - **The code** is the shared code view in edit mode (`ui/code/view/`), made once: another tab
 *   shows in the same view (`open`); a tab renamed goes on in place; a new text from the history
 *   (Undo, Redo) shows in place, the cursor kept (`setDoc`). Its saves go to the session.
 * - **Nothing moves**: the row, the code area and the status bar keep their size in every state;
 *   the empty state and "File not found" lie over the code area, which stays mounted but takes no
 *   keys (`inert`): the keyboard goes to the overlay's button, or the strip.
 * - **Another program changed the file**: the status bar's Not saved badge has two actions after
 *   it, Keep My Version and Use the File on Disk (`actions.ts`).
 */
import { codeLanguage } from "../../shared/code-files.js";
import { CODE_TAB_POSITION_ID } from "../../shared/settings/core.js";
import { t, userText } from "../../shared/strings/index.js";
import { typingLines } from "../checks/grace.js";
import { watchErrors } from "../code/errors.js";
import { type CodeViewHandle, loadCodeView } from "../code/load.js";
import { CommandButton } from "../commands/CommandButton.js";
import { formatShortcut } from "../commands/keys.js";
import { getCommands, shortcutIn } from "../commands/registry.js";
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
import { type FileTabHow, FileTabs, fileTabId } from "../look/kit/FileTabs.js";
import { Kbd } from "../look/kit/Kbd.js";
import { ariaKeyShortcuts } from "../look/kit/Tooltip.js";
import { useSetting } from "../settings/use-setting.js";
import { keepOnTop, subscribeWindows } from "../windows/index.js";
import { closeTab, keepMine, openCodeFile, takeDisk } from "./actions.js";
import { editorAsks } from "./asks.js";
import { trackEditorSwitch } from "./leaving.js";
import "./code-editor.css";
import { codeEditor } from "./editor.js";
import { FilesMenu, fileFilter, fileLabel } from "./FilesMenu.js";
import { NameDialog } from "./NameDialog.js";
import type { EditorTab } from "./session.js";
import { nameOf } from "./words.js";

/** Puts the keyboard in the code (the mounted view's), after Go to File picked a file. */
let focusCode: (() => void) | null = null;
/** The next tab shown came from a key in the strip: the keyboard stays there (review 48B I5). */
let keyedSwitch = false;

export function CodeEditorView({ windowKey }: { windowKey: string }) {
  const { tabs, active } = useSyncExternalStore(codeEditor.subscribe, codeEditor.get);
  const asks = useSyncExternalStore(editorAsks.subscribe, editorAsks.get);
  const onTop = useSyncExternalStore(subscribeWindows, () => keepOnTop(windowKey));
  const goTo = useRef<HTMLSpanElement>(null);
  const goToKey = fileShortcut("codeEditor.goToFile");
  const shown = tabs.find((tab) => tab.file === active) ?? null;
  const panel = useId();
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (root.current ? trackEditorSwitch(root.current) : undefined), []);
  /** An overlay covers the code (no file, or its file gone): the code takes no keys. */
  const covered = tabs.length === 0 || !!shown?.gone;
  // the keyboard leaves the covered code: to the empty state's Go to File, else the strip
  useLayoutEffect(() => {
    const el = root.current;
    if (!covered || !el) return;
    const a = el.ownerDocument.activeElement;
    if (a && a !== el.ownerDocument.body && !a.closest(".k-ce-code")) return;
    const to =
      el.querySelector<HTMLElement>(".k-ce-over button") ??
      el.querySelector<HTMLElement>('[role=tab][aria-selected="true"]');
    to?.focus();
  }, [covered]);
  return (
    <div className="k-code-editor" data-code-editor ref={root}>
      <div className="k-ce-row">
        <Tabs tabs={tabs} active={active} panel={panel} />
        <span className="k-ce-goto-box" ref={goTo}>
          <Button
            variant="ghost"
            size="row"
            className="k-ce-goto"
            icon={<SearchIcon />}
            aria-haspopup="menu"
            aria-expanded={asks.files}
            aria-keyshortcuts={goToKey?.aria}
            onClick={() => editorAsks.set({ files: !asks.files })}
          >
            <span className="k-ce-goto-text">{t("codeEditor.goToFile.button")}</span>
            {goToKey && (
              <Kbd inControl className="k-ce-goto-key">
                {goToKey.shown}
              </Kbd>
            )}
          </Button>
        </span>
        <CommandButton
          id="codeEditor.keepOnTop"
          size="row"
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
        <CodeHost covered={covered} />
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
        {shown?.save === "failed" && shown.refusal === "code.changed" && (
          <span className="k-ce-changed" data-code-changed>
            <Button size="row" onClick={() => void keepMine(shown.file)}>
              {t("codeEditor.changed.keep")}
            </Button>
            <Button size="row" onClick={() => void takeDisk(shown.file)}>
              {t("codeEditor.changed.disk")}
            </Button>
          </span>
        )}
      </div>
      {asks.files && (
        <FilesMenu
          opener={goTo.current?.querySelector("button") ?? null}
          onClose={() => editorAsks.set({})}
          onNew={() => editorAsks.set({ name: { kind: "new" } })}
          onPick={(file: string) => {
            editorAsks.set({});
            void openCodeFile(file).then((ok) => {
              if (ok) focusCode?.();
            });
          }}
        />
      )}
      {asks.name && <NameDialog ask={asks.name} onClose={() => editorAsks.set({})} />}
    </div>
  );
}

function fileShortcut(id: string) {
  const c = getCommands().find((x) => x.id === id);
  const key = c ? shortcutIn(c).shortcut : undefined;
  if (!key) return undefined;
  const shown = formatShortcut(key);
  return { shown, aria: ariaKeyShortcuts(shown) };
}

/** Switching sides keeps the same strip, focused tab and mounted code view. */
function Tabs({
  tabs,
  active,
  panel,
}: {
  tabs: readonly EditorTab[];
  active: string | null;
  panel: string;
}) {
  const left = useSetting<string>(CODE_TAB_POSITION_ID) === "left";
  const byId = (v: string) => tabs.find((tab) => String(tab.id) === v);
  return (
    <FileTabs
      className={left ? "k-ce-tabs--left" : "k-ce-tabs"}
      orientation={left ? "vertical" : "horizontal"}
      label={t("codeEditor.tabs")}
      panel={panel}
      value={tabs.find((tab) => tab.file === active)?.id.toString() ?? null}
      closeKeys={fileShortcut("codeEditor.closeFile")?.aria}
      more={{
        label: (count) => t("codeEditor.more.count", { count }),
        list: t("codeEditor.more.list"),
        filter: fileFilter(),
        close: (tab) => t("codeEditor.tab.close", { file: tab.listName }),
      }}
      onChange={(v, how: FileTabHow) => {
        const tab = byId(v);
        if (!tab) return;
        keyedSwitch = how === "key";
        codeEditor.activate(tab.file);
      }}
      onClose={(v) => {
        const tab = byId(v);
        if (tab) void closeTab(tab.file);
      }}
      tabs={tabs.map((tab) => ({
        value: String(tab.id),
        name: userText(nameOf(tab.file)),
        listName: fileLabel(tab.file),
        icon: <CodeIcon size="sm" />,
        tip: tab.gone
          ? t("codeEditor.tab.gone", { file: userText(tab.file) })
          : tab.dirty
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

function fileIdentity(file?: string) {
  return { language: codeLanguage(file ?? ".ts"), label: file ?? "" };
}

/**
 * The shared code view in edit mode, made once per window: the active tab shows in it (another
 * tab through `open`, at its top), its typing goes to the session (`typed`), its saves too
 * (`save`), and the session's new texts from the history show in place (`setDoc`).
 */
function CodeHost({ covered }: { covered: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<CodeViewHandle | undefined>(undefined);
  const errors = useRef<ReturnType<typeof watchErrors> | undefined>(undefined);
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
          ...fileIdentity(first?.file),
          mode: "edit",
          onTypingLines: (ranges, composing) => {
            if (showing.current) typingLines(showing.current.file, ranges, composing);
          },
          onComposition: (open) => {
            if (!open && showing.current) typingLines(showing.current.file, [], false);
            if (showing.current) codeEditor.composing(showing.current.file, open);
          },
          onOutsideHeld: () => {
            void codeEditor.reload();
          },
          onChange: (doc) => {
            if (showing.current) codeEditor.typed(showing.current.file, doc);
          },
          onSave: (doc) => {
            if (showing.current) void codeEditor.save(showing.current.file, doc);
          },
        });
        showing.current = first ? { id: first.id, file: first.file } : null;
        view.current = made;
        errors.current = watchErrors(made, () => showing.current?.file);
        codeEditor.setFlusher(() => made?.flush());
        focusCode = () => made?.focus();
        // the first file is shown: put the keyboard in it
        if (first) made.focus();
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    const offShown = codeEditor.onShown((file, text, recovery) => {
      if (showing.current?.file === file) {
        view.current?.setDoc(text, recovery);
        errors.current?.refresh();
      }
    });
    return () => {
      gone = true;
      offShown();
      codeEditor.setFlusher(null);
      focusCode = null;
      errors.current?.dispose();
      errors.current = undefined;
      made?.destroy();
      view.current = undefined;
      showing.current = null;
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v || !tab) return;
    errors.current?.refresh();
    const was = showing.current;
    if (was?.id === tab.id) {
      if (was.file !== tab.file) {
        showing.current = { id: tab.id, file: tab.file };
        v.rename(fileIdentity(tab.file));
      }
      return;
    }
    // the view tells and saves what was pending for the tab it showed, then shows this one
    v.open({ doc: tab.text, ...fileIdentity(tab.file) });
    showing.current = { id: tab.id, file: tab.file };
    // a key in the strip keeps the keyboard there; a click, Go to File, a closed tab put it here
    if (keyedSwitch) keyedSwitch = false;
    else v.focus();
  }, [tab]);

  if (failed)
    return (
      <EmptyState
        icon={<FileMissingIcon />}
        title={t("code.viewer.unreadable")}
        hint={t("code.viewer.why.noView")}
      />
    );
  return <div ref={host} className="k-ce-code" inert={covered} />;
}
