/**
 * The public extension API, `kineticApi` 0.x.
 *
 * This file is the whole contract a feature behind the API sees: types and one constant, and no
 * import from the app (only React's types), so the store, layout and bridge can change without
 * breaking anything that uses it. Built-in features use it with no special access.
 *
 * Code under src/ui/extensions/<name>/ may import this file, its own folder, the kit, the icons
 * and React, nothing else (dependency-cruiser rule "extensions-use-only-the-public-api").
 * The implementation is ./host.ts, which extensions never import. Every promise made here has a
 * contract test in apps/desktop/test/contract/.
 */
import type { FC } from "react";

/**
 * Once released, bumped on every change to this file (the renames before the first release kept
 * 0.1.0: nothing outside the repo used it). While 0.x, any minor may break.
 */
export const KINETIC_API_VERSION = "0.9.0";

/** Removes what a register call added (or ends a subscription). Calling it again does nothing. */
export type Unregister = () => void;

/**
 * Text for the UI: what `api.t` returns. Panel and command titles and toasts take only this, so
 * an extension's words go through its strings (registered, linted, translatable), never a literal.
 * The kit's text props take it in any slot (an extension's entry already names its slot). Its
 * mark is its own: Kinetic's text of one slot is not `ApiText`, so it can't pass as another slot.
 */
export type ApiText = string & { readonly __uiText: "api" };

/** The text slots of the copy guide (docs/guide/copy.md): each sets case, length and punctuation. */
export type ApiSlot =
  | "button"
  | "menu"
  | "label"
  | "title"
  | "aria"
  | "tooltip"
  | "placeholder"
  | "description"
  | "toast"
  | "emptyTitle"
  | "emptyHint"
  | "errorWhat"
  | "errorFix"
  | "confirm"
  | "notice"
  | "status"
  | "console";

/** One message: ICU text, its slot, and a note for translators (where it shows, each placeholder). */
export interface ApiStringEntry {
  text: string;
  slot: ApiSlot;
  note: string;
}

export type ApiPlacement = "left" | "centre" | "right" | "bottom";
export type ApiCategory = "File" | "View" | "Window" | "Playback" | "Help" | "Layout";
export type ApiTone = "info" | "ok" | "warn" | "bad";
/** A suggestion (since 0.8.0) is advice, such as "make it a prop": counted apart, never failing. */
export type ApiSeverity = "error" | "warning" | "suggestion";
/** What a check is about (since 0.8.0): Live Checks filters by it. */
export type ApiCheckKind = "project" | "code" | "design";

export interface ApiPanel {
  /** Must start with "<owner>." */
  id: string;
  /** From `api.t` (a `title` slot key). */
  title: ApiText;
  /** Gets the API object it was registered through. */
  component: FC<{ api: KineticApi }>;
  /**
   * Where "Show <panel>" puts it when it is closed. "bottom" opens it as a tab beside the
   * Timeline when the Timeline is open, otherwise as a new row along the bottom.
   */
  defaultPlacement: ApiPlacement;
  /**
   * The smallest the panel may be drawn, in CSS px per axis (a missing axis: 60). Each is a
   * finite number from 0 to 4000, or the call throws. The dividers stop there.
   */
  minSize?: { width?: number; height?: number };
  /**
   * Drawn in the panel's tab, after its title, and gets `api` like the panel: a kit `BadgeGroup`
   * with `place="tab"` and one badge slot (a count, or `null` for none), so the tab keeps its
   * width. Its label (the words, "2 errors") is the tooltip and joins the tab's name.
   */
  tabBadge?: FC<{ api: KineticApi }>;
}

export interface ApiCommand {
  /** Must start with "<owner>." */
  id: string;
  /** From `api.t` (a `menu` slot key). */
  title: ApiText;
  category: ApiCategory;
  /** Like "Ctrl+K", "Shift+ArrowLeft" or "Space". */
  shortcut?: string;
  /** When it returns false the command is hidden and its shortcut does nothing. */
  when?: () => boolean;
  /** Runs again while the key is held. */
  repeat?: boolean;
  run: () => void | Promise<void>;
}

