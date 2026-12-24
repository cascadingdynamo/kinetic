/**
 * Adding to the Timeline, for every way in (T, the Add menus, the palette, the empty state):
 * `addComponent` puts a clip of a component where `landing` says, as one entry, and `addTrack`
 * an empty track on top. A clip's starting values are written into it, so a later default never
 * changes an old project (a default its own component refuses is left out). A project without a
 * font gets the starter font first (`project.copyStarterFont`) when the component wants one;
 * Undo takes back the clip and what came with it but leaves that file, which the next one uses
 * again. Afterwards the clip is the selection: with the Inspector on screen its words are ready
 * to type over, and a clip without words has the keyboard itself.
 */
import { BUILTIN_COMPONENTS, type PropDef } from "@kinetic/engine";
import {
  createOperationContext,
  type OperationCall,
  type ProjectDoc,
  applyBatch as tryBatch,
} from "@kinetic/project";
import type { StarterFontAnswer } from "../../../shared/bridge.js";
import { componentName } from "../../../shared/clip-name.js";
import { isProjectComponent } from "../../../shared/component-table.js";
import { replaceSelection } from "../../../shared/selection.js";
import { type StringKey, t, userText } from "../../../shared/strings/index.js";
import { type Command, registerCommand } from "../../commands/registry.js";
import { applyBatch, endGestureFirst } from "../../history.js";
import type { Text } from "../../look/kit/text.js";
import { pageComponents, subscribePageComponents } from "../../page-components.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { useStore } from "../../store.js";
import { videoSizeOf } from "../../video-size.js";
import { carryWindow } from "../../window-scope.js";
import { askTextFocus } from "../inspector/text-focus.js";
import { isOnScreen } from "../on-screen.js";
import { sayClipAdded, sayTrackAdded } from "./clip-added.js";
import { landing, type PointerPlace, placeAt } from "./model/landing.js";
import type { TimelineModel } from "./model/model.js";
import { currentTimelineModel } from "./use-model.js";
import { timelineViewport } from "./viewport-handle.js";

/** Kinetic's own components in the Add menu, in its order (an Image starts with a file). */
export const ADDABLE = ["Text", "Caption", "Rect", "Gradient"] as const;
type Addable = (typeof ADDABLE)[number];
const isAddable = (name: string): name is Addable => (ADDABLE as readonly string[]).includes(name);

const COMMANDS = {
  Text: {
    id: "clip.addText",
    label: "command.clip.addText",
    title: () => t("command.clip.addText"),
  },
  Caption: {
    id: "clip.addCaption",
    label: "command.clip.addCaption",
    title: () => t("command.clip.addCaption"),
  },
  Rect: {
    id: "clip.addRect",
    label: "command.clip.addRect",
    title: () => t("command.clip.addRect"),
  },
  Gradient: {
    id: "clip.addGradient",
    label: "command.clip.addGradient",
    title: () => t("command.clip.addGradient"),
  },
} as const satisfies Record<Addable, { id: string; label: StringKey; title: () => Text<"menu"> }>;
export const addCommandId = (name: string): string =>
  isAddable(name) ? COMMANDS[name].id : `clip.addComponent.${name}`;

/** The project's own components by name, without one that takes the place of an `ADDABLE`. */
export function projectComponents(): string[] {
  return [...(pageComponents() ?? [])]
    .map(([name]) => name)
    .filter((name) => isProjectComponent(pageComponents(), name) && !isAddable(name))
    .sort((a, b) => a.localeCompare(b));
}

const SECONDS = 5;

