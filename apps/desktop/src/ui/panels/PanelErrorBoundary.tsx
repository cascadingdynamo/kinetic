/**
 * Keeps one crashing panel inside its own panel. A render error in a panel shows "<Title> stopped
 * working", the reason on one line and a Try again button that mounts the panel afresh; the dock
 * and every other panel keep working. After Try again the keyboard goes into the panel (the button
 * is gone); if the panel fails again at once the title says "still isn't working" and the keyboard
 * stays on the new Try again. The crash goes to the diagnostics log only (it is Kinetic's
 * or an extension's problem, not the user's project, so never Output) and it is a log entry, not a
 * crash report: the app did not crash.
 */
import "./panel-error.css";
import { Component, createRef, type ErrorInfo, Fragment, type ReactNode } from "react";
import { oneLine } from "../../shared/one-line.js";
import { ipcMessage } from "../../shared/project-error.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { sendDiag } from "../diagnostics.js";
import { ErrorIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { Notice } from "../look/kit/Notice.js";
import { panelName } from "./registry.js";

const MAX = 200;

/** The words for a crashed panel; `again` after a Try again that failed too. */
export function panelErrorView(
  title: string,
  error: unknown,
  again = false,
): { title: UiText<"emptyTitle">; body: UiText<"errorWhat"> | UiText<"data"> } {
  const panel = panelName(title);
  const body = oneLine(ipcMessage(error), MAX);
  return {
    title: again ? t("panel.crashed.again", { panel }) : t("panel.crashed.title", { panel }),
    // the error's own words (from the code that threw), else a fixed sentence
    body: body ? userText(body) : t("panel.crashed.noDetails"),
  };
}

interface Props {
  panelId: string;
  title: string;
  children?: ReactNode;
}
interface State {
  error: Error | null;
  attempt: number;
  /** True from a Try again until the panel has rendered (or failed) once more. */
  retrying: boolean;
}

export class PanelErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, attempt: 0, retrying: false };
  private readonly box = createRef<HTMLDivElement>();
  private readonly mark = createRef<HTMLSpanElement>();

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    sendDiag({
      type: "log",
      payload: {
        t: new Date().toISOString(),
        level: "error",
        proc: "ui",
        msg: "panel crashed",
        data: { panel: this.props.panelId, message: oneLine(ipcMessage(error), MAX) },
      },
    });
  }

  private retry = (): void => {
    this.setState((s) => ({ error: null, attempt: s.attempt + 1, retrying: true }));
  };

  override componentDidUpdate(): void {
    if (!this.state.retrying) return;
    if (this.state.error) {
      // Failed again: the keyboard stays on (the new) Try again.
      this.box.current?.querySelector("button")?.focus();
    } else {
      // Back: the panel's host takes the keyboard (the button that had it is gone).
      const host = this.mark.current?.parentElement;
      if (host) {
        host.tabIndex = -1;
        host.focus({ preventScroll: true });
      }
    }
    this.setState({ retrying: false });
  }

  override render(): ReactNode {
    const { error, attempt } = this.state;
    if (!error) {
      return (
        <>
          {/* Finds the panel's host after a retry; takes no room. */}
          <span ref={this.mark} hidden />
          <Fragment key={attempt}>{this.props.children}</Fragment>
        </>
      );
    }
    const view = panelErrorView(this.props.title, error, attempt > 0);
    return (
      <div className="k-panel-error" data-panel-error={this.props.panelId} ref={this.box}>
        <EmptyState
          icon={<ErrorIcon />}
          title={view.title}
          tone="bad"
          fill
          actions={
            <Button variant="primary" onClick={this.retry}>
              {t("panel.crashed.retry")}
            </Button>
          }
        >
          <Notice tone="bad" urgent as="span" text={{ what: view.body }} />
        </EmptyState>
      </div>
    );
  }
}