export interface ApiCheck {
  readonly severity: ApiSeverity;
  readonly message: string;
  /** A short stable id for the kind of check, e.g. "schema". */
  readonly code?: string;
  /** Where it is, in words ("project.json, tracks 1", "Title, frame 12"). */
  readonly where?: string;
  /** Checks with the same group id are shown together under its title. */
  readonly group?: { readonly id: string; readonly title: string };
  /** Since 0.8.0: the id of the clip it is about. A warning or suggestion with a clip and a
      `code` can be muted for that clip (saved in project.json with the user's reason; a muted one
      is left out of the counts and the list); "Selected Clips Only" shows it with its clip. */
  readonly clip?: string;
  /** Since 0.8.0: the project file it is about, from the project folder ("components/Title.ts").
      A suggestion with a file and a `code` but no clip can be muted for that file. */
  readonly file?: string;
  /** Since 0.8.0: what it checks, for Live Checks' filter: the project's data and files
      ("project", the default), code ("code"), or how the video looks and reads ("design"). */
  readonly kind?: ApiCheckKind;
  /** Takes the user to it. */
  readonly open?: () => void;
}

export interface ApiCheckSource {
  /** Must start with "<owner>." */
  id: string;
  /** The current checks. Called lazily, after `subscribe` reports a change. */
  get(): readonly ApiCheck[];
  /** Calls `onChange` whenever `get()` would return something new. */
  subscribe(onChange: () => void): Unregister;
  /**
   * Since 0.8.0: the name people know a check by, for its `code` ("Low contrast"), from `api.t`
   * (a `status` slot key: sentence case), or undefined. Live Checks names the check by it in the
   * Mute and Unmute buttons and the Mute dialog, never by the code. A warning or suggestion can
   * be muted only when its source names its code. Called when Live Checks lists the checks.
   */
  titleOf?(code: string): string | undefined;
}

/** Muted checks (since 0.8.0) are not counted. */
export interface ApiCheckCounts {
  readonly errors: number;
  readonly warnings: number;
  /** Since 0.8.0. */
  readonly suggestions: number;
}

export interface ApiStatusItem {
  /** Must start with "<owner>." */
  id: string;
  side: "left" | "right";
  /** Lower comes first on its side; equal orders keep registration order. */
  order: number;
  component: FC<{ api: KineticApi }>;
}

export interface ApiTrack {
  readonly id: string;
  readonly name: string;
  readonly kind: "visual" | "audio";
  readonly clipCount: number;
  /** Its clips, in the order project.json lists them (since 0.7.0). */
  readonly clips: readonly ApiClip[];
  /** Its toggles (since 0.7.0): a locked track's clips can't be changed; hidden is visual only,
      muted audio only (false on the other kind). */
  readonly locked: boolean;
  readonly hidden: boolean;
  readonly muted: boolean;
}

/** A JSON value as project.json holds it (frozen). */
export type ApiJson =
  | null
  | boolean
  | number
  | string
  | readonly ApiJson[]
  | { readonly [key: string]: ApiJson };

/**
 * Values by name as project.json holds them: a static value, or `{ keyframes: [{ id, frame,
 * value, easing? }] }` when animated.
 */
export type ApiValues = { readonly [name: string]: ApiJson };

/** A modifier on a clip (since 0.7.0): an effect such as `Shadow`, applied in list order. */
export interface ApiModifier {
  readonly id: string;
  readonly type: string;
  /** False when switched off (absent in project.json means true). */
  readonly enabled: boolean;
  readonly props: ApiValues;
}

/** A clip (since 0.7.0). Time is whole frames. */
export interface ApiClip {
  readonly id: string;
  /** Its first frame in the project. */
  readonly from: number;
  /** How many frames it lasts. */
  readonly duration: number;
  /** Content frames skipped at its start (0 when project.json has none). */
  readonly offset: number;
  /** Its name in the Timeline, when it has one. */
  readonly name?: string;
  /** Its colour label (a name from a fixed list, such as "blue"), when it has one. */
  readonly label?: string;
  /** False when switched off (absent in project.json means true). */
  readonly enabled: boolean;
  /** Clips with the same group id select and move together. */
  readonly group?: string;
  /** A visual clip's component; null on an audio track. */
  readonly component: string | null;
  /** An audio clip's asset id; null on a visual track. */
  readonly asset: string | null;
  /** A visual clip's props ({} on an audio clip). */
  readonly props: ApiValues;
  /** x, y, scale, rotation, opacity, anchor... as set ({} when none). */
  readonly transform: ApiValues;
  readonly modifiers: readonly ApiModifier[];
}

