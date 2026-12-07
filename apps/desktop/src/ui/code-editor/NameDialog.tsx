/**
 * The name dialog of New Code File and Rename Code File (Code Editor window): one field, the
 * file's path in the project, prefilled ("components/" for a new file, the file's own path for a
 * rename, its name selected). Create or Rename makes the change through the session (one history
 * entry); a name main refuses says why under the field and keeps the dialog open; a disk's
 * refusal says so in the footer (main's words go to Output). Esc or Cancel changes nothing.
 */
import { useState } from "react";
import { CODE_FOLDER } from "../../shared/code-files.js";
import { t } from "../../shared/strings/index.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { DialogFoot } from "../look/kit/DialogFoot.js";
import { TextField } from "../look/kit/TextField.js";
import { appendOutput } from "../output/log.js";
import type { NameAsk } from "./asks.js";
import { codeEditor } from "./editor.js";
import { nameRefusedError } from "./words.js";

/** A rename selects the file's own name, its folder and ending kept (Title in components/Title.ts). */
const nameRange = (file: string): [number, number] => {
  const start = file.lastIndexOf("/") + 1;
  const dot = file.lastIndexOf(".");
  return [start, dot > start ? dot : file.length];
};

export function NameDialog({ ask, onClose }: { ask: NameAsk; onClose: () => void }) {
  const [name, setName] = useState(ask.kind === "rename" ? ask.file : `${CODE_FOLDER}/`);
  const [refused, setRefused] = useState<{ code: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const error = refused ? nameRefusedError(refused.code, refused.name) : undefined;
  const go = async () => {
    const typed = name.trim();
    if (busy) return;
    if (ask.kind === "rename" && typed === ask.file) return onClose();
    setBusy(true);
    const r =
      ask.kind === "new"
        ? await codeEditor.create(typed)
        : await codeEditor.rename(ask.file, typed);
    setBusy(false);
    if ("ok" in r) return onClose();
    if (!nameRefusedError(r.refusal.code, typed))
      appendOutput({
        level: "warn",
        source: "Code",
        text: `${ask.kind === "new" ? "Create" : "Rename"} of ${typed} not done (${r.refusal.code}): ${r.refusal.message}`,
      });
    setRefused({ code: r.refusal.code, name: typed });
  };
  return (
    <Dialog
      open
      title={ask.kind === "new" ? t("codeEditor.name.newTitle") : t("codeEditor.name.renameTitle")}
      onClose={onClose}
      busy={busy}
      footer={
        <DialogFoot said={refused && !error ? t("codeEditor.name.failed") : null}>
          <Button onClick={onClose}>{t("codeEditor.name.cancel")}</Button>
          <Button variant="primary" onClick={() => void go()} data-name-go>
            {ask.kind === "new" ? t("codeEditor.name.create") : t("codeEditor.name.rename")}
          </Button>
        </DialogFoot>
      }
    >
      <div data-name-dialog>
        <TextField
          label={t("codeEditor.name.label")}
          value={name}
          onChange={(v) => {
            setName(v);
            setRefused(null);
          }}
          error={error}
          reserveError
          maxLength={1024}
          autoFocus
          {...(ask.kind === "rename" ? { select: nameRange(ask.file) } : {})}
          onEnter={() => void go()}
        />
      </div>
    </Dialog>
  );
}