/** The id of the project's first asset of a kind. */
function firstAsset(doc: unknown, kind: string): string | undefined {
  const assets = (doc as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return undefined;
  return assets.find((a) => a?.type === kind && typeof a.id === "string")?.id;
}

/** "Track 3" for a third track, or the next number no track is named by. `made`: tracks the same
    change adds before it. */
function newTrackName(m: TimelineModel, made: number): string {
  const names = new Set(m.tracks.map((x) => x.name));
  for (let n = m.tracks.length + 1; ; n++) {
    const name = t("timeline.track.new", { n });
    if (!names.has(name) && made-- === 0) return name;
  }
}

export const newTrack = (
  m: TimelineModel,
  id: string,
  kind: "visual" | "audio",
  made = 0,
): OperationCall => ({
  type: "addTrack",
  payload: { track: { id, name: newTrackName(m, made), kind, clips: [] } },
});

function fontFix(problem: Extract<StarterFontAnswer, { problem: string }>["problem"]) {
  switch (problem) {
    case "diskFull":
      return t("timeline.font.diskFull.fix");
    case "readOnly":
      return t("timeline.font.readOnly.fix");
    case "notFolder":
      return t("timeline.font.notFolder.fix");
    default:
      return t("timeline.font.failed.fix");
  }
}

/** How long a new clip is, in whole frames. */
export const newClipLength = (fps: number): number => Math.max(1, Math.round(SECONDS * fps));

type Props = Readonly<Record<string, PropDef>>;
const propsOf = (component: string): Props =>
  (pageComponents()?.get(component) ?? BUILTIN_COMPONENTS.get(component))?.props ?? {};

/** What a new clip starts with: all its defaults, with Kinetic's Text and Caption sized for the
    video (its files come from the project). */
function startingValues(component: string, doc: unknown): Record<string, unknown> {
  const { width, height } = videoSizeOf(doc);
  const size = Math.max(1, Math.round(Math.min(width, height) / 12));
  const values: Record<string, unknown> = Object.fromEntries(
    Object.entries(propsOf(component))
      .filter(([, d]) => d.kind !== "asset" && d.default !== undefined)
      .map(([k, d]) => [k, d.default]),
  );
  if (isProjectComponent(pageComponents(), component)) return values;
  if (component === "Text")
    return { ...values, text: t("timeline.text.start"), size, maxWidth: Math.round(width * 0.8) };
  // the lower third: four fifths of the way down
  if (component === "Caption")
    return { ...values, text: t("timeline.caption.start"), size, y: Math.round(height * 0.3) };
  return values;
}

/** `props` without the values the operation refuses: a project component's default may break its
    own rules, and the clip is still added with that one unset. */
function acceptedProps(
  doc: ProjectDoc,
  props: Record<string, unknown>,
  callsWith: (props: Record<string, unknown>) => OperationCall[],
): Record<string, unknown> {
  const ctx = createOperationContext(pageComponents());
  const refused = (some: Record<string, unknown>) =>
    "problem" in tryBatch(doc, callsWith(some), ctx);
  // refused without any value: it isn't about them, and the change itself says why
  if (!refused(props) || refused({})) return props;
  return Object.fromEntries(Object.entries(props).filter(([k, v]) => !refused({ [k]: v })));
}

/** Puts a clip of `component` on the Timeline: where the pointer asked (`place`), else at the
    playhead. The History entry is named after it, whoever asked. */
export async function addComponent(component: string, place?: PointerPlace): Promise<void> {
  endGestureFirst();
  const asked = useStore.getState();
  const opened = asked.project;
  if (!opened) return;
  const playhead = { frame: asked.playback.frame, fps: opened.fps };
  const focused = getProjectSelection().track;
  const askedIn = carryWindow();

  let copied: string | undefined;
  const wants = (kind: string) =>
    Object.entries(propsOf(component)).filter(
      ([, d]) => d.kind === "asset" && d.meta.assetKind === kind,
    );
  // a read-only project gets no file: the change below is refused, and says why
  if (
    wants("font").length > 0 &&
    firstAsset(opened.load.project, "font") === undefined &&
    !opened.load.readOnly &&
    opened.sessionId !== undefined
  ) {
    const r = await window.kinetic.project
      .copyStarterFont(opened.sessionId)
      .catch((): StarterFontAnswer => ({ problem: "failed" }));
    if (useStore.getState().project?.sessionId !== opened.sessionId) return;
    if ("problem" in r) {
      if (r.problem === "closed") return;
      const words = { what: t("timeline.font.what"), fix: fontFix(r.problem) };
      askedIn(() => useStore.getState().toast(t("app.error.toast", words), "bad"));
      return;
    }
    copied = r.path;
  }

  // the document as it is now: it may have changed during the copy
  const project = useStore.getState().project;
  if (!project) return;
  const m = currentTimelineModel();
  const { newId } = createOperationContext();
  const calls: OperationCall[] = [];
  let font = firstAsset(project.load.project, "font");
  if (font === undefined && copied !== undefined) {
    font = newId("a");
    calls.push({ type: "addAsset", payload: { asset: { id: font, type: "font", path: copied } } });
  }
  const duration = newClipLength(project.fps);
  const from = placeAt(playhead, project.fps).frame;
  const at = landing(
    m,
    { kind: "visual", from, length: duration, focused },
    place && placeAt(place, project.fps),
  );
  let track = at.track;
  if (track === null) {
    track = newId("t");
    calls.push(newTrack(m, track, "visual"));
  }
  const id = newId("c");
  const props = startingValues(component, project.load.project);
  // its files: the project's first of each kind
  for (const kind of ["font", "image", "audio"]) {
    const asset = kind === "font" ? font : firstAsset(project.load.project, kind);
    for (const [name] of wants(kind)) if (asset !== undefined) props[name] = asset;
  }
  const callsWith = (some: Record<string, unknown>): OperationCall[] => [
    ...calls,
    {
      type: "addClip",
      payload: { track, clip: { id, component, from: at.from, duration, props: some } },
    },
  ];
  const kept = acceptedProps(project.load.project as ProjectDoc, props, callsWith);
  const written = applyBatch(callsWith(kept), {
    by: "you",
    ...(isAddable(component) && !isProjectComponent(pageComponents(), component)
      ? { label: COMMANDS[component].label }
      : { labelText: t("command.clip.addComponent", { name: component }) }),
  });
  // shown at once, except behind an Undo still being saved: then once it is written
  if (!currentTimelineModel().clips.has(id)) await written;
  const after = currentTimelineModel();
  const box = after.clips.get(id);
  if (!box) return;
  const words = Object.entries(propsOf(component)).find(([, d]) => d.kind === "text")?.[0];
  if (words !== undefined && isOnScreen("inspector"))
    askTextFocus(id, ["props", words], () => timelineViewport()?.focusClip?.(id) ?? false);
  setProjectSelection(replaceSelection({ clips: [id] }));
  timelineViewport()?.reveal?.(track, words === undefined ? id : undefined);
  if (await written) sayClipAdded(box.name, after.tracks[box.track]?.name ?? track);
}

/** Puts an empty track on top; it has the focus, so the next clip of its kind lands there. */
export async function addTrack(kind: "visual" | "audio", label: StringKey): Promise<void> {
  endGestureFirst();
  const id = createOperationContext().newId("t");
  const written = applyBatch([newTrack(currentTimelineModel(), id, kind)], { by: "you", label });
  const made = () => currentTimelineModel().tracks.find((x) => x.id === id);
  if (!made()) await written;
  const added = made();
  if (!added) return;
  setProjectSelection(replaceSelection({ track: id }));
  timelineViewport()?.reveal?.(id);
  if (await written) sayTrackAdded(added.name);
}

/** Add Text and Add Caption are in the menu bar; the rest is under Add Component… there, and by
    name in the palette. */
function builtInCommand(name: Addable): Command {
  const { id, title } = COMMANDS[name];
  return {
    id,
    get title() {
      return isProjectComponent(pageComponents(), name)
        ? t("command.clip.addComponent", { name: userText(name) })
        : title();
    },
    get does() {
      return name === "Text"
        ? t("command.clip.addText.does")
        : t("command.clip.addComponent.does", { name: componentName(name, pageComponents()) });
    },
    category: "Add",
    ...(name === "Text" ? { shortcut: "T" } : {}),
    ...(name === "Text" || name === "Caption" ? {} : { menu: false as const }),
    needsProject: true,
    run: () => addComponent(name),
  };
}

/** One command per component of the project: in the palette, and in the Add menu. */
const projectCommand = (name: string): Command => ({
  id: addCommandId(name),
  get title() {
    return t("command.clip.addComponent", { name: userText(name) });
  },
  get does() {
    return t("command.clip.addComponent.does", { name: userText(name) });
  },
  category: "Add",
  menu: false,
  needsProject: true,
  run: () => addComponent(name),
});

function trackCommand(kind: "visual" | "audio"): Command {
  const audio = kind === "audio";
  return {
    id: audio ? "track.addAudio" : "track.addVisual",
    get title() {
      return audio ? t("command.track.addAudio") : t("command.track.addVisual");
    },
    get does() {
      return audio ? t("command.track.addAudio.does") : t("command.track.addVisual.does");
    },
    category: "Add",
    menuGroup: "track",
    needsProject: true,
    run: () => addTrack(kind, audio ? "command.track.addAudio" : "command.track.addVisual"),
  };
}

const addMenuCommand = (): Command => ({
  id: "timeline.addMenu",
  get title() {
    return t("command.timeline.addMenu");
  },
  get does() {
    return t("command.timeline.addMenu.does");
  },
  category: "Add",
  shortcut: "A",
  opens: true,
  needsProject: true,
  needsPanel: "timeline",
  run: () => timelineViewport()?.addMenu?.(),
});

/** Registers every Add command, with `importing` before the tracks; the project's own components follow the table the page holds. */
export function registerAddCommands(importing: Command): () => void {
  const [text, caption, ...others] = ADDABLE.map(builtInCommand) as [
    Command,
    Command,
    ...Command[],
  ];
  const offs = [
    text,
    caption,
    addMenuCommand(),
    importing,
    ...others,
    trackCommand("visual"),
    trackCommand("audio"),
  ].map((c) => registerCommand(c));
  const own = new Map<string, () => void>();
  const sync = () => {
    const names = new Set(projectComponents());
    for (const [name, off] of own)
      if (!names.has(name)) {
        off();
        own.delete(name);
      }
    for (const name of names)
      if (!own.has(name)) own.set(name, registerCommand(projectCommand(name)));
  };
  sync();
  offs.push(subscribePageComponents(sync));
  return () => {
    for (const off of [...offs, ...own.values()]) off();
    own.clear();
  };
}
