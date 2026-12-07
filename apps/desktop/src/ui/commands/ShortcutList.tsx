/** The keyboard shortcut list (?): every command that has a shortcut, grouped by category. */
import { useId, useMemo, useSyncExternalStore } from "react";
import { t } from "../../shared/strings/index.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { Kbd } from "../look/kit/Kbd.js";
import "./commands.css";
import { formatShortcut } from "./keys.js";
import { registerOverlay } from "./overlay-registry.js";
import { setOverlay } from "./overlays.js";
import {
  availableCommands,
  CATEGORY_ORDER,
  type Command,
  getCommandsVersion,
  groupName,
  shortcutIn,
  subscribeCommands,
} from "./registry.js";

export function ShortcutList({ open, windowKey }: { open: boolean; windowKey: string }) {
  const close = () => setOverlay(null);
  const headId = useId();
  const version = useSyncExternalStore(subscribeCommands, getCommandsVersion, getCommandsVersion);
  const groups = useMemo(() => {
    void version;
    // the keys this window has: one a built-in took here is not the extension's
    const withKeys = availableCommands().flatMap((c) => {
      const shortcut = shortcutIn(c, windowKey).shortcut;
      return shortcut ? [{ ...c, shortcut }] : [];
    });
    return CATEGORY_ORDER.map((category) => ({
      category,
      items: withKeys.filter((c) => c.category === category),
    })).filter((g) => g.items.length > 0);
  }, [version, windowKey]);
  return (
    <Dialog
      open={open}
      title={t("shortcuts.title")}
      onClose={close}
      footer={
        <Button variant="primary" onClick={close}>
          {t("shortcuts.done")}
        </Button>
      }
    >
      <div data-shortcut-list className="k-keylist">
        {groups.length === 0 ? (
          <EmptyState title={t("shortcuts.none")} />
        ) : (
          groups.map((g) => (
            <section key={g.category} aria-labelledby={`${headId}-${g.category}`}>
              <h3 id={`${headId}-${g.category}`} className="k-keylist-head">
                {groupName(g.category)}
              </h3>
              <ul className="k-keylist-rows">
                {g.items.map((c: Command) => (
                  <li key={c.id} className="k-keylist-row">
                    <span>{c.title}</span>
                    <Kbd>{c.shortcut ? formatShortcut(c.shortcut) : ""}</Kbd>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </Dialog>
  );
}

declare module "./overlay-registry.js" {
  interface OverlayIds {
    shortcuts: true;
  }
}
/** Registers the shortcut list (?) as the overlay "shortcuts" (at startup: `registerBuiltInOverlays`). */
export function registerShortcutListOverlay(): () => void {
  return registerOverlay({ id: "shortcuts", component: ShortcutList });
}
