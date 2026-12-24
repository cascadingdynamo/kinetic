/**
 * The Preview's Export button: with its word where there is room, else its icon alone. Both are
 * drawn, so the transport can measure them (transport-fit.ts); it hides the one that is out.
 */
import { useSyncExternalStore } from "react";
import { t } from "../../../shared/strings/index.js";
import { CommandButton } from "../../commands/CommandButton.js";
import { formatShortcut } from "../../commands/keys.js";
import {
  commandName,
  getCommands,
  runCommand,
  shortcutIn,
  unavailableReason,
} from "../../commands/registry.js";
import { exportRunning, subscribeExport } from "../../export-job.js";
import { ExportIcon } from "../../look/icons.js";
import { Button } from "../../look/kit/Button.js";
import { Tooltip } from "../../look/kit/Tooltip.js";

export function ExportButton({ shows }: { shows: "word" | "icon" | "menu" }) {
  useSyncExternalStore(subscribeExport, exportRunning);
  const c = getCommands().find((x) => x.id === "file.export");
  if (!c) return null;
  const reason = unavailableReason(c);
  const key = shortcutIn(c).shortcut;
  return (
    <>
      <span
        className="k-transport-slot"
        data-export="word"
        data-out={shows !== "word" || undefined}
      >
        <Tooltip
          title={reason ?? commandName(c)}
          {...(reason === undefined && key ? { shortcut: formatShortcut(key) } : {})}
          describe={reason !== undefined}
        >
          <Button
            variant="ghost"
            icon={<ExportIcon />}
            aria-disabled={reason !== undefined || undefined}
            // the icon's twin: the focus follows from one to the other (focus-modality.ts)
            data-command={c.id}
            // a press takes no focus, as the other controls here: Space still plays
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => reason === undefined && void runCommand(c.id)}
          >
            {t("export.button")}
          </Button>
        </Tooltip>
      </span>
      <span
        className="k-transport-slot"
        data-export="icon"
        data-out={shows !== "icon" || undefined}
      >
        <CommandButton id="file.export" icon={<ExportIcon />} />
      </span>
    </>
  );
}
