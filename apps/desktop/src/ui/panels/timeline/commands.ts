/**
 * The Timeline's view commands: zoom in and out (one Ctrl+wheel notch, at the middle of the time
 * area), zoom to fit the whole length, and pan sideways a quarter of the time area, through the
 * Timeline's viewport while it is on screen (`needsPanel: "timeline"`; nothing opens it). The
 * keyboard's way to what Ctrl+wheel, a pinch and Shift+wheel do (WCAG 2.1.1). No keys yet: the
 * Timeline's keys are chosen together from ADR 0005's free set with its edit keys (plan Task 28),
 * so until then they run from the palette (Ctrl+K).
 */
import { t } from "../../../shared/strings/index.js";
import { type Command, registerCommand } from "../../commands/registry.js";
import type { Text } from "../../look/kit/text.js";
import { NOTCH_ZOOM } from "../../look/kit/viewport-math.js";
import { type TimelineViewport, timelineViewport } from "./viewport-handle.js";

function def(
  id: string,
  title: () => string,
  does: () => Text<"description">,
  run: (v: TimelineViewport) => void,
): Command {
  return {
    id,
    get title() {
      return title();
    },
    get does() {
      return does();
    },
    category: "View",
    needsProject: true,
    needsPanel: "timeline",
    run: () => {
      const v = timelineViewport();
      if (v) run(v);
    },
  };
}

export function registerTimelineCommands(): () => void {
  const q = 0.25;
  const defs = [
    def(
      "timeline.zoomIn",
      () => t("command.timeline.zoomIn"),
      () => t("command.timeline.zoomIn.does"),
      (v) => v.zoomBy(NOTCH_ZOOM),
    ),
    def(
      "timeline.zoomOut",
      () => t("command.timeline.zoomOut"),
      () => t("command.timeline.zoomOut.does"),
      (v) => v.zoomBy(1 / NOTCH_ZOOM),
    ),
    def(
      "timeline.zoomFit",
      () => t("command.timeline.zoomFit"),
      () => t("command.timeline.zoomFit.does"),
      (v) => v.fit(),
    ),
    def(
      "timeline.panLeft",
      () => t("command.timeline.panLeft"),
      () => t("command.timeline.panLeft.does"),
      (v) => v.stepBy(-q, 0),
    ),
    def(
      "timeline.panRight",
      () => t("command.timeline.panRight"),
      () => t("command.timeline.panRight.does"),
      (v) => v.stepBy(q, 0),
    ),
  ];
  const offs = defs.map((d) => registerCommand(d));
  return () => {
    for (const off of offs) off();
  };
}
