import { z } from "zod";
import { AGENT_ACCESS_SETTINGS, AGENTS_SECTION } from "../agent-access.js";
import { languageOptions } from "../strings/languages.js";
import { TIME_FORMAT_ID, type TIME_FORMATS } from "../time-format.js";
import { defineSetting, isKind, type SettingOfKind } from "./define.js";
import type { AnySettingDef, SectionDef, SettingKind } from "./types.js";

/** Kinetic's own Settings sections. */
export const CORE_SECTIONS: SectionDef[] = [
  { id: "appearance", title: "settings.section.appearance", tab: "app", order: 10 },
  { id: "startup", title: "settings.section.startup", tab: "app", order: 12 },
  { id: "editing", title: "settings.section.editing", tab: "app", order: 20 },
  { id: "codeEditor", title: "settings.section.codeEditor", tab: "app", order: 25 },
  { id: "layout", title: "settings.section.layout", tab: "app", order: 30 },
  { id: "preview", title: "settings.section.preview", tab: "app", order: 35 },
  {
    id: AGENTS_SECTION,
    title: "settings.section.agents",
    tab: "app",
    order: 37,
    actions: ["app.copyAiSetup", "edit.reviewDrafts"],
  },
  { id: "output", title: "settings.section.output", tab: "app", order: 40 },
  { id: "updates", title: "settings.section.updates", tab: "app", order: 50 },
  { id: "video", title: "settings.section.video", tab: "project", order: 10 },
  { id: "snapshots", title: "settings.section.snapshots", tab: "project", order: 20 },
];

const SINCE = "0.7.0";

/** Palette Rows: how many rows the command palette's list shows before it scrolls (user). */
export const PALETTE_ROWS_ID = "kinetic.appearance.paletteRows";
/** Show Optional Areas in the Safe Zones chooser (user). */
export const SAFE_ZONES_SHOW_OPTIONAL_ID = "kinetic.preview.safeZones.showOptional";
/** The Safe Zones chooser's set, remembered per project (project-local). */
export const SAFE_ZONES_LAST_SET_ID = "kinetic.preview.safeZones.lastSet";

/** The play range, its in and out points, remembered per project (project-local; Task 38). */
export const PLAY_RANGE_ID = "kinetic.preview.playRange";
/** The soloed tracks of a project on this computer (project-local; #55, `shared/solo.ts`). */
export const TIMELINE_SOLO_ID = "kinetic.timeline.solo";

/** The order of the Assets panel's list (user; `ui/panels/assets/commands.ts`). */
export const ASSETS_SORT_ID = "kinetic.assets.sort";
export const ASSETS_SORTS = ["name", "kind", "newest"] as const;
export type AssetsSort = (typeof ASSETS_SORTS)[number];
/** Whether the Assets panel lists only what no clip uses (project-local, so that it never hides
    files in another project). */
export const ASSETS_UNUSED_ONLY_ID = "kinetic.assets.unusedOnly";
/** Mute Preview Sound: the Preview's sound is off on this computer (machine). */
export const PREVIEW_MUTED_ID = "kinetic.preview.muted";

/** Runs Kept: how many runs of the app keep their Output log (user; read when a run starts). */
export const RUNS_KEPT_ID = "kinetic.output.runsKept";

/** Automatic Update Checks (machine; agents and imports can't change it). */
export const AUTOMATIC_UPDATES_ID = "kinetic.updates.automatic";

/** The saved layout presets (user). */
export const LAYOUT_PRESETS_ID = "kinetic.layout.presets";

/** Snapshots Kept: how many snapshots of a project main keeps in its `.kinetic` (project-local). */
export const SNAPSHOTS_KEPT_ID = "kinetic.project.snapshotsKept";

/** Position of the Code Editor's file tabs (user). */
export const CODE_TAB_POSITION_ID = "kinetic.codeEditor.tabPosition";

/** When Kinetic Starts: the start screen (default) or the last project (user; read at launch). */
export const START_WITH_ID = "kinetic.startup.startWith";

/** Show Time Ruler: the scrub bar above the Preview's transport (user, off by default). */
export const SCRUB_BAR_ID = "kinetic.preview.scrubBar.show";

/** How an agent's request runs when neither the creator nor the agent chose (#401, user). */
export const WORK_MODE_ID = "kinetic.agents.workMode";

/** The error line a check returns, as a `message:` value so the key-usage check sees the key. */
const FILE_MISSING = { message: "settings.editing.editorCommand.fileMissing" } as const;

/**
 * Saved layout presets: a name and the docking library's layout (checked by the layout module).
 * Loose, so fields a newer build adds survive a write-back.
 */