export interface ApiAsset {
  readonly id: string;
  readonly type: string;
  readonly path: string;
}

/** A section of the Settings dialog. */
export interface ApiSettingsSection {
  /** Must start with "<owner>." */
  id: string;
  /** A strings key of the owner's (a `title` slot), never text. */
  title: string;
  tab: "app" | "project";
  /** Sort order within its tab, lowest first; default 1000. Always after Kinetic's own sections: a lower order is moved there. */
  order?: number;
}

/**
 * One option of an enum setting. `title` is a strings key of the owner's (a `label` slot). Unlike
 * Kinetic's own, an extension's option has no untranslated `name`.
 */
export interface ApiEnumOption {
  value: string;
  title: string;
}

/**
 * What a setting holds; the control and the validation come from it. A number runs from `min` to
 * `max` on `step` (counted from `min`); `unit: "%"` shows a fraction times 100.
 */
export type ApiSettingKind =
  | { type: "boolean" }
  | { type: "number"; min: number; max: number; step: number; unit?: "%" | "MB" }
  | { type: "enum"; options: readonly ApiEnumOption[] }
  | { type: "string"; maxLength: number };

/**
 * A setting (docs/guide/settings.md). Where it lives: `user` (follows the user, exported),
 * `machine` (this computer only), `project` (project.json, an undoable change) or `project-local`
 * (this computer's view of one project).
 */
export interface ApiSetting {
  /** `<owner>.<section>.<name>`. */
  id: string;
  /** Its section: one of the owner's (`registerSettingsSection`) or Kinetic's (`appearance`...). */
  section: string;
  scope: "user" | "machine" | "project" | "project-local";
  kind: ApiSettingKind;
  /** Must be a value the kind accepts. */
  default: unknown;
  /** A strings key of the owner's (a `label` slot), never text. */
  title: string;
  /** A strings key of the owner's (a `description` slot), only when the control can't say it. */
  description?: string;
  /** More words that find it in Settings search. */
  keywords?: readonly string[];
  /** When a change takes effect; default "live". */
  applies?: "live" | "restart";
  /** How far an agent may change it; default "ask". Declared only for now. */
  agent?: "allowed" | "ask" | "blocked";
}

/**
 * A read-only view of the open project. Its shape is the contract, not the store's. Frozen all
 * the way down (since 0.7.0): changing it throws; change the project with
 * `project.applyOperations`.
 */
export interface ProjectSnapshot {
  readonly name: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly fps: number;
  /** The project's length in frames, as Kinetic works it out (#273): a set length, or where the
      latest clip ends when the length matches the final clip (0 with no clips). */
  readonly durationFrames: number;
  readonly tracks: readonly ApiTrack[];
  readonly assets: readonly ApiAsset[];
  /** Why the project can't be changed, or null: "newer-version", a newer Kinetic saved it. */
  readonly readOnly: "newer-version" | null;
  /**
   * How many changes on screen couldn't be saved to project.json yet (since 0.6.0): a full or
   * read-only disk, a busy file, a missing folder. 0 when all are saved. They are written on the
   * next change or by the command `project.retrySave`.
   */
  readonly unsaved: number;
}

/**
 * What is selected in the open project (since 0.7.0), by id. Frozen; nothing is selected while no
 * project is open, and an id the project no longer holds leaves it.
 * - `clips`: in the order they were added; the last is the primary clip.
 * - `keyframes`: keyframe ids (unique in the whole project).
 * - `track`: the track that has focus, if any.
 * - `focusedValue`: the one value being looked at: the clip and the value's path in it,
 *   `["props", name]`, `["transform", key]` or `["modifiers", modifierId, "props", name]`.
 */
export interface ApiSelection {
  readonly clips: readonly string[];
  readonly keyframes: readonly string[];
  readonly track?: string;
  readonly focusedValue?: { readonly clip: string; readonly path: readonly string[] };
}

/**
 * One edit: a public operation and its payload (docs/generated/operations.md). Internal ones
 * (`replaceDocument`, the undo steps) are refused, and so is `setProjectPref`: an extension
 * stores its project settings with `settings.set`.
 */
export interface ApiOperationCall {
  readonly type: string;
  readonly payload: unknown;
}

