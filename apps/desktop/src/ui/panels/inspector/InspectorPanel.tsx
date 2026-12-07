/**
 * The Inspector panel (plan Task 31; look picks I1 A, I2 A, I4 A): the selected clips' values in
 * folding sections, Kinetic's own (Clip, Transform, the clip's content) and every extension's,
 * from the one section registry (`ui/inspector/sections.ts`) by `order`, each shown when its
 * `appliesTo` says so. Each section's root carries `data-inspector-section` (its id), so a press
 * there counts as the user's for that section's owner (`extension-host/user-action.ts`).
 *
 * - A section's header (the kit's FoldHeader) folds it; Alt+click folds or opens them all. Each
 *   kind of section (its id) remembers its fold for the session (`createFoldMemory`).
 * - The header's badges always show (I1 A): Live Checks findings at its values, and its animated
 *   values (Kinetic's own sections; an extension's header holds the same empty slots).
 * - A section that throws shows its own "stopped working" in its place; the others keep working.
 * - Nothing selected (I4 A): a picture of a clip being clicked, named "Nothing Selected".
 * - The list keeps a stable scrollbar gutter, so a section that grows past the panel moves nothing.
 */
import "./inspector.css";
import { useId, useSyncExternalStore } from "react";
import type { ProjectSelection } from "../../../shared/selection.js";
import { t } from "../../../shared/strings/index.js";
import {
  type InspectorSectionEntry,
  inspectorSections,
  subscribeInspectorSections,
} from "../../inspector/sections.js";
import { AlertIcon, ErrorIcon, KeyframeIcon, SelectClipIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { FoldHeader } from "../../look/kit/FoldHeader.js";
import type { Text } from "../../look/kit/text.js";
import { pageComponents, subscribePageComponents } from "../../page-components.js";
import { allProblems, useStore } from "../../store.js";
import { PanelErrorBoundary } from "../PanelErrorBoundary.js";
import { inspectorFolds } from "./fold-memory.js";

/** The words and badges of a section's header. */
function headerBadges(entry: InspectorSectionEntry, selection: ProjectSelection) {
  const b = entry.host?.badgesOf?.(selection) ?? { findings: 0, animated: 0 };
  const findings =
    b.findings > 0 ? t("inspector.section.findings", { count: b.findings }) : undefined;
  const animated =
    b.animated > 0 ? t("inspector.section.animated", { count: b.animated }) : undefined;
  const count = b.clips ?? 0;
  const clips = count > 1 ? t("inspector.section.clips", { count }) : undefined;
  // each badge's words, joined in the badges' order
  const words: Text<"status"> | "" = [clips, findings, animated].reduce<Text<"status"> | "">(
    (all, w) =>
      w === undefined
        ? all
        : all === ""
          ? w
          : t("inspector.section.join", { before: all, next: w }),
    "",
  );
  const badges = [
    clips !== undefined ? (
      <Badge key="clips" name="clips" tone="dim" icon={<SelectClipIcon />} count={count} />
    ) : null,
    b.findings > 0 ? (
      <Badge
        key="findings"
        name="findings"
        tone={b.worst === "error" ? "bad" : "warn"}
        icon={b.worst === "error" ? <ErrorIcon /> : <AlertIcon />}
        count={b.findings}
      />
    ) : null,
    b.animated > 0 ? (
      <Badge
        key="animated"
        name="animated"
        tone="dim"
        icon={<KeyframeIcon shape="linear" mark="between" />}
        count={b.animated}
      />
    ) : null,
  ];
  return { words, badges };
}

function SectionBlock({
  entry,
  selection,
  kinds,
}: {
  entry: InspectorSectionEntry;
  selection: ProjectSelection;
  kinds: readonly string[];
}) {
  const bodyId = useId();
  const open = !inspectorFolds.folded(entry.id);
  const title = (entry.host?.titleOf?.(selection) || entry.title) as Text<"title">;
  const { words, badges } = headerBadges(entry, selection);
  const Body = entry.component;
  return (
    <section className="k-insp-section" data-inspector-section={entry.id}>
      <FoldHeader
        title={title}
        open={open}
        controls={bodyId}
        badges={badges}
        badgeWords={words}
        onToggle={(all) => {
          if (all) inspectorFolds.setAll(kinds, open);
          else inspectorFolds.toggle(entry.id);
        }}
      />
      <div id={bodyId} className="k-insp-body" hidden={!open}>
        {open && (
          <PanelErrorBoundary panelId={entry.id} title={title}>
            <Body api={entry.api} selection={entry.api.selection.get()} />
          </PanelErrorBoundary>
        )}
      </div>
    </section>
  );
}

export function InspectorPanel() {
  const selection = useStore((s) => s.selection);
  // what the sections show and whether they apply follow the project, its findings, the playhead
  useStore((s) => s.project);
  useStore(allProblems);
  // a project component's title and badges come with the worker's description
  useSyncExternalStore(subscribePageComponents, pageComponents);
  const sections = useSyncExternalStore(subscribeInspectorSections, inspectorSections);
  useSyncExternalStore(inspectorFolds.subscribe, inspectorFolds.version);
  const shown = selection.clips.length === 0 ? [] : sections.filter((s) => s.appliesTo(selection));
  if (shown.length === 0)
    return (
      <div className="k-panel k-inspector" data-panel-body="inspector">
        <div className="k-insp-empty" role="img" aria-label={t("inspector.empty")}>
          <SelectClipIcon size="xl" />
        </div>
      </div>
    );
  const kinds = shown.map((s) => s.id);
  return (
    <div className="k-panel k-inspector" data-panel-body="inspector">
      {shown.map((s) => (
        <SectionBlock key={s.id} entry={s} selection={selection} kinds={kinds} />
      ))}
    </div>
  );
}
