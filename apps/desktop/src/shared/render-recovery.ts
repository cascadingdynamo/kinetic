/** Crash facts originate in main. Neither a worker problem nor a clip error can disable a component. */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ClipError,
  quoted,
  say,
} from "@kinetic/engine";
import { type Problem, validateProject } from "@kinetic/project";

export type DrawNotice = Pick<ClipError, "clipId" | "component" | "frame">;

/** Tell main once about a slow draw, then retract the notice when that draw ends. */
export class SlowDraw {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retract: (() => void) | undefined;

  start({ clipId, component, frame }: DrawNotice, send: (draw: DrawNotice | null) => void): void {
    this.clear();
    this.timer = setTimeout(() => {
      this.retract = () => send(null);
      send({ clipId, component, frame });
    }, 250);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.retract?.();
    this.retract = undefined;
  }
}

export interface RenderState {
  revision: string;
  crashes: DrawNotice[];
  /** Latest human retry per component. A palette retry (null) replaces all earlier ones. */
  retries?: { component: string | null; revision: string }[] | undefined;
  /** One unexplained host loss allows a later job. Two, or a UI loss, pause rendering. */
  unknown: 0 | 1 | 2;
}

export interface DisabledClip {
  error: ClipError;
  from: number;
  end: number;
}

/** A watchdog skip can survive deleting its clip. Only current visual clips can name a retry. */
export function retryTarget(doc: unknown, disabled: ReadonlySet<string>): string | undefined {
  const { project } = validateProject(doc, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
  for (const track of project?.tracks ?? []) {
    if (track.kind !== "visual") continue;
    const clip = track.clips.find((c) => disabled.has(c.id));
    if (clip) return clip.id;
  }
}

/** Match the component, including new instances after a project edit. */
export function disabledClips(doc: unknown, state?: RenderState): DisabledClip[] {
  if (!state?.crashes.length) return [];
  return clipRecovery(doc, state).disabled;
}

/** Resolve holds and completed retries against the actual component of each clip. */
export function clipRecovery(doc: unknown, state?: RenderState) {
  const disabled: DisabledClip[] = [];
  const retries = new Map<string, string>();
  if (!state || (!state.crashes.length && !state.retries?.length)) return { disabled, retries };
  const { project } = validateProject(doc, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
  const byComponent = new Map(state.crashes.map((c) => [c.component, c]));
  const releases = new Map(state.retries?.map((r) => [r.component, r.revision]));
  for (const track of project?.tracks ?? []) {
    if (track.kind !== "visual") continue;
    for (const clip of track.clips) {
      const { component, id: clipId, from } = clip;
      const retry = releases.get(component) ?? releases.get(null);
      if (retry) retries.set(clipId, retry);
      const crash = byComponent.get(component);
      if (!crash) continue;
      const end = track.hidden || clip.enabled === false ? from : from + clip.duration;
      disabled.push({
        from,
        end,
        error: {
          clipId,
          component,
          kind: "crashed",
          frame:
            crash.clipId === clipId && crash.frame >= from && crash.frame < end
              ? crash.frame
              : from,
          message: say`Kinetic disabled ${quoted(component)} after a crash while drawing clip ${quoted(crash.clipId)} at frame ${crash.frame}. Change its code or choose Try again in Live Checks.`,
        },
      });
    }
  }
  return { disabled, retries };
}

/** Checks keeps the recovery action available even when the affected clip is out of view.
    A render or check of a single frame reports only the placeholders in that picture. */
export function withCrashes(
  errors: ClipError[],
  disabled: DisabledClip[],
  frame?: number,
): ClipError[] {
  if (disabled.length === 0) return errors;
  const ids = new Set(disabled.map(({ error }) => error.clipId));
  return [
    ...disabled.flatMap(({ error, from, end }) =>
      frame === undefined ? [error] : frame >= from && frame < end ? [{ ...error, frame }] : [],
    ),
    ...errors.filter((e) => !ids.has(e.clipId)),
  ];
}

export function crashProblems(state: RenderState | undefined, clips: DisabledClip[]): Problem[] {
  if (state?.unknown === 2)
    return [
      {
        code: "crashed",
        severity: "error",
        path: [],
        message: say`Rendering paused after a crash. Change the component code or choose Try Again in Kinetic's Preview.`,
      },
    ];
  return clips.map(({ error }) => ({
    code: "crashed",
    severity: "error",
    path: [],
    clipId: error.clipId,
    message: error.message,
  }));
}
