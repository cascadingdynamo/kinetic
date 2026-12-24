import { useEffect, useId, useRef, useState } from "react";
import type { SnapshotAsar, SnapshotInfo } from "../../shared/bridge.js";
import { t, userText } from "../../shared/strings/index.js";
import { codeEditor } from "../code-editor/editor.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import { setOverlay } from "../commands/overlays.js";
import { restoreSnapshot } from "../history.js";
import { EditIcon, ErrorIcon, HistoryIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { holdClose } from "../look/kit/close-guard.js";
import { confirm } from "../look/kit/confirm.js";
import { Dialog } from "../look/kit/Dialog.js";
import { DialogFoot } from "../look/kit/DialogFoot.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { Notice } from "../look/kit/Notice.js";
import { SearchField } from "../look/kit/SearchField.js";
import { SectionList, sectionTabId } from "../look/kit/SectionList.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { appendOutput } from "../output/log.js";
import { duringSwitch, openProjectFolder } from "../project.js";
import { matchesWords } from "../settings/search.js";
import { useStore } from "../store.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { snapshotLabels } from "./labels.js";
import { type PreviewResult, previewFrame } from "./preview.js";
import "./snapshots.css";

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    snapshots: true;
  }
}

let recovering: string | null = null;
/** Called only for a failed reopen in the crash dialog. The path is for reopening
 * afterwards. Main chooses the snapshot folder and authorizes the restore. */
export function showRecoverySnapshots(dir: string) {
  recovering = dir;
  setOverlay("snapshots", { in: MAIN_WINDOW });
}

export function registerSnapshotsOverlay(): () => void {
  return registerOverlay({
    id: "snapshots",
    component: ({ open }) => (open ? <SnapshotsDialog /> : null),
  });
}

function explain(code: string, asar?: SnapshotAsar) {
  switch (code) {
    case "snapshot.asar":
      return t("snapshots.error.asar", { item: userText(asar?.item ?? "") });
    case "snapshot.changed":
    case "snapshot.expired":
      return t("snapshots.error.changed");
    case "snapshot.invalid":
      return t("snapshots.error.invalid");
    case "snapshot.backup":
      return t("snapshots.error.backup");
    case "snapshot.rollback":
      return t("snapshots.error.rollback");
    case "snapshot.reopen":
      return t("snapshots.error.reopen");
    case "snapshot.list":
      return t("snapshots.error.list");
    case "snapshot.dirty":
    case "snapshot.unsaved":
      return t("snapshots.error.unsaved");
    default:
      return t("snapshots.error.write");
  }
}

function close() {
  setOverlay(null, { in: MAIN_WINDOW });
}

