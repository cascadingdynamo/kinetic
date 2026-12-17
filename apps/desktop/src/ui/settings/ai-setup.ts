/**
 * Copy AI App Setup (#429): main puts what connects an AI app to the open project on the
 * clipboard; the page never gets it (it holds this computer's paths). A stopgap until AI apps
 * connect from inside Kinetic (M7, ADR 0018).
 */
import { ipcCode } from "../../shared/project-error.js";
import { t } from "../../shared/strings/index.js";
import { carryWindow } from "../window-scope.js";
import { sayDone, sayFailed } from "./feedback.js";

export async function copyAiSetup(): Promise<void> {
  const back = carryWindow(); // said where it ran
  await window.kinetic.project.copyAiSetup().then(
    () => back(() => sayDone(t("settings.aiSetup.copied"), "info")),
    (e: unknown) =>
      back(() =>
        sayFailed({
          what: t("settings.aiSetup.failed.what"),
          fix:
            ipcCode(e)?.code === "appNotInstalled"
              ? t("settings.aiSetup.failed.move")
              : t("settings.aiSetup.failed.fix"),
        }),
      ),
  );
}
