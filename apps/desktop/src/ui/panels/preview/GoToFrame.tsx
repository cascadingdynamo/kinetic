/**
 * The G prompt: type a frame number, Enter goes there, Esc leaves the frame alone. The number is
 * selected on open so typing replaces it.
 */
import { useEffect, useRef } from "react";
import { Dialog } from "../../look/kit/Dialog.js";
import { NumberField } from "../../look/kit/NumberField.js";
import { useStore } from "../../store.js";
import { formatTime } from "./clock.js";

export function GoToFrame({ open, onClose }: { open: boolean; onClose: () => void }) {
  const frame = useStore((s) => s.playback.frame);
  const project = useStore((s) => s.project);
  const ref = useRef<HTMLFormElement>(null);
  const last = Math.max(0, (project?.durationFrames ?? 1) - 1);
  const fps = project?.fps ?? 30;

  useEffect(() => {
    if (!open) return;
    const input = ref.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, [open]);

  const go = (n: number) => {
    const s = useStore.getState();
    if (s.playback.playing) s.pause();
    s.setFrame(Math.round(n));
    onClose();
  };

  return (
    <Dialog open={open && project !== null} title="Go to frame" onClose={onClose}>
      <form
        ref={ref}
        data-goto
        onSubmit={(e) => {
          // Enter: the field has already committed a new number; an unchanged one just closes.
          e.preventDefault();
          onClose();
        }}
      >
        <NumberField
          label="Frame"
          value={frame}
          min={0}
          max={last}
          step={1}
          hint={`0 to ${last} · ${formatTime(last, fps)} long at ${fps} fps`}
          onChange={go}
        />
      </form>
    </Dialog>
  );
}