function SnapshotsDialog() {
  const [opened] = useState(() => useStore.getState());
  const [recovery] = useState(() => (opened.project ? null : recovering));
  const [revision, refresh] = useState(0);
  const [items, setItems] = useState<SnapshotInfo[] | null>(null);
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState("");
  const [error, setFailureCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<{ name: string; result: PreviewResult } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const running = useRef(false);
  const panel = useId();
  const active = useStore(
    (s) => s.opens === opened.opens && s.project?.dir === opened.project?.dir,
  );
  useEffect(() => {
    if (!active && !running.current) close();
  }, [active]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new recovery session needs a fresh list.
  useEffect(() => {
    let current = true;
    opened.pause();
    void window.kinetic.project.listSnapshots().then(
      (list) => {
        if (current) setItems(list);
      },
      () => {
        if (current) {
          setItems([]);
          setFailureCode("snapshot.list");
        }
      },
    );
    return () => {
      current = false;
      recovering = null;
    };
  }, [opened, revision]);
  const labels = snapshotLabels((items ?? []).map((item) => item.time));
  const rows = (items ?? [])
    .map(({ name, edits }, index) => ({
      value: name,
      title: labels[index] ?? userText(name),
      badge:
        edits === null
          ? null
          : {
              icon: <EditIcon size="sm" />,
              count: edits,
              words: t("snapshots.edits", { count: edits }),
            },
    }))
    .filter(({ title }) => matchesWords(query.trim().split(/\s+/), [title]));
  const selected = rows.find((r) => r.value === choice) ?? rows[0];
  const name = selected?.value;
  const result = ready?.name === name ? ready?.result : null;
  const token = result && "token" in result ? result.token : null;
  const problem = error || (result && "error" in result ? result.error : "");
  const asar = result && "asar" in result ? result.asar : undefined;
  const drawn = result && "drawn" in result && result.drawn;
  useEffect(() => {
    const el = canvas.current;
    if (!name || !el) return;
    const controller = new AbortController();
    setReady(null);
    const at = { frame: opened.playback.frame, fps: opened.project?.fps ?? 30 };
    void previewFrame(name, at, el, controller.signal).then(
      (value) => {
        if (value && !controller.signal.aborted) setReady({ name, result: value });
      },
      () => {
        if (!controller.signal.aborted) setReady({ name, result: { error: "snapshot.invalid" } });
      },
    );
    return () => controller.abort();
  }, [name, opened]);

  async function restore(button: HTMLButtonElement) {
    if (!selected || !token || running.current || !active) return;
    if (
      recovery &&
      !(await confirm({
        title: t("snapshots.recover", { time: selected.title }),
        body: t("snapshots.recover.body"),
        action: t("snapshots.restore"),
      }))
    )
      return;
    running.current = true;
    setBusy(true);
    setFailureCode("");
    const release = holdClose(() => button.focus(), { window: false, in: MAIN_WINDOW });
    let succeeded = false;
    try {
      const answer = await duringSwitch(async () => {
        if (recovery) return window.kinetic.project.restoreSnapshot({ token });
        if (!(await codeEditor.settled())) return null;
        return restoreSnapshot(token);
      });
      if (!answer) setFailureCode("snapshot.unsaved");
      else if ("refusal" in answer) {
        setFailureCode(answer.refusal.code);
        appendOutput({ level: "error", source: "Project", text: answer.refusal.message });
      } else if (recovery && !(await openProjectFolder(recovery))) {
        // A failed reopen creates a new recovery session. Its token list must
        // include the just-created backup and the previous session's token is stale.
        setReady(null);
        setItems(null);
        setChoice("");
        setQuery("");
        setFailureCode("snapshot.reopen");
        refresh((n) => n + 1);
      } else succeeded = true;
    } catch (reason) {
      appendOutput({ level: "error", source: "Project", text: String(reason) });
      setFailureCode("snapshot.write");
    } finally {
      release();
      running.current = false;
      setBusy(false);
    }
    if (succeeded) close();
  }
  const dismiss = () => {
    if (!running.current) close();
  };
  const status = !items
    ? t("snapshots.loading")
    : !items.length
      ? t("snapshots.empty")
      : !name
        ? t("snapshots.noMatch")
        : !result
          ? t("snapshots.loading")
          : t("snapshots.noPreview");
  return (
    <Dialog
      open
      wide
      title={t("snapshots.title")}
      onClose={dismiss}
      busy={busy}
      closeDisabled={busy}
      footer={
        <DialogFoot
          said={
            problem && (
              <Notice
                tone="bad"
                live={false}
                icon={<ErrorIcon />}
                text={{ what: explain(problem, asar) }}
                truncate
                cutTip
                as="span"
                data-snapshot-error={problem}
              />
            )
          }
        >
          <Button onClick={dismiss} disabled={busy}>
            {t("snapshots.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!token || busy || !active}
            data-snapshot-restore
            onClick={(event) => void restore(event.currentTarget)}
          >
            {t("snapshots.restore")}
          </Button>
        </DialogFoot>
      }
    >
      <div data-snapshots="" className="k-snapshots" inert={busy}>
        <div className="k-snapshots-pick">
          {(items?.length ?? 0) > 8 && (
            <SearchField
              query={query}
              onQuery={(value) => {
                setQuery(value);
                setFailureCode("");
              }}
              label={t("snapshots.find")}
              placeholder={t("snapshots.search")}
            />
          )}
          {name && (
            <div className="k-snapshots-scroll">
              <SectionList
                label={t("snapshots.list")}
                items={rows}
                value={name}
                panel={panel}
                onChange={(v) => {
                  setChoice(v);
                  setFailureCode("");
                }}
              />
            </div>
          )}
        </div>
        <div
          className="k-snapshots-frame"
          id={panel}
          role="tabpanel"
          aria-labelledby={name ? sectionTabId(panel, name) : undefined}
          aria-busy={!items || (!!name && !result)}
        >
          <canvas
            key={name}
            ref={canvas}
            aria-label={t("snapshots.preview")}
            hidden={!drawn}
            data-drawn={drawn ? "" : undefined}
          />
          {!drawn && (
            <div data-snapshot-empty="">
              <EmptyState
                title={status}
                icon={<HistoryIcon />}
                {...(asar && {
                  hint: t("snapshots.error.asar.kept", { folder: userText(asar.folder) }),
                })}
              />
            </div>
          )}
        </div>
      </div>
      <Announce urgent>{problem ? explain(problem, asar) : ""}</Announce>
    </Dialog>
  );
}
