/**
 * The Code panel (plan Task 25): a read-only viewer of the primary selected clip's component, or
 * of the file it is pinned to (`viewer.ts`). It must never pass for the Code Editor window (look
 * pick C1 A): the code sits one step darker than the panel (`--k-code-read-bg`), the header is
 * filled, no line is lit and there is no caret; the "Read only" badge says it in words.
 *
 * Moving between two files never blanks the panel: the viewer keeps the shown file until the next
 * one's answer comes, and the code view is made once and shows each file in place (`open`).
 *
 * The header keeps one layout in every state (no content shifts): the pin's mark has its room
 * before the path whether pinned or not, and the "Read only" badge stays in every state. A pinned
 * file that is deleted keeps the header (its name struck through) and shows "File not found" with
 * Unpin in the body: said once, in the body. A file it can't show says why, when the cause is
 * known, and offers Try Again when the cause may pass. Edit (the pencil, Edit in Code Editor)
 * opens the file in the Code Editor window (Task 48).
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { codeLanguage, MAX_CODE_BYTES } from "../../../shared/code-files.js";
import { t, userText } from "../../../shared/strings/index.js";
import { watchErrors } from "../../code/errors.js";
import { type CodeViewHandle, loadCodeView } from "../../code/load.js";
import { CommandButton } from "../../commands/CommandButton.js";
import { CodeIcon, EditIcon, FileMissingIcon, LockIcon, PinIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";
import { Button } from "../../look/kit/Button.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import "../panel.css";
import "./code-viewer.css";
import { fileOf, type UnreadableWhy, type ViewerBody } from "./follow.js";
import { codeViewer, codeViewerWiring } from "./viewer.js";

export function CodeViewerPanel() {
  useEffect(() => codeViewerWiring.followWhileMounted(), []);
  const { pinned, shows } = useSyncExternalStore(
    codeViewer.subscribe,
    codeViewer.get,
    codeViewer.get,
  );
  const file = fileOf(shows);
  if (file === null) return <div className="k-panel code-viewer">{emptyOf(shows)}</div>;
  const gone = shows.kind === "gone";
  const slash = file.lastIndexOf("/");
  return (
    <div className="k-panel code-viewer" data-code-viewer={shows.kind}>
      <div className="code-viewer-head">
        <Tooltip title={userText(file)} shrink>
          <span className="code-viewer-path">
            <span className="code-viewer-pin-mark" aria-hidden="true">
              {pinned !== null && <PinIcon size="xs" />}
            </span>
            <span className="code-viewer-folder">{userText(file.slice(0, slash + 1))}</span>
            <span className="code-viewer-name" data-gone={gone || undefined}>
              {userText(file.slice(slash + 1))}
            </span>
          </span>
        </Tooltip>
        <span className="code-viewer-state">
          <BadgeGroup
            place="inline"
            announce={false}
            slots="caption"
            label={t("code.viewer.readOnly")}
            badges={[
              <Badge
                key="read-only"
                name="read-only"
                tone="dim"
                icon={<LockIcon />}
                caption={t("code.viewer.readOnly")}
              />,
            ]}
          />
        </span>
        <CommandButton id="code.edit" size="sm" icon={<EditIcon />} />
        <IconButton
          size="sm"
          icon={<PinIcon />}
          label={t("command.code.pin")}
          pressed={pinned !== null}
          onClick={() => codeViewer.setPinned(pinned === null)}
          data-code-pin=""
        />
      </div>
      <div className="code-viewer-body">
        {shows.kind === "code" ? (
          <CodeHost file={shows.file} text={shows.text} />
        ) : gone ? (
          <EmptyState
            icon={<FileMissingIcon />}
            title={t("code.viewer.notFound")}
            actions={
              <Button onClick={() => codeViewer.setPinned(false)}>{t("code.viewer.unpin")}</Button>
            }
          />
        ) : (
          shows.kind === "unreadable" && <Unreadable why={shows.why} file={file} />
        )}
      </div>
    </div>
  );
}

/** The panel when there is no file to show. */
function emptyOf(shows: ViewerBody) {
  if (shows.kind === "loading") return null;
  if (shows.kind === "noCode")
    return (
      <EmptyState
        icon={<CodeIcon />}
        title={shows.builtIn ? t("code.viewer.builtIn") : t("code.viewer.noCode")}
      />
    );
  return <EmptyState icon={<CodeIcon />} title={t("code.viewer.nothing")} />;
}

