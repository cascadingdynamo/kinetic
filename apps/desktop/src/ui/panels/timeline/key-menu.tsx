/** Keyboard and context menu share one edit snapshot. A typed frame moves the
    group. A preset changes just the key whose outgoing curve we are showing. */
import type { EasingName } from "@kinetic/engine";
import type { OperationCall } from "@kinetic/project";
import { useState } from "react";
import { t } from "../../../shared/strings/index.js";
import { Menu, type MenuEntry, type MenuItemEntry } from "../../look/kit/Menu.js";
import { easingCalls, easingChoices, type KeyEdit, moveKeys } from "./model/key-edits.js";
import type { KeyMark } from "./model/model.js";

export function keyByArrow(keys: readonly KeyMark[], selected: readonly string[], step: 1 | -1) {
  const recent = selected.findLast((id) => keys.some((k) => k.id === id));
  const index = keys.findIndex((k) => k.id === recent);
  return index < 0
    ? keys.at(step === 1 ? 0 : -1)
    : keys[(index + step + keys.length) % keys.length];
}

function minimum(edit: KeyEdit) {
  return edit.pressed.key.frame - (edit.group[0]?.key.frame ?? 0);
}

export function frameDraft(edit: KeyEdit, text: string) {
  const n = Number(text);
  if (!/^\d+$/.test(text.trim()) || !Number.isSafeInteger(n) || n < minimum(edit)) return "invalid";
  const move = moveKeys(edit, n);
  if (move.collision !== undefined) return "occupied";
  if (n !== edit.pressed.key.frame && !move.calls.length) return "invalid";
  return move.calls;
}

const names = {
  linear: () => t("timeline.key.linear"),
  hold: () => t("timeline.key.hold"),
  easeInCubic: () => t("timeline.key.easeInCubic"),
  easeOutCubic: () => t("timeline.key.easeOutCubic"),
  easeInOutCubic: () => t("timeline.key.easeInOutCubic"),
  easeInQuad: () => t("timeline.key.easeInQuad"),
  easeOutQuad: () => t("timeline.key.easeOutQuad"),
  easeInOutQuad: () => t("timeline.key.easeInOutQuad"),
  easeInBack: () => t("timeline.key.easeInBack"),
  easeOutBack: () => t("timeline.key.easeOutBack"),
  easeInOutBack: () => t("timeline.key.easeInOutBack"),
};

interface KeyMenuProps {
  at: { x: number; y: number };
  edit: KeyEdit;
  discrete: boolean;
  onClose: () => void;
  commit: (calls: OperationCall[]) => void;
  more?: boolean;
}

export function KeyMenu({ at, edit, discrete, onClose, commit, more = false }: KeyMenuProps) {
  const [page, setPage] = useState<"main" | "more" | "return">(more ? "more" : "main");
  const [text, setText] = useState(String(edit.pressed.key.frame));
  const draft = frameDraft(edit, text);
  const choices = easingChoices(edit, discrete);
  const preset = (name: EasingName): MenuItemEntry => ({
    id: name,
    label: names[name](),
    checked: name === choices.checked,
    onSelect: () => commit(easingCalls(edit, name, discrete)),
  });
  if (page === "more" && choices.more.length) {
    const back = () => setPage("return");
    return (
      <Menu
        key="extra"
        at={at}
        width="chooser"
        label={t("timeline.key.more")}
        onClose={onClose}
        onBack={back}
        start={1}
        items={[
          { label: t("timeline.key.back"), back: true, onSelect: back },
          {
            group: t("timeline.key.in"),
            items: choices.more
              .filter((name) => name.startsWith("easeIn") && !name.startsWith("easeInOut"))
              .map(preset),
          },
          {
            group: t("timeline.key.out"),
            items: choices.more.filter((name) => name.startsWith("easeOut")).map(preset),
          },
          {
            group: t("timeline.key.both"),
            items: choices.more.filter((name) => name.startsWith("easeInOut")).map(preset),
          },
        ]}
      />
    );
  }
  const items: MenuEntry[] = choices.common.map(preset);
  if (choices.checked === "custom")
    items.push({
      label: t("timeline.key.custom"),
      checked: true,
      disabled: true,
      onSelect: () => {},
    });
  if (choices.more.length)
    items.push(
      { separator: true },
      { label: t("timeline.key.more"), submenu: true, onSelect: () => setPage("more") },
    );
  return (
    <Menu
      key="main"
      at={at}
      width="chooser"
      label={t("command.timeline.keyMenu")}
      onClose={onClose}
      items={items}
      {...(page === "return" ? { start: items.length - 2 } : {})}
      field={{
        prefix: t("timeline.key.frame"),
        label: t("timeline.key.frame"),
        value: text,
        onChange: setText,
        enterButton: true,
        reserveError: true,
        error:
          draft === "invalid"
            ? t("timeline.key.invalid", { min: minimum(edit) })
            : draft === "occupied"
              ? t("timeline.key.occupied")
              : undefined,
        onEnter: () => {
          if (typeof draft !== "string") {
            onClose();
            commit(draft);
          }
        },
      }}
    />
  );
}
