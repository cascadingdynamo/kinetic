/**
 * Key names as a shortcut shows them ("Ctrl+Shift+Page Up", "Esc"), in the current language: the
 * words printed on the key caps (`key.*` strings). Arrows are glyphs; letters, digits and F-keys
 * stay as they are. `ariaKey` reads a shown name back as the DOM key name aria-keyshortcuts wants
 * ("Control", "PageUp"), whatever the language.
 */
import { t } from "../../../shared/strings/index.js";
import { machineFacts } from "../../machine-facts.js";

/** macOS shows modifiers as the glyphs on its key caps, whatever the language. "Ctrl" is Cmd
    there: a command's Ctrl shortcut matches either key (commands/keys.ts). */
const MAC_MODIFIERS: Record<string, string> = { Ctrl: "⌘", Alt: "⌥", Shift: "⇧" };

/** A key's canonical name ("Ctrl", "PageUp", "ArrowLeft", "K") as shown. */
export function keyName(key: string): string {
  const mac = machineFacts().os === "mac" ? MAC_MODIFIERS[key] : undefined;
  if (mac) return mac;
  switch (key) {
    case "Ctrl":
      return t("key.ctrl");
    case "Shift":
      return t("key.shift");
    case "Alt":
      return t("key.alt");
    case "Escape":
      return t("key.escape");
    case "Enter":
      return t("key.enter");
    case "Space":
      return t("key.space");
    case "Tab":
      return t("key.tab");
    case "Backspace":
      return t("key.backspace");
    case "Delete":
      return t("key.delete");
    case "Home":
      return t("key.home");
    case "End":
      return t("key.end");
    case "PageUp":
      return t("key.pageUp");
    case "PageDown":
      return t("key.pageDown");
    case "ArrowLeft":
      return "←";
    case "ArrowRight":
      return "→";
    case "ArrowUp":
      return "↑";
    case "ArrowDown":
      return "↓";
    default:
      return key;
  }
}

const NAMED = [
  "Ctrl",
  "Shift",
  "Alt",
  "Escape",
  "Enter",
  "Space",
  "Tab",
  "Backspace",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
] as const;

/** A key name as shown, back to the DOM's name for aria-keyshortcuts ("Control", "PageUp"). */
export function ariaKey(shown: string): string {
  const key = NAMED.find((k) => keyName(k) === shown);
  if (key === undefined) return shown;
  if (key !== "Ctrl") return key;
  return machineFacts().os === "mac" ? "Meta" : "Control";
}
