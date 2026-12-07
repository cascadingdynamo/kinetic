/**
 * The Code panel (plan Task 25): a read-only viewer of the primary selected clip's component, or
 * of the file it is pinned to (`viewer.ts`). It must never pass for the Code Editor window (look
 * pick C1 A): the code sits one step darker than the panel (`--k-code-read-bg`), the header is
 * filled, no line is lit and there is no caret; the "Read only" badge says it in words.
 *
 * The header keeps one layout in every state (no content shifts): the pin's mark has its room
 * before the path whether pinned or not, and the badge has one width whatever it says. A pinned
 * file that is deleted keeps the header (its name struck through, the badge's "missing" mark) and
 * shows "File not found" with Unpin in the body. Edit (open in the Code Editor window) arrives
 * with Task 48; until then there is no control for it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t, userText } from "../../../shared/strings/index.js";
import { type CodeViewHandle, loadCodeView } from "../../code/load.js";
import { CodeIcon, FileMissingIcon, LockIcon, PinIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";
import { Button } from "../../look/kit/Button.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { IconButton } from "../../look/kit/IconButton.js";
import { Tooltip } from "../../look/kit/Tooltip.js";
import "./code-viewer.css";
import { fileOf, type ViewerBody } from "./follow.js";
import { codeViewer, followWhileMounted } from "./viewer.js";

export function CodeViewerPanel() {
  useEffect(() => followWhileMounted(), []);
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
            label={gone ? t("code.viewer.goneTip") : t("code.viewer.readOnlyTip")}
            badges={[
              gone ? (
                <Badge key="gone" name="gone" tone="warn" icon={<FileMissingIcon />} caption="" />
              ) : (
                <Badge
                  key="read-only"
                  name="read-only"
                  tone="dim"
                  icon={<LockIcon />}
                  caption={t("code.viewer.readOnly")}
                />
              ),
            ]}
          />
        </span>
        <IconButton
          size="sm"
          icon={<PinIcon />}
          label={t("code.viewer.pin")}
          pressed={pinned !== null}
          onClick={() => codeViewer.setPinned(pinned === null)}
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
          <EmptyState icon={<FileMissingIcon />} title={t("code.viewer.unreadable")} />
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

const languageOf = (file: string) =>
  /\.(ts|tsx|mts|cts)$/i.test(file) ? "typescript" : "javascript";

/** The shared code view in read mode: made once per file, its text updated in place (the
    scroll and any selection kept) when the file changes. */
function CodeHost({ file, text }: { file: string; text: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<CodeViewHandle | undefined>(undefined);
  const latest = useRef(text);
  latest.current = text;
  /** The code view's own module couldn't load (the next file tries again). */
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    let made: CodeViewHandle | undefined;
    setFailed(false);
    loadCodeView().then(
      (create) => {
        const el = host.current;
        if (gone || !el) return;
        made = create(el, {
          doc: latest.current,
          language: languageOf(file),
          mode: "read",
          label: file,
        });
        view.current = made;
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      made?.destroy();
      view.current = undefined;
    };
  }, [file]);

  useEffect(() => {
    view.current?.setDoc(text);
  }, [text]);

  if (failed) return <EmptyState icon={<FileMissingIcon />} title={t("code.viewer.unreadable")} />;
  return <div ref={host} className="code-viewer-code" />;
}
