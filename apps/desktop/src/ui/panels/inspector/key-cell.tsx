/**
 * The keyframe control of one Inspector row (M3 Task 33, design §7): the kit's `KeyButton` over
 * the selected clips' value at `path`. Its picture comes from `keyControl` (off, on a key,
 * between keys; the easing's shape); a click is `keyToggleCalls` (always toward "every clip has a
 * key at the playhead", then off again), the arrows move the playhead to the previous or next
 * key (the keyframe commands' jump, #52), and its context menu (right-click, the menu key) holds
 * Stop Animating (the command `keyframe.stopAnimating`, on this row's value). Each edit is one batch: one Undo step.
 *
 * Every row has the cell (`KeySlot`), so a value column lines up down the panel and a value
 * becoming animatable moves nothing; a value that can't be animated leaves it empty.
 */
import type { MouseEvent } from "react";
import { t } from "../../../shared/strings/index.js";
import { formatShortcut } from "../../commands/keys.js";
import { getCommands, runCommand, shortcutIn } from "../../commands/registry.js";
import { goToKey } from "../../editing/commands.js";
import { type EditedClip, keyToggleCalls } from "../../editing/edit-value.js";
import { keyControl, type ValueInterp, valueIn } from "../../editing/keyframes.js";
import { KeyButton } from "../../look/kit/KeyButton.js";
import { Menu } from "../../look/kit/Menu.js";
import type { Text } from "../../look/kit/text.js";
import { commitCalls } from "./inspector-edit.js";
import { clipsOwner, useMenuFor } from "./menu-for.js";
import type { RowContext } from "./row-context.js";

/** The empty cell of a row whose value has no keyframe control: its room, kept. */
export function KeySlot() {
  return <span className="k-insp-key" />;
}

/** Where the menu opens: at the pointer, or under the control when the keyboard opened it. */
function menuAt(e: MouseEvent<HTMLElement>): { x: number; y: number } {
  if (e.clientX !== 0 || e.clientY !== 0) return { x: e.clientX, y: e.clientY };
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left, y: r.bottom };
}

function jumpShortcut(id: string): string | undefined {
  const command = getCommands().find((c) => c.id === id);
  const key = command && shortcutIn(command).shortcut;
  return key ? formatShortcut(key) : undefined;
}

export function KeyCell({
  ctx,
  path,
  interp,
  name,
}: {
  ctx: RowContext;
  /** The value path every selected clip's value is at. */
  path: readonly string[];
  /** How the value is drawn between keys; "discrete" (a choice, an asset) holds. */
  interp: ValueInterp;
  /** The row's name: the group's accessible name, so the diamond reads as this value's. */
  name: Text<"label">;
}) {
  const [menu, setMenu] = useMenuFor<{ x: number; y: number }>(clipsOwner(ctx.clips));
  const clips: EditedClip[] = ctx.clips.map((c) => c.clip);
  const control = keyControl(
    clips.map((c) => valueIn(c, path)),
    ctx.frame,
    interp,
    ctx.length,
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of three buttons named by the row
    <span
      className="k-insp-key"
      role="group"
      aria-label={name}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu(menuAt(e));
      }}
    >
      <KeyButton
        state={control.state}
        easing={control.shape}
        animated={control.animated}
        prevFrame={control.prev}
        nextFrame={control.next}
        prevShortcut={control.prev !== undefined ? jumpShortcut("keyframe.previous") : undefined}
        nextShortcut={control.next !== undefined ? jumpShortcut("keyframe.next") : undefined}
        hasPrev={control.prev !== undefined}
        hasNext={control.next !== undefined}
        onToggle={() => commitCalls(keyToggleCalls(clips, path, ctx.playhead(), interp))}
        onPrev={() => control.prev !== undefined && goToKey(control.prev)}
        onNext={() => control.next !== undefined && goToKey(control.next)}
      />
      {menu && (
        <Menu
          at={menu}
          label={t("inspector.key.menu", { name })}
          onClose={() => setMenu(null)}
          items={[
            {
              label: t("command.keyframe.stopAnimating"),
              disabled: !control.animated,
              // the command acts on the focused value: this row's, focused first
              onSelect: () => {
                ctx.focus(path);
                void runCommand("keyframe.stopAnimating");
              },
            },
          ]}
        />
      )}
    </span>
  );
}