const PresetsSchema = z
  .array(z.looseObject({ name: z.string().min(1), layout: z.unknown() }))
  .max(50);

/** A safe-zone set's id ("reels", "user.<file>"), or null for None. */
const LastSetSchema = z.string().min(1).max(200).nullable();
/** Track ids; a long list stays bounded. */
const SoloSchema = z.array(z.string().min(1).max(200)).max(1000);

/** A play range: whole frames, the in point before the out point, and the frame rate they count
    at (none: the project's); null: none. Loose, so a field a newer build adds survives a
    write-back. */
const PlayRangeSchema = z
  .looseObject({
    in: z.number().int().min(0),
    out: z.number().int().min(1),
    fps: z.number().int().min(1).optional(),
  })
  .refine((r) => r.in < r.out)
  .nullable();

/** Kinetic's own settings. */
export const CORE_SETTINGS: AnySettingDef[] = [
  defineSetting({
    id: "kinetic.appearance.uiScale",
    section: "appearance",
    scope: "user",
    // a fraction: "%" shows it ×100, 80% to 200%. Any whole percent is valid (v0.6's Percent
    // field saved typed sizes such as 123%); the slider's step of 5 is the dialog's own.
    kind: { type: "number", min: 0.8, max: 2, step: 0.01, unit: "%" },
    default: 1,
    title: "settings.appearance.uiScale.title",
    keywords: ["zoom", "scale", "text size"],
    applies: "live",
    agent: "allowed",
    since: SINCE,
  }),
  defineSetting({
    id: PALETTE_ROWS_ID,
    section: "appearance",
    scope: "user",
    // owner (#132): "it depends on users screen size and orientation … 6-14 default 8?"; a
    // short window lists fewer (the palette's CSS clamps the list to the window)
    kind: { type: "number", min: 6, max: 14, step: 1 },
    default: 8,
    title: "settings.appearance.paletteRows.title",
    description: "settings.appearance.paletteRows.description",
    keywords: ["command palette", "results", "rows"],
    applies: "live",
    agent: "allowed",
    since: "0.19.0",
  }),
  defineSetting({
    id: "kinetic.appearance.language",
    section: "appearance",
    scope: "user",
    // English only here: `coreSettings(codes)` puts this build's locale files on it (Task 8)
    kind: { type: "enum", options: languageOptions(["en"]) },
    default: "en",
    title: "settings.appearance.language.title",
    keywords: ["locale", "translation"],
    applies: "restart",
    // the language is individual: its row never offers "back to English"
    rowReset: false,
    // chosen by the page before its first render (ui/settings/language.ts)
    appliesIn: "page",
    agent: "allowed",
    since: SINCE,
  }),
  defineSetting({
    id: START_WITH_ID,
    section: "startup",
    scope: "user",
    kind: {
      type: "enum",
      options: [
        { value: "startScreen", title: "settings.startup.startWith.startScreen" },
        { value: "lastProject", title: "settings.startup.startWith.lastProject" },
      ],
    },
    // owner (2026-12-17): opening Kinetic shows the start screen; reopening the last project is
    // the choice. A project the launch was given always opens (main/start-project.ts).
    default: "startScreen",
    title: "settings.startup.startWith.title",
    keywords: ["launch", "open", "last project", "recent", "reopen"],
    // read at each launch (main/window-app.ts): nothing waits on a restart, so no restart badge
    applies: "live",
    agent: "allowed",
    since: "0.55.0",
  }),
  defineSetting({
    id: "kinetic.editing.editorCommand",
    section: "editing",
    scope: "machine",
    kind: { type: "string", maxLength: 400 },
    default: "",
    title: "settings.editing.editorCommand.title",
    description: "settings.editing.editorCommand.description",
    keywords: ["code editor", "vs code", "kate"],
    check: (v) => (v === "" || v.includes("{file}") ? undefined : FILE_MISSING.message),
    applies: "live",
    // a command line Kinetic runs: never changed by an agent
    agent: "blocked",
    since: SINCE,
  }),
  defineSetting({
    // how time is written everywhere it shows (shared/time-format.ts, #53)
    id: TIME_FORMAT_ID,
    section: "editing",
    scope: "user",
    kind: {
      type: "enum",
      options: [
        { value: "seconds", title: "settings.editing.timeFormat.seconds" },
        { value: "timecode", title: "settings.editing.timeFormat.timecode" },
        { value: "frames", title: "settings.editing.timeFormat.frames" },
      ] satisfies { value: (typeof TIME_FORMATS)[number]; title: string }[],
    },
    default: "seconds",
    title: "settings.editing.timeFormat.title",
    keywords: ["timecode", "frames", "seconds", "ruler", "units"],
    applies: "live",
    agent: "allowed",
    since: "0.11.0",
  }),
  defineSetting({
    id: CODE_TAB_POSITION_ID,
    section: "codeEditor",
    scope: "user",
    kind: {
      type: "enum",
      options: [
        { value: "top", title: "settings.codeEditor.tabPosition.top" },
        { value: "left", title: "settings.codeEditor.tabPosition.left" },
      ],
    },
    default: "top",
    title: "settings.codeEditor.tabPosition.title",
    keywords: ["file tabs", "vertical", "horizontal"],
    applies: "live",
    agent: "allowed",
    since: "0.29.0",
  }),
  defineSetting({
    id: LAYOUT_PRESETS_ID,
    section: "layout",
    scope: "user",
    kind: { type: "json" },
    default: [],
    schema: PresetsSchema,
    title: "settings.layout.presets.title",
    applies: "live",
    agent: "ask",
    since: SINCE,
  }),
  defineSetting({
    id: RUNS_KEPT_ID,
    section: "output",
    scope: "user",
    kind: { type: "number", min: 1, max: 100, step: 1 },
    default: 10,
    title: "settings.output.runsKept.title",
    keywords: ["log", "history"],
    // read when a run starts (main/output-log.ts): from the next launch
    applies: "restart",
    appliesIn: "main",
    // fewer deletes the older logs for good at the next start
    agent: "ask",
    since: SINCE,
  }),
  defineSetting({
    id: "kinetic.output.runSizeMb",
    section: "output",
    scope: "user",
    kind: { type: "number", min: 1, max: 50, step: 1, unit: "MB" },
    default: 2,
    title: "settings.output.runSizeMb.title",
    keywords: ["log", "size"],
    // read when a run starts (main/output-log.ts): from the next launch
    applies: "restart",
    appliesIn: "main",
    agent: "allowed",
    since: SINCE,
  }),
  defineSetting({
    id: "kinetic.output.reportIncludeOutput",
    section: "output",
    scope: "user",
    kind: { type: "boolean" },
    default: true,
    title: "settings.output.reportIncludeOutput.title",
    keywords: ["crash report", "log"],
    applies: "live",
    agent: "ask",
    since: SINCE,
  }),
  defineSetting({
    id: "kinetic.output.reportIncludeSystem",
    section: "output",
    scope: "user",
    kind: { type: "boolean" },
    default: true,
    title: "settings.output.reportIncludeSystem.title",
    keywords: ["crash report", "graphics", "operating system"],
    applies: "live",
    agent: "ask",
    since: SINCE,
  }),
  defineSetting({
    id: SAFE_ZONES_SHOW_OPTIONAL_ID,
    section: "preview",
    scope: "user",
    kind: { type: "boolean" },
    default: true,
    title: "settings.preview.safeZones.showOptional.title",
    description: "settings.preview.safeZones.showOptional.description",
    keywords: ["safe zones", "hatching", "overlay"],
    applies: "live",
    agent: "allowed",
    since: SINCE,
  }),
  defineSetting({
    // the Safe Zones chooser's set for this project on this computer; no row (json): the chooser
    // is where it changes
    id: SAFE_ZONES_LAST_SET_ID,
    section: "preview",
    scope: "project-local",
    kind: { type: "json" },
    default: null,
    schema: LastSetSchema,
    title: "settings.preview.safeZones.lastSet.title",
    applies: "live",
    agent: "allowed",
    since: SINCE,
  }),
  defineSetting({
    // the Preview's play range for this project on this computer (Task 38); no row (json): I, O,
    // Alt+X and the ruler's brackets are where it changes
    id: PLAY_RANGE_ID,
    section: "preview",
    scope: "project-local",
    kind: { type: "json" },
    default: null,
    schema: PlayRangeSchema,
    title: "settings.preview.playRange.title",
    applies: "live",
    agent: "allowed",
    since: "0.27.0",
  }),
  defineSetting({
    // the soloed tracks of this project on this computer; no row (json): the Timeline's Solo
    // Track toggles are where it changes. Never in project.json, so never in an export. Agents
    // can't touch it: it is a person's view of the Preview, which an agent never changes.
    id: TIMELINE_SOLO_ID,
    section: "preview",
    scope: "project-local",
    kind: { type: "json" },
    default: [],
    schema: SoloSchema,
    title: "settings.timeline.solo.title",
    applies: "live",
    agent: "blocked",
    since: SINCE,
  }),
  defineSetting({
    // the Assets panel's order; no row (json): its Sort and Filter menu is where it changes. Agents
    // can't touch it, nor the next one: they are a person's view of the panel.
    id: ASSETS_SORT_ID,
    section: "layout",
    scope: "user",
    kind: { type: "json" },
    default: "newest",
    schema: z.enum(ASSETS_SORTS),
    title: "settings.assets.sort.title",
    applies: "live",
    agent: "blocked",
    since: "0.76.0",
  }),
  defineSetting({
    // for this project on this computer; no row (json): the same menu
    id: ASSETS_UNUSED_ONLY_ID,
    section: "layout",
    scope: "project-local",
    kind: { type: "json" },
    default: false,
    schema: z.boolean(),
    title: "settings.assets.unusedOnly.title",
    applies: "live",
    agent: "blocked",
    since: "0.76.0",
  }),
  defineSetting({
    // the Preview's speaker button changes it too. Never in the project or an export; agents
    // can't touch it, as with solo.
    id: PREVIEW_MUTED_ID,
    section: "preview",
    scope: "machine",
    kind: { type: "boolean" },
    default: false,
    title: "settings.preview.muted.title",
    keywords: ["unmute", "audio", "volume"],
    applies: "live",
    agent: "blocked",
    since: "0.74.0",
  }),
  defineSetting({
    id: SNAPSHOTS_KEPT_ID,
    section: "snapshots",
    scope: "project-local",
    kind: { type: "number", min: 1, max: 200, step: 1 },
    default: 30,
    title: "settings.project.snapshotsKept.title",
    keywords: ["backup", "history", "restore"],
    // read at each snapshot (main/snapshots.ts)
    applies: "live",
    appliesIn: "main",
    // lowering it deletes snapshots: an agent asks (and the page's guard asks the user)
    agent: "ask",
    since: SINCE,
  }),
  defineSetting({
    id: SCRUB_BAR_ID,
    section: "preview",
    scope: "user",
    kind: { type: "boolean" },
    default: false,
    title: "settings.preview.scrubBar.show.title",
    keywords: ["scrub bar", "time ruler", "timeline", "playhead"],
    applies: "live",
    agent: "allowed",
    since: SINCE,
  }),
  ...Object.values(AGENT_ACCESS_SETTINGS),
  defineSetting({
    id: WORK_MODE_ID,
    section: AGENTS_SECTION,
    scope: "user",
    kind: {
      type: "enum",
      options: [
        { value: "direct", title: "settings.agents.workMode.direct" },
        { value: "draft", title: "settings.agents.workMode.draft" },
      ],
    },
    default: "direct",
    title: "settings.agents.workMode.title",
    description: "settings.agents.workMode.description",
    keywords: ["ai", "draft", "review"],
    applies: "live",
    // the creator's choice: an agent can't turn it into permission to edit directly
    agent: "blocked",
    since: "0.55.0",
  }),
  defineSetting({
    id: AUTOMATIC_UPDATES_ID,
    section: "updates",
    scope: "machine",
    kind: {
      type: "enum",
      options: [
        { value: "notify", title: "settings.updates.automatic.notify" },
        { value: "off", title: "settings.updates.automatic.off" },
      ],
    },
    default: "notify",
    title: "settings.updates.automatic.title",
    keywords: ["release", "notifications", "background"],
    applies: "live",
    agent: "blocked",
    since: "0.55.0",
  }),
];

/** A core setting by id, narrowed to its kind; throws if there is none of that kind. */
export function coreSetting<K extends SettingKind["type"]>(id: string, kind: K): SettingOfKind<K> {
  const def = CORE_SETTINGS.find((d) => d.id === id);
  if (!def || !isKind(def, kind)) throw new Error(`no core ${kind} setting ${id}`);
  return def;
}

/** The language setting's id: its options are the locale files a build has. */
export const LANGUAGE_ID = "kinetic.appearance.language";

/**
 * The language setting with these languages as its options (`languageOptions`: each named in
 * itself, English always there). A new declaration: `CORE_SETTINGS` is never changed.
 */
export function withLanguages(codes: readonly string[]): SettingOfKind<"enum"> {
  const def = coreSetting(LANGUAGE_ID, "enum");
  return defineSetting({ ...def, kind: { type: "enum", options: languageOptions(codes) } });
}

/** `CORE_SETTINGS` with the language setting's options from this build's locale files. */
export function coreSettings(codes: readonly string[]): AnySettingDef[] {
  const language = withLanguages(codes);
  return CORE_SETTINGS.map((d) => (d.id === LANGUAGE_ID ? language : d));
}
