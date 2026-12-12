/**
 * Shown at launch when the last window session did not end normally. Asked of main once per
 * launch (main decides: see main/crash-marker.ts), so a page reload does not bring it back.
 */
import { useEffect, useState } from "react";
import type { LastSession } from "../../shared/bridge.js";
import { t, userText } from "../../shared/strings/index.js";
import { Button } from "../look/kit/Button.js";
import { Dialog } from "../look/kit/Dialog.js";
import { folderName, openProjectFolder } from "../project.js";
import { showRecoverySnapshots } from "../snapshots/SnapshotsDialog.js";
import { useStore } from "../store.js";
import { ReportViewer } from "./ReportViewer.js";

/**
 * Main's answer for this launch, once the page has it: "crashed" (the dialog shows), "clean" (it
 * never will) or "failed" (the question failed; no dialog). Null until then. For the integration
 * tests (window.__kineticTest.lastSession), so a "no dialog" check waits for the answer, not time.
 */
let answer: "crashed" | "clean" | "failed" | null = null;
export const lastSessionAnswer = () => answer;

export function CrashDialog() {
  const toast = useStore((s) => s.toast);
  const [session, setSession] = useState<LastSession | null>(null);
  const [recover, setRecover] = useState(false);
  const [viewing, setViewing] = useState(false);

  useEffect(() => {
    let live = true;
    window.kinetic?.diagnostics
      ?.lastSession()
      .then((s) => {
        answer = s.crashed ? "crashed" : "clean";
        if (live && s.crashed) setSession(s);
      })
      .catch(() => {
        answer = "failed";
      });
    return () => {
      live = false;
    };
  }, []);

  const dismiss = () => {
    setViewing(false);
    setSession(null);
    // Seen: a crash recorded for the next launch (window restarted, then a normal quit) stops here.
    void window.kinetic?.diagnostics?.dismissLastSession?.().catch(() => {});
  };
  const openFolder = () =>
    window.kinetic.diagnostics
      .openFolder()
      .catch(() => toast(t("app.diagnostics.showFailed"), "bad"));
  const reopen = async () => {
    if (!session?.lastProject) return;
    if (await openProjectFolder(session.lastProject)) return dismiss();
    const copies = await window.kinetic.project.listSnapshots().catch(() => []);
    if (copies.length > 0 && !useStore.getState().project) setRecover(true);
  };

  const { reportId, lastProject } = session ?? {};
  return (
    <>
      <Dialog
        open={session !== null && !viewing}
        title={t("crash.title")}
        onClose={dismiss}
        describedBy="crash-text"
        footer={
          <>
            {reportId && <Button onClick={() => setViewing(true)}>{t("crash.viewReport")}</Button>}
            <Button onClick={() => void openFolder()}>{t("app.diagnostics.show")}</Button>
            {lastProject && recover && (
              <Button
                data-recovery-snapshots
                onClick={() => {
                  dismiss();
                  showRecoverySnapshots(lastProject);
                }}
              >
                {t("crash.snapshots")}
              </Button>
            )}
            {lastProject && !recover && (
              <Button onClick={() => void reopen()}>
                {t("crash.reopen", { project: userText(folderName(lastProject)) })}
              </Button>
            )}
            <Button variant="primary" data-autofocus onClick={dismiss}>
              {t("crash.dismiss")}
            </Button>
          </>
        }
        footerWrap
      >
        <div data-crash-dialog className="k-stack">
          <p id="crash-text" className="k-crash-text">
            {reportId ? t("crash.saved") : t("crash.notSaved")}
          </p>
          {lastProject && (
            <p className="k-crash-note">
              {t("crash.notReopened", { project: userText(folderName(lastProject)) })}
            </p>
          )}
        </div>
      </Dialog>
      <ReportViewer id={viewing && reportId ? reportId : null} onClose={() => setViewing(false)} />
    </>
  );
}
