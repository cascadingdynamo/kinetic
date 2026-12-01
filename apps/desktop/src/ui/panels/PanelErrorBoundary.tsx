/**
 * Keeps one crashing panel inside its own panel. A render error in a panel shows "<Title> stopped
 * working", the reason on one line and a Try again button that mounts the panel afresh; the dock
 * and every other panel keep working. The crash goes to the diagnostics log only (it is Kinetic's
 * or an extension's problem, not the user's project, so never Output) and it is a log entry, not a
 * crash report: the app did not crash.
 */
import "./panel-error.css";
import { Component, type ErrorInfo, Fragment, type ReactNode } from "react";
import { oneLine } from "../../shared/one-line.js";
import { ipcMessage } from "../../shared/project-error.js";
import { sendDiag } from "../diagnostics.js";
import { AlertIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { EmptyState } from "../look/kit/EmptyState.js";

const MAX = 200;

/** The words for a crashed panel. */
export function panelErrorView(title: string, error: unknown): { title: string; body: string } {
  return { title: `${title} stopped working`, body: oneLine(ipcMessage(error), MAX) };
}

interface Props {
  panelId: string;
  title: string;
  children?: ReactNode;
}
interface State {
  error: Error | null;
  attempt: number;
}

export class PanelErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, attempt: 0 };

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
    this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  };

  override render(): ReactNode {
    const { error, attempt } = this.state;
    if (!error) return <Fragment key={attempt}>{this.props.children}</Fragment>;
    const view = panelErrorView(this.props.title, error);
    return (
      <div className="k-panel-error" data-panel-error={this.props.panelId} role="alert">
        <EmptyState
          icon={<AlertIcon />}
          title={view.title}
          body={view.body}
          actions={
            <Button variant="primary" onClick={this.retry}>
              Try again
            </Button>
          }
        />
      </div>
    );
  }
}
