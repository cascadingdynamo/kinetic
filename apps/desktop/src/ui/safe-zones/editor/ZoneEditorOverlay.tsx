import { zoneText } from "@kinetic/project";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t, userText } from "../../../shared/strings/index.js";
import { registerOverlay } from "../../commands/overlay-registry.js";
import { getOverlay, holdOverlay, setOverlay } from "../../commands/overlays.js";
import { Button } from "../../look/kit/Button.js";
import { modalOpen, subscribeHolds } from "../../look/kit/close-guard.js";
import { Dialog } from "../../look/kit/Dialog.js";
import { DialogFoot } from "../../look/kit/DialogFoot.js";
import { Notice, type NoticeError } from "../../look/kit/Notice.js";
import { Select } from "../../look/kit/Select.js";
import { registerUnsavedSource } from "../../shell/unsaved-ending.js";
import { useStore } from "../../store.js";
import { videoSizeOf } from "../../video-size.js";
import { loadZoneLibrary } from "../library.js";
import {
  editorChoices,
  editorFiles,
  editorHold,
  type FileFeedback,
  type Opening,
  openChoice,
} from "./files.js";
import { ZoneEditor, type ZoneEditorHandle } from "./ZoneEditor.js";

declare module "../../commands/overlay-registry.js" {
  interface OverlayIds {
    zoneEditor: true;
  }
}

export function registerZoneEditorOverlay() {
  return registerOverlay({
    id: "zoneEditor",
    component: ({ open, windowKey }) => (open ? <Flow windowKey={windowKey} /> : null),
  });
}

function Flow({ windowKey }: { windowKey: string }) {
  const [opening, start] = useState<Opening>();
  const [closing, close] = useState(false);
  const [video] = useState(() => {
    const { width, height } = videoSizeOf(useStore.getState().project?.load.project);
    return { w: width, h: height };
  });

  // Give the kit's dialog a closed render to return focus before unmounting the overlay.
  useLayoutEffect(() => {
    if (!closing) return holdOverlay(windowKey);
  }, [closing, windowKey]);
  useEffect(() => {
    if (!closing) return;
    const finish = () => {
      if (!modalOpen() && getOverlay(windowKey) === "zoneEditor")
        setOverlay(null, { in: windowKey });
    };
    const off = subscribeHolds(finish);
    finish();
    return off;
  }, [closing, windowKey]);

  const done = () => close(true);
  return (
    <>
      <Picker open={!closing && !opening} start={start} close={done} />
      {opening && <DraftEditor opening={opening} video={video} open={!closing} close={done} />}
    </>
  );
}

type Step = { open: boolean; close: () => void };

function DraftEditor({
  opening,
  video,
  open,
  close,
}: Step & {
  opening: Opening;
  video: { w: number; h: number };
}) {
  const ref = useRef<ZoneEditorHandle>(null);
  const [feedback, report] = useState<FileFeedback>();
  const [files] = useState(() => editorFiles(opening.source, report));
  const [hold] = useState(() =>
    editorHold(opening.source ? zoneText(opening.source.file) : t("zoneEditor.title"), async () => {
      await ref.current?.flush();
    }),
  );
  useLayoutEffect(() => registerUnsavedSource(hold), [hold]);
  return (
    <ZoneEditor
      ref={ref}
      open={open}
      initial={opening.initial}
      video={video}
      onClose={close}
      onStatusChange={hold.update}
      feedback={feedback}
      {...files}
    />
  );
}

function Picker({ open, start, close }: Step & { start: (opening: Opening) => void }) {
  const [options, setOptions] = useState<ReturnType<typeof editorChoices>>();
  const [value, select] = useState("new");
  const [failure, fail] = useState<NoticeError>();
  const [busy, setBusy] = useState(false);
  const request = useRef<HTMLButtonElement | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const initialFocus = useRef<Element | null>(null);
  const selected = options?.find((o) => o.value === value);
  useEffect(() => {
    if (!open) return;
    let active = true;
    initialFocus.current = field.current?.ownerDocument.activeElement ?? null;
    // The palette also opens this dialog, without the Preview menu's read.
    void loadZoneLibrary().then(() => {
      if (active) setOptions(editorChoices());
    });
    return () => {
      active = false;
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) request.current = null;
    else if (!busy && request.current) {
      // Import is independent of the library read. A cancelled picker can be retried at once.
      request.current.focus();
      request.current = null;
      initialFocus.current = null;
    } else if (
      !busy &&
      options &&
      field.current?.ownerDocument.activeElement === initialFocus.current
    ) {
      // A delayed read must not take focus back from a control the user already reached.
      field.current?.querySelector("select")?.focus();
      initialFocus.current = null;
    }
  }, [open, busy, options]);

  async function begin(choice: Parameters<typeof openChoice>[0], button: HTMLButtonElement) {
    if (request.current || !open) return;
    request.current = button;
    setBusy(true);
    fail(undefined);
    try {
      const result = await openChoice(choice);
      if (request.current !== button || !result) return;
      if (result.ok) start(result);
      else fail({ what: userText(zoneText(result.reason)) });
    } catch {
      if (request.current === button)
        fail({ what: t("zoneEditor.failed"), fix: t("zoneEditor.retry") });
    } finally {
      if (request.current === button) setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      title={t("zoneEditor.title")}
      busy={busy}
      onClose={close}
      footer={
        <DialogFoot said={failure && <Notice tone="bad" text={failure} urgent truncate cutTip />}>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={(e) => void begin("import", e.currentTarget)}
          >
            {t("zoneEditor.import")}
          </Button>
          <Button onClick={close}>{t("kit.confirm.cancel")}</Button>
          <Button
            variant="primary"
            disabled={busy || !selected}
            onClick={(e) => selected && void begin(selected, e.currentTarget)}
          >
            {t("zoneEditor.open")}
          </Button>
        </DialogFoot>
      }
    >
      <div ref={field} data-zone-choices="">
        <Select
          label={t("zoneEditor.start")}
          options={options ?? []}
          value={value}
          disabled={busy || !options}
          onChange={(next) => {
            select(next);
            fail(undefined);
          }}
        />
      </div>
    </Dialog>
  );
}