/**
 * Why a change was refused (the shape every agent-facing surface gives, docs/guide/ax.md):
 * `code` stable and dotted (`clip.notFound`, `operation.internal`, `project.readOnly`, or a
 * `project.write.…` key when the file or disk refused it); `message` plain English for the
 * extension, not for the user; `field` the payload member at fault; `accepted` what would work;
 * `index` which call of the batch (from 0), when it is about one.
 */
export interface ApiRefusal {
  readonly code: string;
  readonly message: string;
  readonly field?: string;
  readonly accepted?: unknown;
  readonly index?: number;
}

export interface ApiNamed {
  readonly id: string;
  readonly name: string;
}

/**
 * How to check a change: nothing; the frames it can show on (`from` to `to`, both included);
 * the whole project; or read it back (an asset, an audio clip: nothing is drawn).
 */
export type ApiVerify =
  | { readonly kind: "none" }
  | {
      readonly kind: "frames";
      readonly ranges: readonly { readonly from: number; readonly to: number }[];
    }
  | { readonly kind: "project" }
  | { readonly kind: "read" };

/**
 * What a change did (frozen): how many calls ran; the clips, tracks, assets and modifiers it
 * changed (removed ones included) and those it made, by id and name; how to check it; and the
 * validation warnings it added.
 */
export interface ApiChangeResult {
  readonly applied: number;
  readonly changed: readonly ApiNamed[];
  readonly created: readonly ApiNamed[];
  readonly verify: ApiVerify;
  readonly warnings: readonly string[];
}

/**
 * A section of the Inspector (since 0.7.0). Registered only for now: the Inspector that shows the
 * sections, in one list with Kinetic's own, comes with it (M3).
 */
export interface ApiInspectorSection {
  /** Must start with "<owner>." */
  id: string;
  /** From `api.t` (a `title` slot key), or a title `api.words` gave. */
  title: ApiText;
  /**
   * Whether it shows for this selection: a pure function of its two arguments (both frozen), true
   * or false, called often. A throw or anything else counts as false. It may only read: any API
   * call that changes something throws inside it. That guard covers its synchronous run only:
   * work it schedules (a promise, `queueMicrotask`, a timer) still changes things, as the others
   * track, and can loop with the redraw it causes; never schedule work from it. Over 16 ms three
   * calls in a row turns the section off until the app restarts.
   */
  appliesTo(selection: ApiSelection, project: ProjectSnapshot | null): boolean;
  /** Gets the API object it was registered through and the selection it shows. */
  component: FC<{ api: KineticApi; selection: ApiSelection }>;
  /** Lower comes first; default 1000. */
  order?: number;
}

/**
 * The words of a prop or a modifier, as the Inspector shows them (since 0.7.0): `title` always
 * (a built-in's in the current language; a project component's as its code wrote it; else the
 * prop's name), `description` when there is one, and a number's `unit` (a unit word such as
 * "pixels" or "frames", not translated).
 */
export interface ApiWords {
  readonly title: ApiText;
  readonly description?: ApiText;
  readonly unit?: string;
}

/** What a value holds (since 0.7.0): the kinds of `p.*()` (docs/guide/components.md). */
export type ApiPropKind =
  | "text"
  | "number"
  | "int"
  | "color"
  | "boolean"
  | "select"
  | "asset"
  | "list"
  | "object";

/**
 * A prop's definition, as the Inspector draws its field (since 0.7.0): its kind, whether it can
 * be keyframed, its default, its words, the limits its kind has, and for an object its fields
 * (`shape`) and for a list its item (`item`), each with its own words.
 */
export interface ApiPropDef {
  readonly kind: ApiPropKind;
  readonly animatable: boolean;
  readonly default: ApiJson;
  readonly words: ApiWords;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** A select's choices. */
  readonly options?: readonly string[];
  /** A text that may hold line breaks. */
  readonly multiline?: boolean;
  /** An asset's kind. */
  readonly assetKind?: "image" | "font" | "audio";
  readonly item?: ApiPropDef;
  readonly shape?: { readonly [name: string]: ApiPropDef };
}

/**
 * One value of a clip the Inspector shows (since 0.7.0): its definition and its value path, where
 * an edit writes (`["props", name]`, `["modifiers", modifierId, "props", name]`), as in
 * `ApiSelection.focusedValue` and the value operations. An object or a list is one field.
 */
export interface ApiField extends ApiPropDef {
  readonly path: readonly string[];
}

