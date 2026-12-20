import { type VideoSize, ZONE_LIMITS, type ZoneSet } from "@kinetic/project";
import {
  type KeyboardEvent,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { t, userText } from "../../../shared/strings/index.js";
import { formatShortcut, isCompositionKey } from "../../commands/keys.js";
import { isTextEntry } from "../../commands/registry.js";
import { ResetIcon } from "../../look/icons.js";
import { Button } from "../../look/kit/Button.js";
import { confirm } from "../../look/kit/confirm.js";
import { Dialog } from "../../look/kit/Dialog.js";
import { DialogFoot } from "../../look/kit/DialogFoot.js";
import { isHTMLElement } from "../../look/kit/host-window.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { Notice } from "../../look/kit/Notice.js";
import { SegmentedControl } from "../../look/kit/SegmentedControl.js";
import { moveArea, openDraft, removeArea } from "./draft.js";
import { Areas, NameField, Screens } from "./Fields.js";
import type { FileFeedback } from "./files.js";
import { historyKeys, keyAction } from "./history.js";
import { Stage } from "./Stage.js";
import { type EditorHost, session } from "./session.js";
import "./editor.css";

export interface ZoneEditorHandle {
  requestClose: () => Promise<boolean>;
  /** Settle any focused field and wait for an explicit write already underway. */
  flush: () => Promise<void>;
}

export interface ZoneEditorProps extends EditorHost {
  /** Mount per edit session. Null starts a new set and built-ins open as copies. */
  initial: ZoneSet | null;
  video: VideoSize;
  ref?: Ref<ZoneEditorHandle>;
  open?: boolean;
  feedback?: FileFeedback | undefined;
  onStatusChange?: (status: { dirty: boolean; busy: boolean }) => void;
}

const discard = () =>
  confirm({
    title: t("zoneEditor.discardQuestion"),
    action: t("zoneEditor.discard"),
    variant: "danger",
  });

function shortcut(direction: "undo" | "redo") {
  const key = historyKeys(direction)[0];
  return key ? { shortcut: formatShortcut(key) } : {};
}

export function ZoneEditor({
  ref,
  initial,
  video,
  open = true,
  feedback,
  onStatusChange,
  ...host
}: ZoneEditorProps) {
  const recovery = feedback?.blocked ? { tooltip: t("zoneEditor.blockedSave") } : {};
  const [editor] = useState(() => session(openDraft(initial, video)));
  const { edits, invalidNumber, busy, failed, checked } = useSyncExternalStore(
    editor.subscribe,
    editor.read,
    editor.read,
  );
  const [pane, setPane] = useState<"areas" | "screens">("areas");
  const [draw, setDraw] = useState(false);
  const [showing, show] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  const d = editor.draft();
  const full = d.set.regions.length >= ZONE_LIMITS.regions;
  const actions = { ...host, discard };

  function settleField() {
    if (editor.read().invalidNumber) return;
    const el = root.current?.ownerDocument.activeElement;
    if (el && root.current?.contains(el) && isHTMLElement(el) && isTextEntry(el)) el.blur();
  }
  function requestClose() {
    settleField();
    return editor.run("close", actions);
  }
  useImperativeHandle(ref, () => ({
    requestClose,
    flush: async () => {
      settleField();
      await editor.flush();
    },
  }));
  // A resolved save can close the dialog in the same turn. Publish the final clean status
  // synchronously, before the host unmounts the editor and releases its unsaved source.
  const status = useRef(onStatusChange);
  status.current = onStatusChange;
  useLayoutEffect(() => {
    const report = () => {
      // Even dirty → dirty can be new work since a discard. The host coalesces close reports.
      const { dirty, busy } = editor.read();
      status.current?.({ dirty, busy });
    };
    report();
    return editor.subscribe(report);
  }, [editor]);

  function activate() {
    setPane("areas");
    setDraw(false);
    show(true);
  }
  useLayoutEffect(() => {
    if (!restore.current) return;
    restore.current = false;
    const surface = root.current;
    (
      surface?.querySelector<HTMLElement>("[data-chosen=true] button") ??
      surface?.querySelector<HTMLElement>("[data-viewport]")
    )?.focus({ preventScroll: true });
  });

  function keys(e: KeyboardEvent<HTMLElement>) {
    if (e.defaultPrevented || isCompositionKey(e.nativeEvent) || !isHTMLElement(e.target)) return;
    const target = e.target;
    const field = isTextEntry(target);
    if (!busy && e.key === "Escape" && field && edits.live) {
      e.preventDefault();
      e.stopPropagation();
      editor.change("cancel");
      return;
    }
    if (!busy && e.key === "Escape" && draw) {
      e.preventDefault();
      setDraw(false);
      return;
    }
    const row = target.closest<HTMLElement>("[data-zone-row]")?.dataset.zoneRow;
    const canvas = showing && target.matches("[data-viewport]");
    const action = keyAction(
      e.nativeEvent,
      field ? "field" : row ? "row" : canvas ? "canvas" : "control",
    );
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    // The project behind the dialog must never receive the editor's Undo or Redo.
    if (busy || edits.live) return;
    if (action === "undo" || action === "redo") {
      editor.change(action);
      setDraw(false);
      return;
    }
    if (action === "remove" && e.repeat) return;
    restore.current = !!row && action === "remove";
    editor.change((current) => {
      const focused = row ? { ...current, selected: row } : current;
      return action === "remove"
        ? removeArea(focused)
        : moveArea(focused, "move", action.dx, action.dy);
    });
    activate();
  }

  const failure = failed
    ? { what: t("zoneEditor.failed"), fix: t("zoneEditor.retry") }
    : !checked.ok && d.set.regions.length
      ? { what: userText(checked.reason) }
      : null;
  const canWrite = !busy && !invalidNumber && checked.ok;

  return (
    <div role="none" className="k-zone-host" ref={root} onKeyDown={keys}>
      <Dialog
        open={open}
        size="settings"
        title={t("zoneEditor.title")}
        busy={busy}
        closeDisabled={busy}
        onClose={() => void requestClose()}
        actions={
          <>
            <div className="k-zone-set" inert={busy}>
              <NameField
                autoFocus
                editor={editor}
                label={t("zoneEditor.setName")}
                value={d.set.name}
                edit={(now, name) => ({ ...now, set: { ...now.set, name } })}
              />
            </div>
            <IconButton
              label={t("zoneEditor.undo")}
              {...shortcut("undo")}
              icon={<ResetIcon />}
              disabled={busy || !edits.past.length}
              onClick={() => editor.change("undo")}
            />
            <IconButton
              label={t("zoneEditor.redo")}
              {...shortcut("redo")}
              icon={
                <span className="k-zone-reverse">
                  <ResetIcon />
                </span>
              }
              disabled={busy || !edits.future.length}
              onClick={() => editor.change("redo")}
            />
          </>
        }
        footer={
          <DialogFoot
            said={
              failure ? (
                <Notice tone="bad" urgent truncate cutTip text={failure} />
              ) : (
                feedback && (
                  <Notice
                    {...feedback.message}
                    urgent={feedback.message.tone !== "info"}
                    truncate
                    cutTip
                  />
                )
              )
            }
          >
            <Button
              variant={feedback?.blocked ? "primary" : "ghost"}
              {...recovery}
              disabled={!canWrite}
              onClick={() => void editor.run("export", actions)}
            >
              {t("zoneEditor.export")}
            </Button>
            <Button disabled={busy} onClick={() => void requestClose()}>
              {t("kit.confirm.cancel")}
            </Button>
            <Button
              disabled={!canWrite || !!feedback?.blocked}
              {...recovery}
              variant={feedback?.blocked ? "default" : "primary"}
              onClick={() => void editor.run("save", actions)}
            >
              {t("zoneEditor.save")}
            </Button>
          </DialogFoot>
        }
      >
        <div className="k-zone-editor" inert={busy}>
          <Stage
            editor={editor}
            video={video}
            full={full}
            draw={draw}
            setDraw={setDraw}
            showing={showing}
            show={show}
            activate={activate}
          />
          <div className="k-zone-sidebar">
            <SegmentedControl
              label={t("zoneEditor.target")}
              value={pane}
              options={[
                { value: "areas", title: t("zoneEditor.areas") },
                { value: "screens", title: t("zoneEditor.screens") },
              ]}
              onChange={(v) => {
                setPane(v);
                setDraw(false);
              }}
            />
            {pane === "areas" ? (
              <Areas editor={editor} activate={activate} />
            ) : (
              <Screens editor={editor} />
            )}
          </div>
        </div>
      </Dialog>
    </div>
  );
}
