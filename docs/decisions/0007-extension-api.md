# 0007: The extension API, the Output panel and the agreed roadmap

Status: accepted (2026-12-01).

## Context
Milestone 3 (editing) adds the Timeline and the Inspector. We want new features to be able to live behind a small, stable door instead of reaching into the store, layout and registries. That keeps them swappable, testable and safe for agents to write. Along the way two things came up: command failures need a better home than toasts, and the roadmap order needed settling.

## Decision
**The API.** `kineticApi` is one file: `apps/desktop/src/ui/extension-api/index.ts` (types and a version constant, importing only React types). The host is `apps/desktop/src/ui/extension-api/host.ts`. Members:
- `registerPanel`, `registerCommand`, `runCommand`
- `project.get` and `project.subscribe` (a read-only snapshot)
- `checks.counts` and `checks.subscribe`
- `toast`, `copyText`
- `registerCheckSource`, `registerStatusItem`
- `ExtensionModule` and `activateExtensions` (how an extension is switched on)

Every id an extension registers must start with `<owner>.`, or the call throws. Built-in features use the same registries, with no side doors. The Live Checks sources and the status count are the first two. The first in-tree extension is `apps/desktop/src/ui/extensions/check-count/`.

**Names.** The UI says "Live Checks" (owner decision). The code and the API say "checks". `packages/project` and the CLI still say "problem"; that is the same idea under an older name.

**Versioning.** `KINETIC_API_VERSION` follows semver. While it is 0.x, any minor may break. 1.0 comes once two features have lived behind the API through one milestone unchanged. The surface is the normalized text of `index.ts` (comments and formatting excluded), committed as `apps/desktop/test/contract/api-surface.snap.txt`. The contract suite compares it with the file at the last `v*` tag, and a change needs a higher version.

**Contract tests.** Every public member has a `describe("api.<member>")` in `apps/desktop/test/contract/`. `surface.contract.test.ts` enforces that. A change that breaks one bumps the version or is not allowed.

**Arch rules.** `extensions-use-only-the-public-api` (an extension may import only its own folder, the API file, the kit, the icons and React) and `extension-api-imports-nothing-from-the-app`.

**Output panel.** Command failures go to the Output panel (events) plus the diagnostics logs. They are not toasts, and they are not Live Checks (state).
- Output holds only the user's code and project errors and events. App issues go to diagnostics plus one quiet "internal error" toast.
- A `ProjectError` marker survives IPC, so main can say "this is the user's".
- The log is per run (one app launch), saved as JSON lines in `<diagnostics dir>/output/run-*.jsonl`. Agents read `<diagnostics dir>/output/latest.jsonl`. The last 10 runs are kept, with a 2 MB cap per run. Where the diagnostics folder is: [diagnostics guide](../guide/diagnostics.md).
- Crash reports include the last 50 entries, with an "Include output log" checkbox. They name the OS in words and have an "Include system info" checkbox, so system info is the user's choice when copying.
- The status item reads "N new errors".

**Test hooks.** The `window.__kinetic*` test handles exist only with test hooks on. The test driver turns them on, or set `KINETIC_TEST_HOOKS=1`.

**Next doors.**
- `applyOperations`, arriving with the M3 operations. Then the M3 Inspector is built through the API.
- `api.log(...)`, so extensions can write to Output.
- An MCP `get_output` tool that reads the run log (after M3).
- Agent-facing contributions are data or headless code; page code only shows and starts ([ADR 0017](0017-agent-tool-registry.md)).

