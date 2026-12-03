# Settings: the registry

Every option the user can set is one declaration in the settings registry. The dialog rows, search, reset, [import and export](#import-and-export) and the generated doc ([docs/generated/settings.md](../generated/settings.md): every setting with its scope, type, default, when it applies and its agent access) are made from it. Why: `docs/decisions/0009-settings-registry.md`.

## The files
- `apps/desktop/src/shared/settings/types.ts`: `AnySettingDef`, `SettingKind`, `SectionDef`, `Scope`, `AgentAccess`, `Tab`.
- `apps/desktop/src/shared/settings/define.ts`: `defineSetting`, `schemaOf`, `resolveValue`, `isKind`, `isSettingId`, `agentAccessOf`, `ownerOf`.
- `apps/desktop/src/shared/settings/core.ts`: Kinetic's own sections (`CORE_SECTIONS`) and settings (`CORE_SETTINGS`); `coreSetting(id, kind)` finds one, narrowed to its kind.

All three are in the shared folder: no Node, no Electron, so main, the UI and the CLI read the same declarations.

## Scopes and files
| Scope | Where | Travels with | Use it for |
|---|---|---|---|
| `user` | settings.json in the user data folder | the user (export and import) | taste and workflow: interface size, language, log retention |
| `machine` | machine.json in the user data folder | nothing; never exported | paths and hardware: the editor command |
| `project` | the `prefs` member of project.json | the project folder | what changes the output or travels with the work; written as an undoable operation |
| `project-local` | .kinetic/prefs.json in the project (git-ignored) | nothing | this computer's view of one project |

Each value is read alone. An absent value is the default. A bad value is the default too, `bad` is set, and the stored value stays in the file until the user changes that setting. A setting is never lost.

## The files on disk
- **settings.json** and **machine.json**: `{ "version": 2, "values": { "<setting id>": value } }`, read and written by `apps/desktop/src/main/keyed-file.ts`. Values are stored as they are and checked when read (`resolveValue`). Unknown ids, unknown top-level fields and a newer `version` are kept on every write: a file from a newer Kinetic is read per key, never reset.
- **state.json**: `{ "version": 1, window, recent, lastProject, layout, dismissedCompactHint, safeZonesShowOptional }`, by `apps/desktop/src/main/state.ts` on `apps/desktop/src/shared/state-schema.ts`. Each field is read on its own: a bad one falls back to its own default and its raw value stays in the file until that field is written. Fields it doesn't know are kept.
- Every write is atomic and flushed: a temp file, synced to the disk, then a rename (retried briefly when Windows reports the file busy). A symlinked file is written through to wherever it points, so the link stays (don't point it at a folder other people can write), and a file keeps its mode.
- A leading UTF-8 BOM (some Windows editors save one) is ignored when a file is read.
- A file that isn't valid JSON, or not the right shape, is copied byte for byte to `<name>.bad` (then `.bad.2`, `.bad.3`: an earlier copy is never overwritten) and replaced by defaults, with a notice. A file that can't be read at all gives defaults for the session and is never written. Each kind of problem is its own notice and its own toast, never glued into one: "Settings were damaged and reset to defaults; a copy was kept", "Settings couldn't be read; using defaults until restart" (the cause, such as "permission denied", goes to the diagnostics log), or one notice for every core setting with a bad value ("Some settings had unusable values and use their defaults"), whose ids go to the diagnostics log (not Output). Notices travel as strings keys (`apps/desktop/src/shared/notices.ts`, `noticeText`), never as text.
- `SettingsStores.load` in `apps/desktop/src/main/settings.ts` runs the migration, loads the three files and lists the bad ids.

## The v1 migration
Kinetic 0.7 and earlier kept everything in one v1 settings.json. On the first start of a newer build, `apps/desktop/src/main/settings-migrate.ts` moves each key to its new home, once:

| v1 key | New home |
|---|---|
| `uiScale` | user `kinetic.appearance.uiScale` |
| `userPresets` | user `kinetic.layout.presets` |
| `editorCommand` | machine `kinetic.editing.editorCommand` |
| `window`, `recent`, `lastProject`, `layout`, `dismissedCompactHint`, `safeZonesShowOptional` | state, same name |
| anything else | user values, under its own name (kept, unused) |

Values move as they are; a bad one falls back alone when read. The original is kept byte for byte as settings.v1.json. Writes go in a fixed order, settings.json last by an atomic rename, so a crash part way leaves the v1 file in place and the next start migrates again, with the same result. If the migration can't write at all, the session runs on the migrated values in memory and the files stay as they were. **A downgrade and back keeps everything** (owner decision, 2026-12-02). Kinetic 0.6 or 0.7 sets a v2 settings.json aside as settings.json.bad and writes a v1 file of its defaults plus what that session changed; it never reads machine.json or state.json. The next upgrade then:
- never overwrites a backup: the new v1 file is kept as settings.v1.2.json (then .3, …), byte for byte; a backup with the same bytes already there is enough;
- starts user values from the newest settings.json.bad* that is a v2 (or later) file, so v2-only values come back, and starts machine and state values from the files 0.6 left alone;
- puts each v1 value on top only where it differs from the default 0.6 or 0.7 writes (0.7 also writes `safeZonesShowOptional: true`): what the old app changed wins, being the most recent, and its plain defaults never clobber newer values;
- merges recent projects (0.6's order first, then the newer ones not already in it, at most 10); `lastProject` is 0.6's if it has one;
- keeps unknown ids, extra fields and the newer version of both;
- if 0.6 quit without writing a settings.json at all, puts the set-aside v2 file back as it was;
- then retires every set-aside v2 file it has used: renamed byte for byte to settings.v2.json (then settings.v2.2.json, …, never over another), so 0.6 can't overwrite it and it is never restored again. A later reset (deleting settings.json, or a corrupt file reset with a notice) stays a reset. Retiring is best effort: if it fails (a busy file on Windows, a folder in the way), the start goes on normally, the failure goes to the diagnostics log, and the next start tries again.

Known limits: a value deliberately set back to its default in 0.6 looks the same as one never touched, so the newer value comes back; and a project removed from recent in 0.6 comes back if the newer build still lists it. Both follow from keeping everything without a record of changes.

The test with a real 0.6 file is `apps/desktop/test/unit/settings-migrate.test.ts`.

## The bridge
The page reads and writes the files through `window.kinetic` (`apps/desktop/src/shared/bridge.ts`); main handles each call in `apps/desktop/src/main/ipc.ts` through `SettingsService` (`apps/desktop/src/main/settings.ts`).
- `settings.all()` gives every stored value of settings.json and machine.json, as stored: bad values, unknown ids and bare v1 keys included. Read each through `resolveValue(def, values[id], Object.hasOwn(values, id))`.
- `settings.set(scope, id, value)` stores the value exactly as given, never a snapped or default one. Main checks it first and rejects with the reason, storing nothing: a core id must be in its own scope and pass `schemaOf` (a check's message is its strings key, such as `settings.editing.editorCommand.fileMissing`); an id starting `kinetic.` that isn't core is refused; any other id must be `<owner>.<section>.<name>` and its value plain JSON of at most 64 KiB. Ids already stored under another shape (a bare v1 key such as `futureThing`) are kept, never written.
- Caps: a setting id is at most 200 characters; every value is plain JSON (it comes back from JSON unchanged: no undefined, NaN, Date or BigInt anywhere in it), checked before its schema, of at most 1 MiB for a core setting (room for 50 layout presets) and 64 KiB for any other; a `state.update` patch is plain JSON of at most 1 MiB. A refused value never reaches the file, so it can't use up the once-a-session save-failed notice.
- `settings.reset(scope, id)` removes the stored value, so the default applies.
- `settings.onChanged(cb)` hears each accepted `set` or `reset` (scope and id), once; a write that fails announces nothing.
- `settings.notice()` and `settings.onNotice(cb)` hand out the notices, one toast each.
- `state.get()` and `state.update(patch)` read and write state.json; a patch may hold only known fields (not `version`), each checked.
- `settings.exportTo()`, `settings.importFrom()` and `settings.restore(previous)`: settings import and export (below).
- `strings.locales()` and `strings.load(code)` read this build's language files ([strings.md](strings.md#adding-a-language)).
- Every write (`set`, `reset`, `state.update`) is only for the app's own window.

## In the window: the settings runtime
The page reads and writes settings only through `apps/desktop/src/ui/settings/registry.ts`, never the bridge directly (the Dock and the Settings dialog move to it with the dialog work).
- `loadSettings()` runs once in `apps/desktop/src/ui/main.tsx`, before the first render: the first frame already uses the stored values. It never rejects, so the window always renders: if the bridge fails, or main hasn't answered within 3 s (`LOAD_WAIT_MS`), it resolves with the defaults in use, logs why to the diagnostics log, and applies the values when they arrive. After each change main announces, it reads every value again; a value equal to the one it had keeps its object.
- `getValue(id)` is the value in use (`resolveValue`: the stored one if valid, else the default), the same object until that setting changes; undefined for an id not registered. `useSetting<T>(id)` (`apps/desktop/src/ui/settings/use-setting.ts`) is the same in a component, kept current.
- `isChanged(id)`: the value in use differs from the default. `isBad(id)`: a stored value the setting can't use, so the default is in use (not a change).
- `setValue(id, value)` checks plain JSON (`isPlainJson` in `packages/project/src/plain-json.ts`, the same rule main applies: no undefined, NaN, Infinity or -0, no Date or class instance, no cycle), then `schemaOf` (a check's message is its strings key), and rejects without calling main when either fails. Then it routes by scope: user and machine to `settings.set`, project-local to `project.setLocalPref`, project as a `setProjectPref` operation through the history (below). With no project open both project scopes read their defaults and a write rejects with "no project open". The new value is in use at once; a read of every value that lands meanwhile keeps it; if main refuses or can't save it, the old value is back when the promise rejects. `resetValue(id)` does the same with `settings.reset`.
- A failed save is announced by main's own notice (`settings.notice.saveFailed`), once a session; `setValue` itself shows nothing.
- `storedValue(id)` is the value as stored, usable or not (undefined when none is); only for a reader that must tell the two apart, never to write back.
- `registerSetting(def)` and `registerSettingsSection(def)` add one at run time (an extension does it through the extension API, [below](#from-an-extension)); both throw on an id already registered, and `registerSetting` checks the declaration with `defineSetting`. Each returns its unregister function: it hides the setting and **keeps its stored value**, so registering it again gives the value back. `listSettings()` and `listSections(tab?)` (by `order`) list them; `subscribeSettings(fn)` hears any change.

**The language:** `kinetic.appearance.language` (user, `applies: "restart"`) lists only English in `CORE_SETTINGS`; `coreSettings(codes)` (`apps/desktop/src/shared/settings/core.ts`) gives the declarations with this build's languages, a new declaration, never a change to `CORE_SETTINGS`. Main lists the language files at start and loads and checks settings against that list, so `settings.set` accepts a language this build has a file for. The page puts the same list on its registered declaration (`setLanguageOptions`). A stored language code whose file is gone is not a bad value to main (no "unusable values" toast); the page uses English, shows its own notice and keeps the setting ([strings.md](strings.md#adding-a-language)).

**Read when used:** main reads the Output retention settings (`kinetic.output.runsKept`, `kinetic.output.runSizeMb`) when a run starts (`outputLimits`), so a change applies from the next launch; both declare `applies: "restart"`, so the dialog shows its restart badge. The report viewer's two checkboxes are `kinetic.output.reportIncludeOutput` and `kinetic.output.reportIncludeSystem`.

## Project prefs, Undo and Redo
A project setting lives in the `prefs` member of project.json ([project format](project-format.md)). Changing it is an operation (hard rules 2 and 3), so Ctrl+Z takes it back.
- **The page:** `setValue` and `resetValue` of a project setting run `applyOp({ type: "setProjectPref", payload: { id, value? } }, "you")` from `apps/desktop/src/ui/history.ts`. The new value is in use at once and put back if main refuses. Project values come with each project payload (`ProjectPayload.prefs`, read by `apps/desktop/src/ui/project.ts` into `setProjectValues`), so a hand edit of project.json shows after the watcher's reload. Main numbers its own writes to project.json per open project: each `applyOperation` answer carries its `write`, and each payload the count of writes that had finished before its files were read (`ProjectPayload.writes`). A payload read before the newest answered write (a reload that read the file just before an Undo, delivered after it) is older than what the page shows, so its prefs are not used (`readBeforeLatestWrite` in `apps/desktop/src/ui/history.ts`); every write asks the session for a reload, so one read after it follows even if the file watcher misses the event, and a reload that fails then is tried once more (if that fails too, the next change to the files reloads). An answer that arrives after another project opened is not counted or shown, and a change asked for while an earlier open of the project was current is refused as "no project" rather than written outside any history.
- **The history:** `applyOp`, `undo`, `redo`, `canUndo`, `canRedo`, `clearHistory`, `subscribeHistory`. Main answers each change with the call that undoes it; Undo runs that call through the same write, and its own answer is what Redo runs. So Undo after a hand edit of the same pref sets the value from before Kinetic's change (it never puts back an old copy of the file), and Redo then takes back exactly what Undo did. Changes run one at a time. A refused change shows one error toast and adds nothing; a refused Undo or Redo stays, so it can be tried again. The history is cleared when a project opens or closes and is not kept across a relaunch.
- **The write:** `applyProjectOperation` in `apps/desktop/src/main/project-write.ts` (bridge `project.applyOperation`, one at a time). It reads project.json fresh, refuses a file with errors (invalid JSON, bytes that aren't UTF-8, a failing schema; a clip naming the project's own component is left to the render worker), runs `applyOperationToText` (only the changed pref's bytes change), and writes a temp file, flushed. Just before the rename it reads the file again: if another program saved it meanwhile, the operation runs again on the new text, up to 3 times, then the change is refused, so an edit another program saved before that last read is never written over. One saved in the instant between that read and the rename can still be lost: no portable file lock closes that gap. The rename is retried while Windows reports the file busy; a symlinked project.json is written through to its target and the file keeps its mode; a read-only file is refused. Calls on one file run one at a time (each with its own temp file), so two at once both land. Main checks the call that would undo the change as it checks any change (`checkScopedWrite`: a core setting's schema), and refuses the change as "can't be undone" if that check would fail.
- **Refusals** travel as a `ProjectWriteProblem` key (`apps/desktop/src/shared/project-write.ts`) and show as one error toast, what failed then what to do; the English cause goes to Output and the diagnostics log. A change whose undo would be refused (a hand-written value Kinetic can't write back) names the pref and says to fix it in project.json; there is no "can't be undone" confirmation. A `prefs` that isn't an object refuses every write with its own message.

## Project-local prefs
<project>/.kinetic/prefs.json, in the format of settings.json, read and written by `apps/desktop/src/main/project-local.ts` (bridge `project.localPrefs`, `project.setLocalPref`, checked as `settings.set` checks a write). Not undoable and not shared: the first write makes `.kinetic` and .kinetic/.gitignore containing `*`, so the folder never reaches git whatever the project's own ignore file says (a `.gitignore` already there is left alone). Opening a project creates, moves and changes nothing: a damaged prefs.json stays where it is (the user may be editing it) and an unreadable one too, each with one toast ("This project's local settings file is damaged; using defaults", "This project's local settings couldn't be read; using defaults"), and defaults are in use. While the file isn't usable no write pretends to succeed: each write reads it again first (so a fixed file just works, and the page gets its values back: `setLocalPref` answers with every value now stored) and otherwise rejects. Writes run one at a time, in the order asked (folder check, re-read and write together), so several at once all land and each reports what was saved; a project opened again waits for the last write to its folder, found by the folder's real path, so opening it through a symlinked path waits too. A .kinetic folder or prefs.json file that is a link, or a .kinetic that is a file, is never written through: a shared project can't make Kinetic write outside its folder. A refused write rejects with a strings key as its message (`project.local.unreadable`, `project.local.notFolder`, `project.local.failed`; `projectWriteProblemOf` in `apps/desktop/src/shared/project-write.ts` turns it into the error toast's problem); the cause goes to the diagnostics log.

## Import and export
Export Settings… and Import Settings… (palette commands only, Ctrl+K: user-level items stay out of the File menu, next to project items; the Settings dialog's ⋯ menu will hold them too; commands `app.settings.export` and `app.settings.import`, page side in `apps/desktop/src/ui/settings/transfer.ts`) move the user's settings to another computer, Windows or Linux, and double as a backup. Main does the work in `apps/desktop/src/main/settings-transfer.ts`; the shared types and the problem keys are in `apps/desktop/src/shared/settings-transfer.ts`.
- **The file:** `{ "kind": "kinetic-settings", "version": 1, "app": "<app version>", "values": { … } }`, UTF-8, LF, ids sorted, default name kinetic-settings.json in Documents. It holds every stored user value that differs from its default: Kinetic's own user settings in use, extension ids, and bare keys an older Kinetic left (`futureThing`). Machine settings (the editor command), state, project prefs and project-local values are never written, nor is a stored value its setting can't use.
- **Export** asks where to save; the dialog asks before replacing a file (on Linux too: `showOverwriteConfirmation`). The file is written atomically (temp file, flushed, renamed), so an old file there is replaced whole or kept whole. An export is always importable: if the pretty-printed file would be over 1 MiB it is written compact, on one line, and if even that is over 1 MiB (huge layout presets) the export is refused with its own error toast. A 0.6 name with a new home (`recent`, `lastProject`) is never exported.
- **Reading the file to import:** it is opened without waiting (a FIFO never blocks) and checked on the open handle before any read: a regular file (a link to one is followed) of at most 1 MiB. A folder, a device such as /dev/zero or a FIFO is "not a settings file"; a bigger file is "too large". The bytes must be UTF-8; a leading BOM and CRLF line ends are fine. Then it must be JSON with `kind` `"kinetic-settings"`, an integer `version` of 1 or more (a newer one is read id by id) and a `values` object of at most 1000 ids; anything else changes nothing and shows one error toast. The id cap keeps a crafted file from bloating settings.json or flooding the page and Output.
- **Each id on its own** (`checkScopedWrite` in user scope, as a write from the page): a core user setting whose value passes its schema is applied (a well-formed language code too, even without its file here, as main loads it); a machine setting is skipped ("set on each computer"), a project or project-local one too ("kept in each project"); an unknown `kinetic.` id is skipped ("not a setting in this version of Kinetic"); another `<owner>.<section>.<name>` id is kept, stored for an extension that may be installed later; a bare key is kept, unless it is a 0.6 name that has a new home (`editorCommand`, `uiScale`, `recent`…: skipped). Anything else (`__proto__`, `constructor`, malformed ids, ids over 200 characters) is skipped as "not a setting id"; a value nested deeper than 100 levels, over its size cap or not plain JSON is skipped with its reason. Skipped ids keep their current value.
- **The write:** only ids in the file change, all in one atomic write of settings.json (unknown ids, fields and a newer version kept); if it fails nothing changes. The values from before are read inside the file's write queue, after any write still in flight, so they are what the file really held. Main announces the import once (`settings:changed` with no id), and the page reads everything again once: a burst of changes costs one read in flight and at most one more after it.
- **After import:** one toast. "Settings imported" (or "Some settings imported; Output lists the skipped ones") with **Undo**, or a warning when nothing could be used. Output gets a line for each skipped id with its reason, and for each kept id no installed extension declares ("for an extension that isn't installed", or "from an older Kinetic" for a bare key), English, at most 20 lines per import, then "…and N more". Ids are cut at 80 characters and control characters escaped.
- **Undo** is the toast's own action, not Ctrl+Z (the history is for project changes): `settings.restore` puts back what the import changed, a stored bad value as it was and an id that was absent removed, but only where the setting still holds the imported value. A setting changed or reset since keeps its newer value; Output lists it and the toast says "Import undone, except settings you changed since". So two imports undone in either order each take back only their own change. Main accepts only a `previous` list it handed out (one of the last 20 imports), once, so the page can't write values through it; after a restart there is nothing to undo.

## From an extension
An extension declares and uses settings only through `kineticApi` (0.4.0; host `apps/desktop/src/ui/extension-api/host.ts`, contract `apps/desktop/test/contract/settings.contract.test.ts`):
```ts
api.registerStrings("en", {
  "acme.look.title": { text: "Acme", slot: "title", note: "Settings section of the Acme extension." },
  "acme.look.size.title": { text: "Badge Size", slot: "label", note: "Settings row label: how big Acme's badge is." },
});
api.registerSettingsSection({ id: "acme.look", title: "acme.look.title", tab: "app" });
api.registerSetting({
  id: "acme.look.size",           // <owner>.<section>.<name>
  section: "acme.look",           // its own section, or one of Kinetic's ("appearance")
  scope: "user",
  kind: { type: "number", min: 1, max: 4, step: 1 },
  default: 2,
  title: "acme.look.size.title",  // its own strings key, registered first
});
const size = api.settings.get("acme.look.size");
```
- **What is checked:** every id starts with `<owner>.` (a setting's is `<owner>.<section>.<name>`, a section's `<owner>.<name>`); the section is the owner's own or one of Kinetic's (`CORE_SECTIONS`); `title`, `description` and each enum option's `title` are the owner's strings keys with English text; the kind is `boolean`, `number`, `enum` or `string` (no `json`: an extension's values are plain values); an enum option has a `title` key, never an untranslated `name`; the default passes its kind (`defineSetting`). Only the fields the API names are read: a `check` or anything else a script passes is left out. A section without `order` comes after Kinetic's own (1000).
- **Reading:** `api.settings.get(id)` gives the value in use of the owner's own settings and Kinetic's (`kinetic.…`), never another extension's (it throws), and never a Kinetic setting with `agent: "blocked"` (the editor command) unless its declaration says `extensions: "read"`. An object (a layout preset list) comes back as a frozen copy, the same until the value changes, so an extension can't change it in place. `api.settings.subscribe(id, onChange)` calls back when that value changes.
- **Writing:** `api.settings.set(id, value)` takes only the owner's own registered settings; Kinetic's and another extension's ids reject, writing nothing. The value goes through `setValue`, so it is checked and routed by scope as any write: a `project` setting is a `setProjectPref` operation that Ctrl+Z takes back.
- **Limits:** an owner has at most 200 settings and 50 sections, and an enum option's value at most 200 characters (`EXTENSION_LIMITS` in the host).
- **In the dialog:** an extension's setting holds keys, not words, so the Settings dialog (Task 16) must (1) leave out every setting for which `settingHasText(def)` (host) is false: its title, description or an option title has no text, say because the extension's strings were taken away; and (2) show each title, description and option title through `extensionText(key)` (host), which gives the text of an extension's or Kinetic's key in the current language, or undefined when it is gone. It never shows a key or an extension's raw value as a label.
- **Turning off:** unregistering (or the extension being turned off) hides the setting and its section and keeps the stored value; registered again, the value is back. Main stores any `<owner>.<section>.<name>` id it is given, so values of an extension that isn't installed stay in settings.json, and export and import carry them.

## Settings or state?
A setting is something the user chooses and might want back: it has a row, a reset and (in user scope) an export. State is what the app remembers on its own: window bounds, recent projects, the dock layout, dismissed hints. State has no row and no reset. If the user never decides it, it is state.

## A declaration
```ts
defineSetting<number>({
  id: "kinetic.appearance.uiScale",   // <owner>.<section>.<name>
  section: "appearance",              // a section id
  scope: "user",
  kind: { type: "number", min: 0.8, max: 2, step: 0.01, unit: "%" }, // any whole percent
  default: 1,
  title: "settings.appearance.uiScale.title", // a strings key, never text
  applies: "live",                    // or "restart"
  agent: "allowed",                   // "allowed" | "ask" | "blocked"; omitted means "ask"
  since: "0.7.0",
});
```
- **id:** `<owner>.<section>.<name>`, owner in lower case (`kinetic`, or an extension's owner id). `defineSetting` throws on any other shape.
- **kind:** what it holds, as data: `boolean`, `number` (min, max, step counted from min, optional unit `%` or `MB`; `defineSetting` refuses a step that isn't above 0, min above max and a max that isn't on a step; `resolveValue` snaps a value exactly onto its step; a `%` value is a fraction shown ×100, so `uiScale` 1.25 shows as 125%), `enum` (options, each with a `title` key, or a `name` shown as is when the word is the same in every language: each language's own name, from `languageOptions`), `string` (maxLength) or `json` (needs `schema`; it has no control and shows nowhere in the dialog). The control and the validation come from it.
- **default:** must pass the kind and the check, or `defineSetting` throws.
- **title, description, option titles:** strings keys (an option's `name` is not) in `apps/desktop/src/shared/strings/en.ts` (docs/guide/strings.md). A title is a `label` key in Title Case; a description is a `description` key, and often there is none (copy.md: no hint when the control is clear).
- **check:** returns a strings key for the error line when a value is wrong, or `undefined`. It only ever gets a value its kind already accepted: never call `check` directly; use `resolveValue`. Write the key as a `message:` value (`const FILE_MISSING = { message: "…" }`) so the key-usage check sees it.
- **Types:** `AnySettingDef` is a union keyed by kind (`BooleanSetting`, `NumberSetting`, `EnumSetting`, `StringSetting`, `JsonSetting`). `def.kind.type` alone doesn't narrow `def`; `isKind(def, "number")` does, and gives the typed `default` and `check`. A `json` setting has no `check`: it refines in its `schema`, which should be loose (`z.looseObject`) so fields a newer build adds survive a write-back.
- **agent:** declared only for now. Nothing enforces or shows it yet; the [generated doc](../generated/settings.md) lists it.

## How to add a setting
1. Pick the scope with the table above, and the section (`CORE_SECTIONS`).
2. Add its strings keys: the title (`label` slot), a description only if the control can't carry it, and any check message (`errorFix` slot).
3. Declare it with `defineSetting` in `CORE_SETTINGS`.
4. Test the default, that an invalid value is rejected (`resolveValue` gives the default and `bad`), and the check.
5. Run `npm run docs:gen`: the [generated settings doc](../generated/settings.md) gets its row (`scripts/docs/generate.ts`; `npm run docs:check` fails until you do).

Never add a field to a schema or a section to the dialog by hand.
