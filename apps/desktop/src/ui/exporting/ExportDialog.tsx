/**
 * Export Video (#440, design 2026-12-21): name, folder, whole or marked, and Export. It opens
 * filled in by main (`exports.place`), so for a first video pressing Export is enough; main also
 * keeps the folder, so the page only shows it. Whole Video is chosen at each opening: forgotten
 * marks never cut a video short.
 * Nothing moves while it is open: the solo warning's lines, the name's error line and the footer's
 * words have held room. The footer says why an export can't start, in words chosen by the reason's
 * code (main's `message` goes to Output), and before that whether space is short.
 * While it is being prepared nothing can be changed or canceled, and the controls look it.
 * Once the export has started the dialog closes, and it goes on by itself (export-job.ts).
 */
import { useEffect, useId, useRef, useState } from "react";
import type { ExportAsk, ExportProblem, ExportRoom } from "../../shared/exports.js";
import { t, userText } from "../../shared/strings/index.js";
import { formatShortcut } from "../commands/keys.js";
import { registerOverlay } from "../commands/overlay-registry.js";
import { setOverlay } from "../commands/overlays.js";
import { getCommands, shortcutIn } from "../commands/registry.js";
import { startExport } from "../export-job.js";
import { AlertIcon, ErrorIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { holdClose } from "../look/kit/close-guard.js";
import { confirm } from "../look/kit/confirm.js";
import { Dialog } from "../look/kit/Dialog.js";
import { DialogFoot } from "../look/kit/DialogFoot.js";
import { Fieldset } from "../look/kit/Fieldset.js";
import { Notice } from "../look/kit/Notice.js";
import { SegmentedControl } from "../look/kit/SegmentedControl.js";
import { TextField } from "../look/kit/TextField.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { useIsCut } from "../look/kit/use-is-cut.js";
import { Announce } from "../look/kit/VisuallyHidden.js";
import { appendOutput } from "../output/log.js";
import { usePlayRange } from "../panels/play-range.js";
import { useSoloed } from "../solo.js";
import { useStore } from "../store.js";
import { videoSizeOf } from "../video-size.js";
import { nameWords, problemWords, videoTime } from "./export-words.js";
import "./export.css";

interface Form {
  sessionId: number;
  folder: string;
  name: string;
  marked: boolean;
}

const keyOf = (id: string) =>
  formatShortcut(shortcutIn(getCommands().find((c) => c.id === id) ?? {}).shortcut ?? "");

export function ExportDialog({ open }: { open: boolean }) {
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ExportProblem | null>(null);
  // each failure is said again, even in the same words
  const [failures, setFailures] = useState(0);
  const [room, setRoom] = useState<ExportRoom | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const folderCut = useIsCut(folderInput, [form?.folder]);
  const exportButton = useRef<HTMLDivElement>(null);
  const soloId = useId();
  // which opening this is: a late answer leaves the next one alone
  const opening = useRef(0);
  // the render's `busy` can lag a press behind: this cannot
  const running = useRef(false);

  const project = useStore((s) => s.project);
  const range = usePlayRange();
  const soloed = useSoloed();
  const { width, height } = videoSizeOf(project?.load.project);
  const fps = project?.fps ?? 30;
  const marked = form?.marked && range ? { first: range.in, last: range.out } : undefined;
  const total = marked ? marked.last - marked.first + 1 : (project?.length ?? 0);

  useEffect(() => {
    const mine = ++opening.current;
    setForm(null);
    setProblem(null);
    setRoom(null);
    if (!open) return;
    const sessionId = useStore.getState().project?.sessionId;
    const place =
      sessionId === undefined ? Promise.resolve(null) : window.kinetic.exports.place(sessionId);
    void place.then(
      (at) => {
        if (mine !== opening.current) return;
        if (at && sessionId !== undefined) setForm({ sessionId, ...at, marked: false });
        else setOverlay(null);
      },
      (error: unknown) => {
        if (mine !== opening.current) return;
        toOutput(String(error));
        setOverlay(null);
      },
    );
  }, [open]);

  const sessionId = form?.sessionId;
  const folder = form?.folder;
  useEffect(() => {
    if (sessionId === undefined || folder === undefined || total === 0) return;
    let current = true;
    void window.kinetic.exports.room(sessionId, { width, height, fps, total }).then(
      (r) => current && setRoom(r),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [sessionId, folder, width, height, fps, total]);

  const update = (change: Partial<Form>) => {
    if (running.current) return;
    setProblem(null);
    setForm((f) => (f ? { ...f, ...change } : f));
  };
  const close = () => {
    if (!running.current) setOverlay(null);
  };

  const press = async () => {
    if (running.current || !form) return;
    running.current = true;
    const mine = opening.current;
    setBusy(true);
    setProblem(null);
    // not the window's close: main may never answer
    const release = holdClose(() => exportButton.current?.querySelector("button")?.focus(), {
      window: false,
    });
    try {
      const { sessionId, name } = form;
      const ask: ExportAsk = { sessionId, name, ...(marked ? { range: marked } : {}) };
      let answer = await startExport(ask);
      // asked again when the file changed since the yes
      while (!answer.ok && answer.exists) {
        const yes = await confirm({
          title: t("export.replace.title", { name: answer.name }),
          body: t("export.replace.body"),
          action: t("export.replace.action"),
          cancel: t("export.cancel"),
          variant: "danger",
        });
        if (!yes) return;
        answer = await startExport({ ...ask, replace: true });
      }
      release();
      if (mine !== opening.current) return;
      if (answer.ok) setOverlay(null);
      else fail(answer.problem);
    } catch (error) {
      if (mine === opening.current) fail({ code: "export.failed", message: String(error) });
    } finally {
      release();
      running.current = false;
      setBusy(false);
    }
  };
  const fail = (p: ExportProblem) => {
    toOutput(p.message);
    setProblem(p);
    setFailures((n) => n + 1);
    if (nameWords(p.code)) nameInput.current?.focus();
  };

  const chooseFolder = async (from: Form) => {
    if (running.current) return;
    const mine = opening.current;
    const chosen = await window.kinetic.exports
      .chooseFolder(from.sessionId, t("export.folder.title"))
      .catch(() => null);
    if (chosen !== null && mine === opening.current) update({ folder: chosen });
  };

  const markIn = keyOf("playback.setIn");
  const markOut = keyOf("playback.setOut");
  const badName = nameWords(problem?.code);
  const off = busy || undefined;
  const refused = problem
    ? badName
      ? null
      : problemWords(problem.code, room?.missing)
    : room?.refused
      ? problemWords("export.noSpace", room.missing)
      : null;
  const said = badName ?? refused;
  const time = videoTime(total, fps);
  const size = { time, w: String(width), h: String(height), fps };

  return (
    <Dialog
      open={open && form !== null}
      title={t("export.title")}
      onClose={close}
      busy={busy}
      closeDisabled={busy}
      footer={
        <DialogFoot
          said={
            refused ? (
              <Notice tone="bad" icon={<ErrorIcon />} text={refused} live={false} truncate cutTip />
            ) : (
              room && (
                <Notice
                  tone="warn"
                  icon={<AlertIcon />}
                  text={t("export.space.short")}
                  live={false}
                  truncate
                  cutTip
                />
              )
            )
          }
          saidProps={{ "data-export-said": problem?.code }}
        >
          <Button onClick={close} aria-disabled={off}>
            {t("export.cancel")}
          </Button>
          <div ref={exportButton}>
            <Button
              variant="primary"
              onClick={() => void press()}
              aria-disabled={off}
              data-export-start
            >
              {t("export.button")}
            </Button>
          </div>
        </DialogFoot>
      }
    >
      {form && (
        <>
          <TextField
            inputRef={nameInput}
            label={t("export.name")}
            value={form.name}
            onChange={(name) => update({ name })}
            onEnter={() => void press()}
            error={badName}
            reserveError
            readOnly={busy}
            end={userText(".mp4")}
            autoFocus
            select={[0, form.name.length]}
          />
          <div className="k-export-row" data-export-folder>
            <Tooltip title={userText(form.folder)} disabled={!folderCut} describe={false} shrink>
              <TextField
                inputRef={folderInput}
                label={t("export.folder")}
                value={form.folder}
                onChange={() => {}}
                readOnly
              />
            </Tooltip>
            <Button onClick={() => void chooseFolder(form)} aria-disabled={off}>
              {t("export.folder.choose")}
            </Button>
          </div>
          <Fieldset legend={t("export.part")} stacked>
            <div className="k-export-part">
              <SegmentedControl
                label={t("export.part.aria")}
                describedBy={soloed.length > 0 ? soloId : undefined}
                value={marked ? "marked" : "whole"}
                options={[
                  { value: "whole", title: t("export.part.whole"), disabled: busy },
                  {
                    value: "marked",
                    title: t("export.part.marked"),
                    disabled: busy || range === null,
                    ...(range === null && {
                      disabledReason: t("export.part.none", { in: markIn, out: markOut }),
                    }),
                  },
                ]}
                onChange={(v) => update({ marked: v === "marked" })}
              />
            </div>
          </Fieldset>
          <div className="k-export-facts" data-export-facts>
            {marked
              ? t("export.facts.marked", {
                  ...size,
                  first: String(marked.first),
                  last: String(marked.last),
                })
              : t("export.facts.whole", { ...size, frames: total })}
          </div>
          <div id={soloId} className="k-export-warning">
            {soloed.length > 0 && (
              <Notice tone="warn" icon={<AlertIcon />} text={t("export.solo")} live={false} />
            )}
          </div>
        </>
      )}
      <Announce urgent nth={failures}>
        {problem && said ? t("app.error.toast", { what: said.what, fix: said.fix ?? "" }) : ""}
      </Announce>
      <Announce>
        {problem || !room
          ? ""
          : refused
            ? t("app.error.toast", { what: refused.what, fix: refused.fix ?? "" })
            : t("export.space.short")}
      </Announce>
    </Dialog>
  );
}

/** Main's own words, in English. */
const toOutput = (text: string) => appendOutput({ level: "error", source: "Export", text });

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    export: true;
  }
}
/** Registers the dialog as the overlay "export" (`registerBuiltInOverlays`). */
export function registerExportOverlay(): () => void {
  return registerOverlay({ id: "export", component: ExportDialog });
}