/** "Can't show this file", with why (when the cause is known) and Try Again (when it may pass). */
function Unreadable({ why, file }: { why: UnreadableWhy; file: string }) {
  const hint = whyText(why, file);
  return (
    <EmptyState
      icon={<FileMissingIcon />}
      title={t("code.viewer.unreadable")}
      {...(hint ? { hint } : {})}
      {...(MAY_PASS.includes(why)
        ? {
            actions: <Button onClick={() => codeViewer.refresh()}>{t("code.viewer.retry")}</Button>,
          }
        : {})}
    />
  );
}

/** Causes that may pass (or aren't known): the panel offers to read the file again. */
const MAY_PASS: readonly UnreadableWhy[] = ["busy", "disk", "unknown"];

/** Why `file` can't be shown, in words naming it; none when the cause isn't known. */
function whyText(why: UnreadableWhy, file: string) {
  switch (why) {
    case "tooLarge":
      return t("code.viewer.why.tooLarge", { mb: MAX_CODE_BYTES / 1024 / 1024 });
    case "notText":
      return t("code.viewer.why.notText");
    case "noAccess":
      return t("code.viewer.why.noAccess");
    case "busy":
      return t("code.viewer.why.busy");
    case "disk":
      return t("code.viewer.why.disk");
    case "outside":
      return t("code.viewer.why.outside");
    case "folder":
      return t("code.viewer.why.folder", { name: userText(file.slice(file.lastIndexOf("/") + 1)) });
    case "noFolder":
      return t("code.viewer.why.noFolder");
    case "asar":
      return t("code.viewer.why.asar");
    case "unknown":
      return undefined;
  }
}

/**
 * The shared code view in read mode, made once per panel: another file is shown in the same view
 * (`open`, at its top), a new text of the same file in place (`setDoc`: the scroll and any
 * selection kept). The scroll is kept for the next panel on the same text (a dock rebuild
 * remounts the panel), and given back when it is made.
 */
function CodeHost({ file, text }: { file: string; text: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<CodeViewHandle | undefined>(undefined);
  const errors = useRef<ReturnType<typeof watchErrors> | undefined>(undefined);
  /** The file and text given now (read when the view is made, after the module loads). */
  const given = useRef({ file, text });
  given.current = { file, text };
  /** The file and text the view shows. */
  const shown = useRef<{ file: string; text: string } | undefined>(undefined);
  /** The file the code view's module failed to load for (another file tries again). */
  const [failedOn, setFailedOn] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: made once per attempt; files come through `given`
  useEffect(() => {
    let gone = false;
    let made: CodeViewHandle | undefined;
    loadCodeView().then(
      (create) => {
        const el = host.current;
        if (gone || !el) return;
        const now = given.current;
        const scrollTo = codeViewerWiring.scrollFor(now.file, now.text);
        made = create(el, {
          doc: now.text,
          language: codeLanguage(now.file),
          mode: "read",
          label: now.file,
          ...(scrollTo ? { scrollTo } : {}),
          // kept while the view is on the page: a dock takes it out before it unmounts
          onScroll: (mark) => {
            if (shown.current)
              codeViewerWiring.rememberScroll(shown.current.file, shown.current.text, mark);
          },
        });
        view.current = made;
        shown.current = now;
        errors.current = watchErrors(made, () => shown.current?.file);
      },
      () => {
        if (!gone) setFailedOn(given.current.file);
      },
    );
    return () => {
      gone = true;
      errors.current?.dispose();
      errors.current = undefined;
      made?.destroy();
      view.current = undefined;
      shown.current = undefined;
    };
  }, [attempt]);

  useEffect(() => {
    if (failedOn !== null && failedOn !== file) {
      setFailedOn(null);
      setAttempt((n) => n + 1);
    }
  }, [file, failedOn]);

  useEffect(() => {
    const v = view.current;
    const was = shown.current;
    if (!v || !was || (was.file === file && was.text === text)) return;
    shown.current = { file, text };
    errors.current?.refresh();
    if (was.file !== file) {
      // another file opens at its top; its first scroll event keeps the mark
      v.open({ doc: text, language: codeLanguage(file), label: file });
      return;
    }
    v.setDoc(text);
    // the kept scroll goes with the text shown now (it is kept per text)
    codeViewerWiring.rememberScroll(file, text, v.scrollMark());
  }, [file, text]);

  if (failedOn !== null)
    return (
      <EmptyState
        icon={<FileMissingIcon />}
        title={t("code.viewer.unreadable")}
        hint={t("code.viewer.why.noView")}
        actions={
          <Button
            onClick={() => {
              setFailedOn(null);
              setAttempt((n) => n + 1);
            }}
          >
            {t("code.viewer.retry")}
          </Button>
        }
      />
    );
  return <div ref={host} className="code-viewer-code" />;
}