**No plugin format yet.** No manifest, install flow, sandbox or version ranges until both hold: (a) the API is 1.0; (b) there are two real outside candidates (for example puppet #2 plus a component pack).

**Where extensions live.** For now in this repo, under `apps/desktop/src/ui/extensions/`, where the arch rule gives the same isolation a separate repo would. A separate plugin-library repo comes later, once all three hold: the API is 1.0, a plugin format and manifest exist, and there are plugins with their own release cadence or for other users.

**Roadmap (agreed order).**
1. This PR (extension API and fixes).
2. Packaging. Every release ships Windows and Linux. The Linux builds are checked on Arch-based Linux and Ubuntu 22.04 and 24.04. Windows and Ubuntu are first-class targets. Linux targets are named by distro family, not by device.
3. The drag-and-dock redesign (owner-approved prototype round 4, in `spikes/dock-option-a/`, with per-panel minimum sizes and the safe-zones port).
4. M3.
5. The MCP server, right after M3.
6. M4.

Items 2 and 3 are their own PRs, both before M3.

## Update 2026-12-01 (final review fixes, same PR)
- **Badges.** The status bar's check count and Output's "N new errors" are now badges (an icon and a count, in fixed slots). The words moved to the tooltip, the button's label and a polite live region. The "reads 'N new errors'" line above describes the first version.
- **Versioning wording.** Renames inside this PR kept `0.1.0`, because nothing outside the repo used the API yet. The rule now reads: once released, every change to `index.ts` bumps the version. The owner may still choose to bump to `0.2.0` for this PR.
- **Test hooks.** `KINETIC_TEST_HOOKS=1` now works only in an unpackaged build.
- **Panels keep their scroll.** The panel host keeps every scroller's position across tab switches, so no panel or extension has to (`layout/keep-scroll.ts`). Dockview's `renderer: "always"` was tried and rejected: it moves panel content out of the group element, which breaks the slide animation and the drag hit-testing.
- **More next doors (before 1.0).** A public way for an extension's command to mark an error as the user's (today only Kinetic's own `ProjectError` reaches Output; diagnostics now record the command's owner). `ExtensionModule.activate` returning `void | Promise<void>` (the host already accepts a promise). Parked from the task reviews: owner-prefix nesting, character vs byte clipboard limits, and validation of optional check fields.

## Open questions (for the owner)
- **Panel trust:** are extension panels trusted, in the page, or sandboxed in a frame?
- **Who extensions are for:** you and your agents, or strangers?
- **Pinning:** is an extension pinned per project, or installed per user?

## Consequences
- A feature written against the API cannot break when the store or layout changes, and the contract suite shows when the API itself changed.
- The API grows only when a real feature needs a door, so some doors (`applyOperations`, `api.log`) stay shut for now.
- Resilience is not done yet: idea #16 (wrap every extension callback, a circuit breaker, a safe mode) is not built yet. Hardware and storage robustness is idea #17. M3 autosave must be atomic (write a temp file, then rename). A minimal hardware probe arrives with the M4 export dialog.
- Until the plugin conditions hold, "extension" means in-tree code behind the API, not something a user installs.

## Update 2026-12-01 (ui-drift-guard): versioning is enforced
- The contract suite now fails when `index.ts` changes without a version bump: the snapshot must match (`npm run api:snapshot` rewrites it), and a surface change since the last `v*` tag needs a higher `KINETIC_API_VERSION`.
- 0.1.0 shipped in v0.4.0, so the open "bump to 0.2.0 for this PR's renames" question is closed. Any change from now on bumps.
- Gap: the kit and icons are importable by extensions but are not part of the versioned surface yet.

## Update 2026-12-03 (settings-strings): kineticApi 0.4.0, settings and strings
- **New members:** `registerSettingsSection`, `registerSetting`, `settings.get`, `settings.subscribe`, `settings.set`, `registerStrings`, `t`; types `ApiText`, `ApiSlot`, `ApiStringEntry`, `ApiSetting`, `ApiSettingKind`, `ApiEnumOption`, `ApiSettingsSection` (ADR 0009 for the registry; guides: settings.md and strings.md, "From an extension").
- **Breaking (allowed in 0.x):** `toast`, `ApiPanel.title` and `ApiCommand.title` take `ApiText`, which only `api.t` returns, so an extension's words are registered, linted and translatable.
- **The owner prefix on every path.** Setting, section and string key ids must start with `<owner>.`; titles and descriptions must be the owner's keys; `settings.set` takes only the owner's ids (never Kinetic's); `settings.get` and `subscribe` read the owner's and Kinetic's, never another extension's; `t` reads only the owner's keys (Kinetic's own keys under the owner prefix count: in-tree extensions keep their text in the core strings file). A string key never replaces one Kinetic or the owner already has.
- **Read once.** Every register call reads each field it checks once and registers that value (a copy), so a getter can't pass the owner check and then name another owner's id. This also closed the gap for `registerPanel`, `registerCommand`, `registerCheckSource` and `registerStatusItem`, which read the id again after checking it.
- **The owner id** is lower case, letters, digits and dashes, and never `kinetic`; an extension with another id fails to start. The two in-tree owners became `check-count` and `sandbox-status` (they were `checkCount` and `sandboxStatus`; a setting id's owner is lower case).
- **Undo:** a project-scope extension setting is a `setProjectPref` operation, undone with Ctrl+Z (hard rule 3).
- **Turning off** keeps values: an unregistered setting is hidden and its stored value stays; registered again, it is back.
- **Start order:** extensions now start after the settings and the language load, before the first render, so titles read with `api.t` at registration are in the chosen language.
- **Not done:** no untranslated enum option `name` for extensions; no `json` kind; no setting `check` (an extension can't run code in Kinetic's validation). Agent access is declared, not enforced (as for core settings). `ExtensionModule.title` is still plain text, used only in the "didn't start" toast, which the strings sweep moves to a key.

## Update 2026-12-03 (settings-strings, Task 14 security review)
- **A callback can't break Kinetic.** The settings, checks and history registries call listeners through `notifyAll` (`apps/desktop/src/ui/listeners.ts`): one that throws is reported once to the diagnostics log and the rest still run. A settings write sets its pending value inside its `try`, so a failure there puts the old value back. The host also wraps every `subscribe` callback an extension passes (settings, project, checks).
- **Reserved owners.** An extension may not take any namespace Kinetic uses (`reservedOwners`): a fixed list (`kinetic`, `app`, `file`, `edit`, `view`, `window`, `layout`, `help`, `playback`, `output`, `checks`, `settings`, `test`) plus the prefixes of Kinetic's strings keys (except the built-in extensions' own), settings sections and ids, commands, panels, status items and check sources at the time it starts. One id runs once at a time.
- **Core first.** Kinetic's project and playback commands, its check sources and the Output status item register before any extension (`apps/desktop/src/ui/shell/core.ts`). A key Kinetic holds fails for the extension; a key a built-in command binds later takes it from the extension's command (`registerExtensionCommand`), so the shell always starts.
- **Commands.** Only the named fields are copied; the Edit category is Kinetic's own (Undo and Redo of the user's work), decided now and checked at run time.
- **A failed start can't stop the window.** Activation never throws (a hostile error or title gives fixed words), the toast is fixed words with the name, the reason goes to Output, and `main.tsx` renders in a `finally`.
- **Text checked at run time.** Toasts and panel and command titles must be text the owner's `api.t` returned. Only the test hooks' API object is exempt. The check guards against accidental literals and keeps the wording reviewed (the lint's `no-words` rule refuses an entry that is only placeholders, such as `{msg}`, which would pass any text through); it is not a security boundary, since a panel is the extension's own component and can render anything.
- **Reads.** Kinetic settings with `agent: "blocked"` are hidden from extensions unless a declaration opts in (`extensions: "read"`).
- **Limits** per owner: 200 settings, 50 sections, 2000 strings per language, 1000 characters per text and note, 200 per enum value.
- **For the Settings dialog:** `extensionText` and `settingHasText` resolve an extension's titles and hide a setting whose strings are gone.

## Update 2026-12-06 (M3 Task 30): editing through the API, still 0.6.0
- **New members:** `project.applyOperations`, `selection.get`, `selection.subscribe`, `registerInspectorSection`, `words.prop`, `words.modifier`, `words.modifierProp`; `ProjectSnapshot` tracks gain `clips` (timing, words, props with their keys, transform, modifiers) and `locked`, `hidden`, `muted`, and the whole snapshot is frozen. Guide: app-shell.md, Extension API, Editing.
- **Version.** 0.6.0 (`project.unsaved`, Task 20) has not shipped: the last release tag holds 0.5.0. The rule is "once released, bumped on every change", and the contract suite asks for a version higher than the last tag's, so these additions join 0.6.0 instead of taking 0.7.0. The next release ships them together.
- **Edits are operations only (#16 item 4).** One batch through the one history, as `extension:<owner>`. Its track follows the owner's rule that extension actions *you* start are yours (spec §4.3, two tracks); an extension acting on its own is not you (Task 30 review, I3). The host decides when the batch is asked (`apps/desktop/src/ui/extension-host/user-action.ts`): your track only while one of the owner's own commands the user ran is running (until its promise settles; one it runs itself through `api.runCommand` outside such an action doesn't count), or while the page has transient user activation and the last trusted pointer or key press landed in the owner's own UI (its panels, status items and Inspector sections, whose host roots name the id they were registered under: `data-panel-host`, `data-status-slot`, `data-inspector-section`). Never inside a host callback (activation, `appliesTo`, a `subscribe` callback, a check source's `get`). Otherwise the others track, so Ctrl+Z never takes back, and a background edit never ends the redo of, a change the user didn't make. The history stores the host's decision on the entry (`BatchOptions.track`). Known gap: a background edit during the user's own click in that extension's panel counts as theirs; the page can't tell them apart. It answers the shared `ChangeResult` or rejects with the shared `Refusal` (ax.md), as `kinetic apply` does. Unreachable: every internal operation (`replaceDocument`, the undo steps: `publicOperationTypes`, and main's own check of the calls it handed out) and `setProjectPref` (project settings go through `settings.set`).
- **Read only, frozen.** The project snapshot and the selection are copies, frozen all the way down, so an extension can't change the store by changing what it read. There is no `selection.set` (design §12 lists only `get` and `subscribe`).
- **Inspector sections register only.** The Inspector (Task 31) shows them; `appliesTo` is a pure predicate over the frozen selection and project, so the Inspector can ask it as often as it likes. Kept pure by the host (Task 30 review, I4): inside any `appliesTo`, every API member that changes something (`applyOperations`, `register*`, `toast`, `settings.set`, `copyText`, `runCommand`) throws, so a predicate can't start a draw, edit, draw loop. It runs on the UI thread and can't be stopped midway, so a section whose `appliesTo` takes over 16 ms three calls in a row is turned off until the app restarts (reported once to the log). Real preemption needs extensions out of the page (#16). ADR 0015's content sections (asked of the clip source) are Kinetic's own, not this registry.
- **Words.** The built-in words' keys are derived in one place (`apps/desktop/src/shared/strings/engine-words.ts`), which the generator and `apps/desktop/src/ui/prop-words.ts` share; `api.words` exposes the helper, so the Inspector reads translated titles without reading Kinetic's keys through `api.t`.
- **Owner ids** are at most 64 characters, as `extension:<owner>` in the history allows.

## Update 2026-12-06 (M3 Task 30B): clip sections, still 0.6.0
- **New member:** `project.clipSections(clipId)` with the types `ApiClipSections`, `ApiSection`, `ApiField`, `ApiPropDef`, `ApiPropKind`. It is the API face of ADR 0015's `clipContentSections` plus `clipModifierSections` (engine): the in-tree Inspector can't import the engine or the component table, so it asks here. One call gives content and modifiers, frozen, cached per clip, component table and language; `project.subscribe` also fires when the project's components are described.
- **Words travel with the field.** Each field (and each nested field and list item) carries `words` from the one helper `api.words` uses, so an extension never resolves them a second way. A section's title is a real word only when Kinetic knows the component or modifier; an unknown name is never the owner's showable text.
- **A built-in's name is the built-in (superseded by #254, below).** Fields and words follow the operations' lookup (`registryOf`: built-ins win a name both have, since main checks project.json against the built-ins alone), so the Inspector shows exactly what an edit accepts, and nothing waits for the worker to tell a built-in from a project component of the same name. The render still draws the project's (with its warning); making such a name an error is #254.
- **Modifiers are their own function,** not part of `clipContentSections`: they are a member every clip shares (ADR 0015), so a second clip source changes the content sections only.
- **The section registry is host-only to list.** Extensions register sections; they can't list them (an entry holds another extension's component and API object). The panel that draws the Inspector is host code that lists the registry; Kinetic's own sections register there too.

## Update 2026-12-06 (M3 Task 30C): follow-ups before the Inspector, still 0.6.0
- **A command's "yours" window lasts until it settles** (owner, 2026-12-06, Q6; replaces the Task 30B R2 rule). An owner's command counts as the user's until its promise settles, wherever the user presses meanwhile. The earlier rule (a press outside the owner's UI ended the window) is dropped. No time limit: a user-started AI call that takes a minute is still the user's while they wait and work elsewhere. Cost: a command that never settles (a "mode") keeps the owner's edits on the user's track for as long as it runs; the guidance stays not to keep a command's promise open as a mode. Agent runs still never count (below).
- **A command an agent runs is never the user's.** `runCommand(id, { by })` in the command registry names who runs it when it isn't the user (`agent:<name>`, or `extension:<owner>` for `api.runCommand` outside an action the user started); `runBy()` gives it to the synchronous part of the run (and the commands that part runs), and an extension's command wrapper (`commandRun`) doesn't count such a run, and an edit in that synchronous part is never the user's, even while a run of the same owner the user started is still open (`startedByUser` reads `runBy()` too; Task 30C review, J1). After the run's first `await`, `by` is no longer visible: such an edit is judged by the owner's open runs and the last press alone, so it lands on the user's track if the user's own run of that owner is still open or they pressed in its UI in the last ~5 s. The MCP server must pass `by` for every command it runs, and Kinetic's own commands that edit should take their `by` from `runBy()` then.
- **Slow work the user starts runs as the extension's own command** (R2b). The browser's user activation lasts about 5 s, so an edit that lands later (an AI call) from a plain button handler goes on the others track. The supported pattern: the panel's button calls `api.runCommand("<owner>.<command>")` and the command makes the edit; the command's window covers the wait.
- **`appliesTo`'s guard covers its synchronous run only** (R1). Work it schedules (a promise, `queueMicrotask`, a timer) runs outside the guard and can still edit (on the others track, as no user started it), and so could loop with the redraw it causes. That takes deliberate evasion; the API doc says never to schedule work from it, and stopping it needs extensions out of the page (#16).
- **`clipSections`, smaller fixes** (Task 30B review minors). `project.subscribe` also fires on a language switch (`subscribeLocale` in the strings module), so its doc's "when `clipSections` may answer differently" holds; a cached answer remembers its words as the owner's again on every hit, so the owner's text memory (5000 texts) can't forget a cached section title; a repeated modifier id gives one section (the first), so section ids are unique.
- **An extension's History entries stay named after it stops** (Task 30 review M2, R3). The entry keeps its label's English text when it is recorded (`Entry.labelText`); `historyLabel` (`apps/desktop/src/ui/extension-api/host.ts`, the rule `labelName` in `apps/desktop/src/ui/history-names.ts`) names an entry by an agent's own words, else the label's text in the current language while its strings exist, else that English text. The History list (M3) names entries through it. Cost if wrong: a stopped extension's entries read in English, not the user's language; keeping every language's text would cost more per entry for a rare case.

## Update 2026-12-20 (project component names, #254)
- **A project component named like a built-in wins** (owner, 2026-12-06), in the edits, the checks, main's write check, the Inspector's fields and words and History's names, as the render already drew it. `registryOf` is the one lookup: the built-ins, then the component table. The table keeps the engine's own definition for a real built-in (validation knows a built-in's assets by identity, and only a built-in's words are translated). Live Checks warns with its own code, `shadows-builtin`. The API shape is unchanged.
