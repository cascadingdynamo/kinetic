/**
 * Go to File (Ctrl+P) in the Code Editor window: the project's code files (`code.list`, the
 * files under `components/`) in a kit menu with its search field, each by its path inside the
 * folder. Typing keeps the files whose path holds the text; Enter opens the first one shown.
 * Placed under the Go to File button, its right edge on the button's. With no code file yet it
 * offers New Code File… instead.
 */
import { useEffect, useState } from "react";
import { isAsarName } from "../../shared/asar-name.js";
import { CODE_FOLDER } from "../../shared/code-files.js";
import { t, userText } from "../../shared/strings/index.js";
import { type FilterWords, Menu, type MenuEntry } from "../look/kit/Menu.js";
import type { Text } from "../look/kit/text.js";

export const fileLabel = (file: string) => userText(file.slice(CODE_FOLDER.length + 1));
export const fileFilter = (): FilterWords => ({
  label: t("codeEditor.files.find"),
  placeholder: t("codeEditor.files.placeholder"),
  noMatch: t("codeEditor.files.noMatch"),
  found: (count) => t("codeEditor.files.found", { count }),
});

/** The rows: a name ending in .asar is there to say why it can't be used. */
export function fileItems(
  files: readonly string[],
  onPick: (file: string) => void,
  onNew: () => void,
): MenuEntry[] {
  const items: MenuEntry[] = files.map((file) => ({
    id: file,
    label: fileLabel(file) as Text<"menu">,
    onSelect: () => onPick(file),
    ...(isAsarName(file) && { disabled: true, hint: t("codeEditor.files.asar") }),
  }));
  if (files.every(isAsarName))
    items.unshift({ label: t("command.codeEditor.newFile"), onSelect: onNew });
  return items;
}

export function FilesMenu({
  opener,
  onClose,
  onPick,
  onNew,
}: {
  opener: HTMLElement | null;
  onClose: () => void;
  onPick: (file: string) => void;
  onNew: () => void;
}) {
  const [files, setFiles] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let gone = false;
    window.kinetic.code.list().then(
      (list) => {
        if (!gone) setFiles(list);
      },
      () => {
        if (!gone) setFiles([]);
      },
    );
    return () => {
      gone = true;
    };
  }, []);
  if (files === null) return null;
  const r = opener?.getBoundingClientRect();
  return (
    <Menu
      at={{ x: r?.right ?? 0, y: r?.bottom ?? 0 }}
      align="end"
      width="chooser"
      fixedSide
      opener={opener}
      label={t("codeEditor.files.label")}
      filter={fileFilter()}
      onClose={onClose}
      items={fileItems(files, onPick, onNew)}
    />
  );
}