/**
 * A group of a clip's values (since 0.7.0): the clip's content (`id` "component" for a component
 * clip, titled by the component's display name, such as "Rectangle" for `Rect`: read the type from
 * the clip's `component`) or one modifier (`id` the modifier's, titled by its type and
 * described by what it does). `known` is false when Kinetic doesn't know the component or the
 * modifier (or hasn't loaded the project's components yet): it has no fields then.
 */
export interface ApiSection {
  readonly id: string;
  readonly words: ApiWords;
  readonly known: boolean;
  readonly fields: readonly ApiField[];
}

/** What the Inspector shows of a visual clip beyond its shared members (since 0.7.0). */
export interface ApiClipSections {
  /** The clip's content, asked of its source (ADR 0015): one section for a component clip. */
  readonly content: readonly ApiSection[];
  /** One section per modifier, in the clip's order. */
  readonly modifiers: readonly ApiSection[];
}

/**
 * The machine this run is on (ADR 0012), fixed for the session: read once by Kinetic, never
 * guessed from the user agent. Windows, Ubuntu-based and Arch-based systems are equal platforms.
 * - `os`: the operating system.
 * - `install`: `dev` (not packaged), `appimage`, `deb`, `installer` (Windows installer or a
 *   packaged macOS app) or `portable` (a portable Windows build).
 * - `sandbox`: Chromium's sandbox, `off` when the app started with `--no-sandbox` (the AppImage
 *   where the OS blocks the sandbox).
 * Later versions may add facts.
 */
export interface ApiMachineFacts {
  readonly os: "linux" | "windows" | "mac";
  readonly install: "dev" | "appimage" | "deb" | "installer" | "portable";
  readonly sandbox: "on" | "off";
  /** Who places the app's windows (since 0.9.0): the app (Windows, X11), or the system, which
      keeps only their size (Wayland). */
  readonly windowPlace: "app" | "system";
}

