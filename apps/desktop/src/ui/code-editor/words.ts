/**
 * The Code Editor's words for main's refusals (`code.*` codes, `main/code-files.ts`): a save's
 * toast names the file and the cause; a name the New and Rename dialogs can't use says why under
 * the field. A cause without words of its own points to Output, where main's message goes.
 */
import { asarItem } from "../../shared/asar-name.js";
import { t, userText } from "../../shared/strings/index.js";

/** A file's own name (its path's last part), as the editor's words show it. */
export const nameOf = (file: string): string => file.slice(file.lastIndexOf("/") + 1);

/** The toast of a file the editor couldn't open. */
export const openRefusedText = (file: string) =>
  t("codeEditor.openFailed", { file: userText(nameOf(file)) });

/** The toast of a refused save. */
export function saveRefusedText(file: string, code: string) {
  const v = { file: userText(nameOf(file)) };
  switch (code) {
    case "code.changed":
      return t("codeEditor.saveFailed.changed", v);
    case "code.missing":
      return t("codeEditor.saveFailed.missing", v);
    case "code.diskFull":
      return t("codeEditor.saveFailed.diskFull", v);
    case "code.readOnly":
      return t("codeEditor.saveFailed.readOnly", v);
    case "code.busy":
      return t("codeEditor.saveFailed.busy", v);
    default:
      return t("codeEditor.saveFailed.other", v);
  }
}

/** Why a typed name can't be used, under the name field; undefined for a cause of the disk (the
    dialog's footer says that one). */
export function nameRefusedError(code: string, name: string) {
  switch (code) {
    case "code.exists":
      return {
        what: t("codeEditor.name.exists.what", { name: userText(name) }),
        fix: t("codeEditor.name.exists.fix"),
      };
    case "code.notCodeName":
      return { what: t("codeEditor.name.kind.what"), fix: t("codeEditor.name.kind.fix") };
    case "code.asarName":
      return {
        what: t("project.asar.what"),
        fix: t("project.asar.fix", { item: userText(asarItem(name) ?? name) }),
      };
    case "code.badPath":
    case "code.outsideComponents":
    case "code.projectJson":
      return { what: t("codeEditor.name.bad.what"), fix: t("codeEditor.name.bad.fix") };
    default:
      return undefined;
  }
}