/** What a feature gets. Ids it registers must start with "<owner>.", or the call throws. */
export interface KineticApi {
  readonly apiVersion: string;
  readonly owner: string;
  app: {
    /** The machine this run is on (since 0.5.0), frozen. */
    readonly facts: ApiMachineFacts;
    /**
     * The app started with Chromium's sandbox off (`--no-sandbox`, e.g. the AppImage where the
     * OS blocks the sandbox). Fixed for the session.
     * @deprecated Since 0.5.0: read `app.facts.sandbox === "off"`.
     */
    readonly sandboxDisabled: boolean;
  };
  registerPanel(panel: ApiPanel): Unregister;
  registerCommand(command: ApiCommand): Unregister;
  /** Runs any registered command; rejects for an unknown id. The command counts as the user's
      only when the user started what calls this (`applyOperations`). */
  runCommand(id: string): Promise<void>;
  project: {
    /** The open project, or null. The same object until the project changes. */
    get(): ProjectSnapshot | null;
    /**
     * Calls `onChange` when `get()` would return something new (never for playback alone), and
     * when `clipSections` may answer differently (the project's components were loaded, or the
     * language changed).
     */
    subscribe(onChange: () => void): Unregister;
    /**
     * What the Inspector shows of a visual clip (since 0.7.0): its content's and its modifiers'
     * values, each with its definition, words and value path. Null with no project open, for an
     * id no clip has, and for an audio clip. Frozen; the same object until the project, its
     * components or the language change. Words are `api.words`' (a built-in's translated).
     */
    clipSections(clipId: string): ApiClipSections | null;
    /**
     * Changes the project (since 0.7.0): `calls` run in order as one batch, all or nothing, as
     * one write and one Undo step, through the same operations and history as Kinetic's own
     * edits. The history records it as made by `extension:<owner>` and names it by `label`, a
     * strings key of the owner's (a `menu` slot, no placeholders). It is on the user's track
     * (Ctrl+Z) only when the user started it: in one of the owner's commands the user ran (until
     * its promise settles, wherever the user presses meanwhile; never in the
     * synchronous part of a run an agent asked for: after its first await that run is judged as
     * any other edit is, by the owner's open runs and the last press), or
     * right after a click or key press in the owner's own panel, status item or section (the
     * browser's user activation, about 5 s); never from activation, `appliesTo` or a `subscribe`
     * callback. Otherwise it is on the others track. Work the user starts that takes longer (an
     * AI call): have the panel's button run the extension's own command (`runCommand`) and edit
     * from that command; don't keep a command's promise open as a "mode". Resolves with what it
     * did; rejects with an `Error` that is also an `ApiRefusal`, having changed nothing. At most
     * 1000 calls; their payloads must be JSON (they are copied when called). A batch asked
     * before the extension stops still completes; asked after, it rejects.
     */
    applyOperations(
      calls: readonly ApiOperationCall[],
      options: { readonly label: string },
    ): Promise<ApiChangeResult>;
  };
  /** What is selected (since 0.7.0); read only. */
  selection: {
    /** The selection now; the same object until it changes. */
    get(): ApiSelection;
    /** Calls `onChange` after each change (never for an equal selection). */
    subscribe(onChange: () => void): Unregister;
  };
  /** Adds an Inspector section (since 0.7.0). Throws on a bad id, title or member, or an id
      already taken. */
  registerInspectorSection(section: ApiInspectorSection): Unregister;
  /**
   * The words of props and modifiers (since 0.7.0). `path` is the prop's place in its owner's
   * props, one name each, 1 to 16: `["radius"]`, an object's field `["shadow", "color"]`, a list
   * item's field `["points", "item", "x"]`. Throws on a bad path.
   */
  words: {
    /** A prop of a component (built in or the project's own). */
    prop(component: string, path: readonly string[]): ApiWords;
    /** A modifier: its type as the title, what it does as the description. */
    modifier(type: string): ApiWords;
    /** A prop of a modifier. */
    modifierProp(type: string, path: readonly string[]): ApiWords;
  };
  checks: {
    /** Errors, warnings and suggestions across every check source. The same object until they change. */
    counts(): ApiCheckCounts;
    subscribe(onChange: () => void): Unregister;
  };
  /** Shows a toast: `text` from `api.t` (a `toast` slot key). */
  toast(text: ApiText, tone?: ApiTone): void;
  /** Puts plain text on the clipboard; rejects if the app refuses it (e.g. over 1 MB). */
  copyText(text: string): Promise<void>;
  registerCheckSource(source: ApiCheckSource): Unregister;
  registerStatusItem(item: ApiStatusItem): Unregister;
  /** Adds a section to the Settings dialog. Throws on a bad id, title or tab. */
  registerSettingsSection(section: ApiSettingsSection): Unregister;
  /**
   * Adds a setting. Throws on an id not `<owner>.<section>.<name>`, a section neither the owner's
   * nor Kinetic's, a title or description key not the owner's, or a default its kind refuses.
   * Unregistering hides it and keeps its stored value: registered again, it has it back.
   */
  registerSetting(setting: ApiSetting): Unregister;
  settings: {
    /**
     * The value in use (the stored one if valid, else the default) of one of the owner's settings
     * or one of Kinetic's (`kinetic.…`); undefined while it isn't registered. Never changes in
     * place (an object is frozen). Throws for another extension's setting.
     */
    get(id: string): unknown;
    /** Calls `onChange` when `get(id)` would return something new, in a microtask after the
        change (never inside it, so a callback that sets a value again doesn't recurse). Same
        ids as `get`. */
    subscribe(id: string, onChange: () => void): Unregister;
    /**
     * Stores a value of one of the owner's own registered settings; rejects for any other id
     * (Kinetic's included) or a value its kind refuses, storing nothing. A project setting is an
     * undoable change to project.json (Ctrl+Z takes it back), recorded in the history as made by
     * `extension:<owner>`, not by the user; with no project open it rejects.
     */
    set(id: string, value: unknown): Promise<void>;
  };
  /**
   * Adds the owner's text in one language. Keys start with "<owner>." and never replace a key
   * Kinetic or the owner already has. English ("en") comes first: each English entry must pass
   * the copy lint (docs/guide/copy.md), or the call throws listing every finding and registers
   * nothing. Another language (a code like "de" or "pt-BR") may hold only keys the owner has in
   * English, with English's placeholders.
   */
  registerStrings(locale: string, entries: Record<string, ApiStringEntry>): Unregister;
  /**
   * The text of one of the owner's keys in the current language (English when the language lacks
   * it), placeholders filled. Kinetic's own keys under "<owner>." count as the owner's. Throws for
   * any other key.
   */
  t(key: string, values?: Record<string, string | number>): ApiText;
}

/** One feature built on the API. `activate` registers everything it adds; its id is the owner. */
export interface ExtensionModule {
  id: string;
  title: string;
  activate(api: KineticApi): void;
}
