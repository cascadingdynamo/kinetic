# Kinetic settings architecture: design proposal

Status: **built** (2026-12-03, branch `settings-strings`, closing #21 and #22). It began as a research proposal (2026-12-01) and was updated 2026-12-02 with the owner's decisions on #21 and #22 (the first two addenda); the third addendum records what changed during the build. Where the addenda differ from the body, the addenda win, the later one first. How it works today: `docs/guide/settings.md` and `docs/guide/strings.md`. Plan: `docs/superpowers/plans/2026-12-02-settings-and-strings.md`. Read with ADR 0005 (commands), ADR 0007 (extension API), ADR 0009 (settings registry), the foundation spec (§7.1, §7.4, §7.5, §9, §12), issues #8, #15–#18, #20, #21, and the extensions investigation (`docs/superpowers/spikes/2026-12-01-extensions-investigation.md`, agent access levels).

**The proposal in one sentence:** one **settings registry**, a new extension point beside the command and operation registries. Each setting is declared once, with a schema, a default, a scope and an agent-access level. The Settings dialog, the CLI, the MCP tools, the generated docs and extensions all read that one declaration.

---

## 0. Where we are today (what the code says)

- `apps/desktop/src/shared/settings-schema.ts` holds one zod object for `<userData>/settings.json`. It mixes two kinds of thing:
  - **Choices the user makes:** `uiScale`, `editorCommand`, `userPresets`.
  - **Things the app remembers:** `window`, `recent`, `lastProject`, `layout`, `dismissedCompactHint`.
- `SettingsDialog.tsx` builds each section by hand: two bespoke sections, with hint sentences on screen. `overlays.ts` keeps a hard-coded `SettingsSection = "size" | "editor"`.
- `settings:update` takes a `Partial<Settings>` patch. It has no per-key metadata: no scope, no owner, no "changed from default", no agent gate.
- **Fragile in two places:**
  1. `z.object` drops unknown keys, so an older build that saves the file erases settings a newer build wrote.
  2. `version: z.literal(1)` means a file from a newer version is **reset to defaults** and set aside as `.bad`. One bad key throws away every setting.
- Some settings are hard-coded constants: Output keeps 10 runs and 2 MB per run (`main/output-log.ts`). The crash-report checkboxes are not remembered.
- `project.json` already has a `settings` block: width, height, fps, durationFrames and background. The spec lists an `updateSettings` operation. "Project settings" is therefore already a phrase in the data model. This proposal calls that block **Video settings** and keeps the name `settings` there.
- The preview's safe area (`view.safeArea` in `ui/store.ts`) is in-memory view state with four fixed values. The dock-redesign spike replaces it with a point-based region model per platform (#8). It needs a home before it gets built.

---

## 1. Principles

| Owner rule | What it means for settings |
|---|---|
| **AI-first, but human-friendly** | Every setting can be read and changed by an agent (MCP, CLI) through the same declaration the UI uses. Humans get a real control with a live preview, not a JSON file. Hand-editing `settings.json` keeps working because it is validated per key, but nobody is required to do it. |
| **One schema-described surface** | A setting exists only once, as a registry entry. The dialog, the palette, `kinetic settings`, the MCP `list_settings`/`set_setting` tools and `docs/generated/settings.md` are all **generated** from it. A setting that is not in the registry does not exist. |
| **No content shifts** | The dialog has a fixed size. Every row reserves slots for its "changed" marker, its reset button and its error line, and they appear in place. Search filters in place inside a fixed-height pane. Scrollbar gutters are stable. Nothing is inserted above what you are looking at. |
| **Badges, not sentences** | States are badges: changed, restart needed, set by the project, owned by an extension, unavailable on this machine, agent access. The words go in the tooltip and the accessible label. |
| **"If you need text to explain it, it's bad UI"** | The registry's `description` feeds tooltips, search and agent docs, never a paragraph on screen. If a setting needs one, give it a better control: a live preview (Interface size already does this), a picture (safe zones drawn on a phone outline), or a swatch (themes). The hint sentences in today's dialog go. |
| **Extensions use the same registries** | Built-in settings register through the same call extensions use. An extension's settings appear, are searched, reset and agent-gated exactly like Kinetic's own, under its `<owner>.` id prefix. There is no side door. |

Four more principles follow from the codebase:

7. **Settings and state are different things.** A setting is a choice the user would recognise and might want to reset. State is what the app remembers: window bounds, recent projects, a dismissed hint, the current layout. State never appears in Settings, is not agent-settable, and lives in its own file.
8. **Each setting has one home scope.** Layering ("user, overridden by project") is opt-in per setting and rare. Resolve's clear split between project and system works better for creative users than VS Code's three-layer cascade.
9. **Settings never cost data.** Unknown keys are kept. A bad value falls back to that one key's default, and a quiet notice names it. Nothing is ever silently deleted. This mirrors the spec's rule for component props (§7.3).
10. **Settings live where they are used, too.** The Preview's safe-zone menu, the Output panel's retention and the export dialog's encoder write the same registry entry the Settings dialog shows. The dialog is the index of all settings, not the only way to change them.

---

## 2. Scopes and storage

| Scope | Stored in | Travels with | Undo | Who writes it | Use it for |
|---|---|---|---|---|---|
| **user** | `<userData>/settings.json` | the user (export/import) | no; reset per setting instead | user, agent (gated) | taste and workflow: interface size, theme, shortcuts, agent access defaults, retention |
| **machine** | `<userData>/machine.json` | nothing; never exported | no | user, probe | anything tied to this computer's hardware or paths: encoder choice, GPU, render threads, editor command |
| **project** | `project.json`, a new top-level `prefs` block | the project folder (git, zip, another machine, the agent) | **yes, as an operation** | user, agent (gated) | anything that changes the output or what an agent should respect: safe-zone targets and optional areas, extension pins, Live Checks mutes, export preset, tighter agent access |
| **project-local** | `<project>/.kinetic/prefs.json` (git-ignored) | nothing; this machine and this project only | no | user | per-project view preferences that must not churn git: the last preview zoom, the panel layout for this project (if wanted later) |
| *(extension)* | not a scope | — | — | — | An extension declares settings in any of the scopes above, ids prefixed `<owner>.` and stored under that key in the same files. One mechanism, not a fourth file. |

**Supporting files (not settings):** `<userData>/state.json` holds window, recent, lastProject, layout and dismissed hints, moved out of `settings.json` by migration. Secrets, such as a future API key for an `AgentBackend` or a cloud provider, go in the OS keychain through Electron `safeStorage`. The registry knows such a setting exists (`type: "secret"`) and can say whether it is set, but it never stores the value in JSON and never returns it to an agent.

**Why `prefs` and not the existing `settings` block?** `settings` in `project.json` is the video itself (size, fps, duration). Mixing editor preferences into it would muddle the engine schema, which `packages/engine` and `project` validate. `prefs` is validated loosely by `packages/project` (a record that keeps unknown keys) and strictly by the registry in the app and the CLI. A pref the registry no longer knows becomes a Live Check with "Remove" or "Keep", never a silent delete.

**Precedence, when a setting opts into two scopes:** default < user < project. One deliberate exception: **agent access can only be tightened by a project, never loosened.** A project file came from somewhere: a download, a template, an agent. It must not be able to grant an agent more than the user allows. This mirrors VS Code's Workspace Trust and its restricted settings.

**Project-scope changes are operations.** Changing a project pref emits `setProjectPref { id, value }`, with the old value as its inverse. It lands in the shared history, tagged *you* or *ai*, is undoable with Ctrl+Z, and fires the file watcher's round trip like any edit. Video settings (width, fps...) are the same idea through the existing `updateSettings` operation, so the dialog's Project tab can show both. User and machine changes are not project history. They apply at once, have a per-setting reset, and an agent's change is written to Output as an event, so nothing changes silently.

---

## 3. The registry, as an extension point

### 3.1 One declaration per setting

```ts
// apps/desktop/src/shared/settings/registry.ts: pure, no node/electron, used by main, UI, CLI and MCP
registerSetting({
  id: "kinetic.preview.safeZones.targets",  // <owner>.<section>.<name>; the owner prefix is required (ADR 0007)
  section: "preview",                      // a registered section (see 3.3)
  scope: "project",                        // "user" | "machine" | "project" | "project-local"; overridable?: ["user"]
  schema: z.array(z.string()).max(8),      // zod; JSON Schema is derived for MCP and docs
  default: ["kinetic.tiktok"],
  title: "settings.preview.safeZones",     // a strings-file key (#21), not a literal
  description: "settings.preview.safeZones.d", // tooltip + search + agent docs; length-capped slot
  keywords: ["safe area", "tiktok", "shorts", "reels"],
  control: "kinetic.safeZonePicker",       // optional; otherwise derived from the schema (see 3.2)
  applies: "live",                         // "live" | "restart" | "reopen-project"  → "restart" badge
  availability: (env) => ...,              // optional: unavailable with a reason (hardware probe, no project open)
  agent: "allowed",                        // default agent access to CHANGE it: "allowed" | "ask" | "blocked"
  since: "0.6.0", renamedFrom: [], deprecated: false,
});
```

- **The setter is a command.** Each setting gets `settings.set:<id>`, plus a generic `settings.set { id, value }` and `settings.reset { id }`. So ADR 0005 holds: one named action for the UI, the palette, an agent and a shortcut. Project-scope setters run the `setProjectPref` operation inside the command.
- **Validation happens in one place.** The registry's `set` parses with the schema. Main re-validates every IPC patch per key, as it already does for `uiScale` in `setZoom`. Load is per key: a bad key falls back to its default alone.
- **Generated from it:**
  1. the Settings dialog rows;
  2. a palette entry per setting ("Interface size", which jumps to and focuses it; `openSettings(section)` becomes `openSettings(settingId)`);
  3. `kinetic settings list|get|set|reset [--json]` in the CLI;
  4. MCP `list_settings` (id, schema, value, default, scope, access, availability), `get_setting` and `set_setting`;
  5. `docs/generated/settings.md` through the docs generator, so the doc never goes stale (CLAUDE.md's generated-docs rule);
  6. a Settings section in the per-project agent docs.

### 3.2 Controls are derived; custom controls are the exception

| Schema | Control |
|---|---|
| boolean | Toggle |
| enum (2–4 values) | segmented control; 5 or more: Select |
| number with min/max | Slider + NumberField (today's Interface size pattern) |
| string | TextField |
| string matching `{file}` and similar | TextField with inline validation |
| array of enum | checkbox group |
| `keybinding` | key recorder |
| `access` | the three-state Allowed / Ask first / Blocked control |

A setting may name a **registered custom control**, such as the safe-zone picker drawn on a phone outline or the theme swatch grid. Custom controls are kit components (#20) and still read and write only through the registry, so search, reset, badges and agents work without extra code.

### 3.3 Sections

`registerSettingsSection({ id, title, icon, order })`. Built-in sections and extension sections use the same call. An extension's settings may also join a built-in section and carry an owner badge.

### 3.4 The extension API door (the missing `registerSettingsSection`)

```ts
api.registerSettingsSection({ id: "acme.particles", title, icon });
api.registerSetting({ id: "acme.particles.density", scope: "user", schema, default, ... });
api.settings.get(id) / api.settings.subscribe(id, fn)   // read any setting, including Kinetic's own (read-only unless the agent/user path)
```

- Each call returns `Unregister`. Deactivating an extension hides its settings but **keeps the stored values**, so turning it back on restores them.
- Contract tests go in `apps/desktop/test/contract/` as `describe("api.registerSetting")`, as ADR 0007 requires. Adding these bumps `KINETIC_API_VERSION` one minor above main's (0.4.0 if the drag-and-dock build has taken 0.3.0).
- Writing a setting from an extension goes through `runCommand("settings.set", ...)`, so it is gated and logged like any command.
- An extension's commands and operations declare a **sensitivity** (`reversible | leaves-machine | destructive | costs-money`). That sets their default agent access (see 3.5). This joins the future manifest's `contributes.settings` (VS Code's pattern) when a plugin format exists (#18).

### 3.5 Agent access, as settings

- Every command and operation gets an access setting: `kinetic.agent.access.<commandId>` with values Allowed, Ask first or Blocked.
  - These are generated from the command and operation registries, not hand-declared.
  - The default comes from the command's sensitivity: reversible edits are Allowed; upload, publish, delete and anything that costs money start at Ask first.
- **Scope:** user. A project may only tighten it.
- **Self-protection:** the access settings themselves, and any setting marked `agent: "blocked"`, can never be changed by an agent. An agent cannot raise its own permissions. The MCP `set_setting` refuses with a typed error, and the agent docs say so.
- **Gating:**
  - Only the agent path is gated (MCP, the in-app AI panel, the CLI when run by an agent). The UI calls the same command ungated.
  - "Ask first" queues the prepared action as a pending item: a badge on the AI panel with Approve and Reject. It never opens a modal over the user's work.

---

## 4. UI structure

```
┌ Settings ─────────────────────────────────────────── [ App | Project ] ┐
│ [🔍 Search settings                       ]                       ⋯   │
├──────────────┬────────────────────────────────────────────────────────┤
│ Appearance ② │  ● Interface size   [━━━━●━━━━] [125 %]          ↺     │
│ Editing      │    Theme            [▣ Dark][▢ …]                       │
│ Preview      │    Language         [English ▾]               ⟳        │
│ Keyboard     │                                                        │
│ Agents    ⓘ  │                                                        │
│ Extensions   │                                                        │
│ Performance  │                                                        │
│ Output       │                                                        │
│ ── acme ──   │                                                        │
└──────────────┴────────────────────────────────────────────────────────┘
 ● = changed from default (fixed gutter)   ↺ = reset (reserved slot)   ⟳ = restart badge
```

- **Fixed geometry.** The dialog has a fixed size, clamped to the window. The section list has a fixed width. The row grid has fixed columns: marker, label, control, badges, reset. The marker, reset and badge slots are always reserved and only switch between visible and hidden. Each field's error line has a reserved height, or the error is drawn as an overlay anchored to the field. Either way it never pushes the next row down.
- **The scope switch (App | Project)** is a fixed two-segment control. Project is disabled, with a tooltip, when no project is open. **App** shows user and machine settings; machine ones carry a small "this computer" badge. **Project** shows Video (width, fps, background) plus project prefs. Each changed project row also shows a "history" badge: it can be undone with Ctrl+Z.
- **Search** (Ctrl+F inside the dialog, and from the palette):
  - Matches titles, descriptions, keywords and ids. Results replace the pane in place; the section list stays and shows a count badge for each section's matches.
  - Filters: `@changed`, `@ext:<owner>`, `@agent`, `@restart`, `@unavailable`.
  - No matches gives an empty state of one short line inside the same pane.
- **Changed from default:** a dot in the fixed gutter, with the default value in its tooltip. Each section's nav item carries a count badge of changed settings. This is **not** VS Code's coloured left bar, which is close to the owner's banned "accent side stripe".
- **Reset:**
  - per setting: the ↺ icon in its reserved slot;
  - per section: the section's ⋯ menu;
  - everything: the dialog's ⋯ menu.
  - Resets apply at once with an **Undo toast**, not an "Are you sure?" dialog. Project resets are operations, so Ctrl+Z works too.
- **Unavailable settings** (no hardware encoder, no project open, an extension turned off) stay visible and in place, disabled, with a badge. The reason is in the tooltip and is exposed to agents through `availability`.
- **Live apply, no Save button.** This keeps today's "Done" behaviour. Text fields save when valid, on blur or Enter (today's pattern). An invalid value never saves, and the last good value keeps working.
- **Import/export** (⋯ menu), **from the first registry build** (owner decision, see the addendum): exports non-default **user** settings as a JSON file (never machine settings, state or secrets). Import validates per key, keeps the current value for a key it cannot read, and reports skipped keys in Output. Anything tied to one computer, such as a folder path, is a machine setting and stays out, so the file moves between Windows and Linux and doubles as a backup. Named profiles can come later on top of it.

---

## 5. Inventory: current and implied settings

Scope key: U user · M machine · P project (`project.json` prefs, an operation) · PL project-local · S state, not a setting.

| Setting | Scope | Section | Owning milestone | Notes |
|---|---|---|---|---|
| Interface size (`uiScale`) | U | Appearance | exists → registry | Live preview stays. Remove the hint sentence. |
| Editor command | M | Editing | exists → registry | Paths differ per machine; keep the presets. |
| Window bounds, recent, lastProject, dismissed hints | S | — | registry step | Move to `state.json`. |
| Current layout | S (later PL option) | — | exists | It is state, not a choice. |
| Layout presets (user-made) | U | Layout | exists → registry | A list-type setting managed from the Layout menu; also shown in Settings. |
| Built-in layout preset to start with | U | Layout | dock-redesign | Optional. |
| Per-panel minimum size | **not a setting** | — | dock-redesign | A panel-registry declaration (`minSize`), like `title`. No registry dependency. |
| Safe-zone platform definitions (built-in values) | registry data | Preview | dock-redesign | Platform zones are a **zone registry** (built-in + extension + user-made), not settings. |
| Safe-zone value adjustments, user-made zones (#8) | U (library) → copied into P when used | Preview | dock-redesign (built-ins); #8 later | A project that uses a user zone embeds its definition so it renders the same elsewhere. |
| Safe-zone targets and optional areas | P (PL until M3, see §6) | Preview | dock-redesign → M3 | Agents and edit-lint checks must see them. |
| Safe-zone fit vs cover (#8) | P | Preview | #8 | |
| Show safe-zone overlay | PL | Preview | dock-redesign | A view toggle; doesn't change output. |
| Preview zoom, loop | PL / S | — | exists | View state; persisting it is optional. |
| Video size, fps, duration, background | P (`settings`) | Project › Video | M3 (`updateSettings` op) | Already in `project.json`. |
| Autosave interval, snapshot count | U | Editing | M3 | Autosave must be atomic (#17). |
| Live Checks: severity and kind filters | U | Checks | M3 / #15 | View filters. |
| Live Checks: mute a check per clip (with a reason) | P | — (inline) | M3 / #15 | Project data through an operation, shown in the Project tab's list. |
| Live Checks: edit grace period | U | Checks | #15 | |
| Keyboard shortcuts (overrides per command) | U | Keyboard | after the registry, any time | Overrides keyed by command id. ADR 0005's double-bind rule extends to overrides. Reserved keys stay locked. |
| Agent access per command or operation | U (P tighten-only) | Agents | **before the MCP server** | Generated from the command and operation registries. |
| Agent backend choice (AgentBackend) | U | Agents | M7 | The CLAUDE.md recipe already says "Select it in settings". |
| API keys (later backends and providers) | secret (keychain) | Agents / Providers | M7+ | Never in JSON. |
| MCP server on/off, port | M | Agents | MCP | |
| Provider per ability: Local / Cloud / Off (spec §12) | U | Providers | M7+ | Availability comes from the probe. |
| Encoder preference, test-encode results | M | Performance | M4 (minimal) → M6 | Detected values plus an override. |
| Render threads, preview quality | M | Performance | M6 | Auto with an override. |
| Export defaults (format, bitrate, platform preset) | P | Project › Export | M4 | The last export settings travel with the project. |
| Export output folder | PL | Project › Export | M4 | A machine path. |
| Output: runs kept, size cap | U | Output | registry step | Today hard-coded at 10 runs and 2 MB. |
| Crash report: include system info, include Output | U | Output | registry step | Remember the user's choice. |
| Extensions: enabled or disabled | U | Extensions | registry step | Uses the registry; survives a toggle. |
| Extension pins (ids and versions) | P | Extensions | #18 plugin format | ADR 0007 open question. |
| Extension circuit-breaker reset, safe mode | U / S | Extensions | #16 | |
| Plugin sources (#18) | U | Extensions | #18 | Adding a third-party source is `agent: "blocked"`. |
| Theme | U | Appearance | with the first theme or #18 | A theme is a **theme registry** contribution (an override of the base tokens). The setting only selects one. |
| UI language (#21) | U | Appearance | after #21's strings file | Only once the strings file exists; English only until then. |
| Reduced motion (follow OS / on / off) | U | Appearance | with #20's motion tokens | |
| Style guide / Brand (spec §12), series (#4) | P / series file | — | later | **Project data, not settings.** Edited in its own panel. |

---

## 6. Timing and dependency chain

1. **ADR 0009: settings registry (now, design only; 0008 went to packaging).** Records the scopes, settings vs state, and agent access. It is cheap, and it stops this week's features from inventing ad-hoc storage. *Why first:* the dock-redesign plan is being written now and needs a place to put safe-zone choices.
2. **Registry core, after #20 and alongside #21, before the dock-redesign build.**
   - The work:
     1. `shared/settings/` registry with per-key tolerant load (keep unknown keys, per-key fallback; fixes the two fragilities in §0);
     2. split state into `state.json` with a migration test;
     3. move Interface size and Editor into the registry;
     4. a generated dialog with search, changed markers and reset;
     5. Output retention and crash defaults as the first new settings;
     6. the CLI `settings` command and the generated doc;
     7. settings export and import (user scope, one JSON file), with tests for a round trip, for a file with unknown or bad keys, and for one written on the other OS.
   - *Why before the dock redesign:* that PR brings the safe-zones port. Without a registry, safe-zone choices become another `view.*` store field and a bespoke dialog section: the "last-minute settings" the owner fears.
   - *Why alongside #21:* registry titles should be strings-file keys from day one, so no literals need migrating later.
3. **The extension API door (`registerSetting`, `registerSettingsSection`, `api.settings`), in the same PR or right after, before API 1.0.** *Why:* ADR 0007 makes 1.0 depend on features living behind the API unchanged. A settings door added after 1.0 forces a breaking change, and themes (#18) and every extension with options need it.
4. **Dock redesign: safe-zone registry plus settings.** Platform definitions go in a zone registry; the overlay toggle is project-local. The per-project targets are declared `scope: "project"`, but **stored project-local until M3** (hard rule 2: no project edits outside operations before M3, and rule 3: never change project data silently). Per-panel minimum sizes are a panel-registry field and need nothing from settings.
5. **M3: project scope goes live.**
   - `prefs` in the `project.json` schema (with a `schemaVersion` bump and a migration);
   - the `setProjectPref` operation;
   - the Project tab, with Video wired to `updateSettings`;
   - safe-zone targets promoted from project-local to `prefs` once, the first time each project opens, as a visible history entry.
   - *Why M3:* it is the first point where project edits can be undoable operations.
6. **Agent access, before the MCP server ships (right after M3).**
   - The work: a sensitivity field on commands and operations; generated access settings; the gate in the agent path; the "Ask first" queue; self-protection.
   - *Why before:* if `apply_operations` ships ungated, the access model becomes a retrofit, and agents will already rely on unrestricted behaviour.
   - Command sensitivity also changes `ApiCommand`, so do it before API 1.0.
7. **M4: availability plus machine scope in use.**
   - Export defaults go in project prefs.
   - The minimal hardware probe feeds `availability`, which gives the greyed-out-with-reason behaviour #17 asks for.
   - *Why:* the export dialog is the first place where availability changes per machine.
8. **M6: the Performance section.** Pure registry entries in machine scope. No new mechanism if steps 2 and 7 happened.
9. **Later, cheap once the registry exists:** customizable shortcuts, theme registry and theme setting, language (after #21), named settings profiles (import/export itself is in step 2), plugin sources and pins (#18).

**Rule to add to CLAUDE.md** (extension-points table): "New setting → **Settings registry**: `registerSetting({ id, scope, schema, default, ... })`. Never add a field to `SettingsSchema` or a section to `SettingsDialog` by hand. Test: default, invalid value rejected, reset, and that it is listed by the generated doc."

---

## 7. Prior art: what to copy and what to avoid

- **VS Code**
  - *Copy:*
    - a schema per setting (`contributes.configuration`) driving the Settings UI, the JSON file and the docs together;
    - search with `@modified` and `@ext:` filters;
    - per-setting reset;
    - restricted settings under Workspace Trust, which a workspace cannot set (our tighten-only agent access).
  - *Avoid:*
    - five scopes (application, machine, window, resource, language) that most users cannot tell apart;
    - JSON as the main path for things the UI cannot express;
    - the coloured left bar for "modified".
- **DaVinci Resolve**
  - *Copy:* a sharp split between **Project Settings** (they travel with the project and can be saved as presets) and **System / User Preferences**, with hardware in System.
  - *Avoid:* project settings you can't change after media is added, with no explanation, and preferences that need a restart without saying so up front. Our answer is a restart badge.
- **Blender**
  - *Copy:*
    - add-on preferences registered by the add-on, shown in its own entry (our `registerSettingsSection`);
    - themes and keymaps as importable presets;
    - "Load Factory Settings".
  - *Avoid:* auto-save of preferences as a toggle (users lose changes), and per-file vs user settings that are hard to tell apart.
- **Ableton Live**
  - *Copy:* few, well-grouped preferences; set-level options live in the Set; "Save as Default Set" acts as a project template.
  - *Avoid:* a hidden `Options.txt` for power settings. Everything should be in the registry.
- **Figma**
  - *Copy:* most "preferences" are toggles right where they act (menus, toolbars), and plugins keep their own storage per user.
  - *Avoid:* no central list or search, so settings are hard to find. Our dialog is the index and the inline controls are shortcuts to the same entries.
- **JetBrains IDEs**
  - *Copy:* a project/IDE scope marker on each setting, and search that highlights matches inside pages.

---

## 8. Open questions for the owner

1. *(Answered: no, safe zones are a library; see the addendum.)* Should the safe-zone **targets** travel with the project (the agent and the edit-lint checks see them), or stay a personal view choice? This proposal assumes they travel.
2. *(Answered: per user; see the addendum.)* Should the panel layout stay per user (today), or should a project be able to remember its own?
3. *(Deferred to the MCP design; see the addendum.)* Should agent access be per command (fine-grained), or per category with optional per-command overrides? This proposal generates per-command rows but leads with per-category controls.
4. *(Deferred to the MCP design: "Ask first" is an inline card in the conversation, #23.)* Should an "Ask first" action wait as a badge in the AI panel (proposed), or interrupt with a prompt?
5. *(Answered: now, in the first registry build; see the addendum.)* Should settings export start now as a JSON file, or wait for a sync or profile idea?
6. *(Answered: a fixed-size dialog with App and Project tabs; see the addendum.)* Should Settings stay a dialog (proposed, larger and fixed size) or become a dockable panel?

## Addendum: owner decisions (2026-12-01)

- **Safe zones are a library, not a project setting.** Safe-zone sets are reusable assets in the user's library, like brushes in Photoshop. The library holds the built-in sets (TikTok, Reels, Shorts, each with its viewers and devices) and user-made sets (#8) for any aspect ratio. Showing a set is optional and chosen per view. A project stores at most an optional reference to the set it last showed; it never stores the definitions. Settings hold only the library location and defaults such as "show optional areas". This answers open question 1: safe-zone targets do not travel with the project.
- **The dock layout is per user.** Each user has their own preferred work layout, and presets and saved layouts make switching cheap. The layout stays in user state and is not in Settings.
- **Agent permissions are deferred** to the MCP design, and with them "Ask first" (open questions 3 and 4). The owner worries that per-action permissions would be too granular. The suggested direction is to set them per category (editing, exporting, publishing, files outside the project, spending money), with per-action overrides under "advanced". "Ask first" is shown as an inline card in the agent conversation, where the request is made, not as a badge, queue or pop-up (#23).
- **Import/export exists from the start.** It is part of the first registry build (§6 step 2), not a later extra, so moving between Windows and an Arch-based Linux, or keeping a backup, works from day one. It covers user settings only; machine settings, state and secrets stay on the computer. This answers open question 5.
- **Settings stays a fixed-size dialog with App and Project tabs.** The owner's reference is Unity: app and engine settings live in a dialog, while project work happens in panels. Settings is not a dockable panel. This answers open question 6.

## Addendum 2: the first build (2026-12-02)

The owner's comments on #21 and #22 and the drag-and-dock plan settle what the first registry build does. Where this differs from §2–§6, this wins.

- **Scope of the first build.** The registry core, the four homes, settings split from state, import/export, the fixed-size dialog with App and Project tabs, the extension door and the generated doc ship together, in the release before M3 alongside the drag-and-dock build. The CLI `settings` command and the MCP tools wait for the MCP design, with agent access.
- **Agent access: the field only.** Each setting declares `agent: "allowed" | "ask" | "blocked"`; omitted means `"ask"`. Nothing enforces it and nothing shows it in the dialog yet. The generated doc lists it. The per-category model (§8 Q3) is decided with the MCP design.
- **Project scope goes live now, not in M3.** It needs the first operation, so this build adds a minimal operation registry in `packages/project` with `setProjectPref` (schema, validate, apply, invert) and a minimal history in the app: Undo and Redo commands take the reserved Ctrl+Z and Ctrl+Shift+Z, which were kept for exactly this. M3 grows that history; it does not replace it. Writing a pref changes only the `prefs` member of `project.json`: every other byte of the file stays as the user wrote it (a code-first app must not reformat a hand-written file). A project whose `project.json` has errors is not written; the user is told why.
- **Video settings in the Project tab are read-only until M3**, which brings `updateSettings` (owner decision, 2026-12-02).
- **No `schemaVersion` bump for `prefs`** (owner decision, 2026-12-02). The member is optional and additive, and older readers keep it untouched. ADR 0009 records the exception; CLAUDE.md's format-change rule points at it.
- **Only what appears in the app window is translated** (owner decision, 2026-12-02), including messages main sends to the UI, which go as keys. The CLI, Output log lines and copied crash reports stay English.
- **File formats.** `settings.json` becomes `{ "version": 2, "values": { "<setting id>": value } }` (user scope), with `machine.json` the same shape and `state.json` for what the app remembers. Unknown ids and unknown top-level fields are kept on every write. A bad value falls back to its default alone and stays in the file until the user changes that setting. A file with a newer version is read per key and written back with its version kept, never reset. The v1 file is migrated once, kept as `settings.v1.json`, and no value is lost (test with a real v1 file).
- **Safe zones.** Per the first addendum and the drag-and-dock plan's Q4: the zone sets are a user library, not settings. "Show optional areas" ships in the drag-and-dock build as a remembered field (`safeZonesShowOptional`) and becomes the user setting `kinetic.preview.safeZones.showOptional` here, with its value migrated. The set a project last showed is the project-local setting `kinetic.preview.safeZones.lastSet`. The library location setting waits for #8 (the library editor), since only built-ins and the default folder exist until then.
- **Language (#21).** `kinetic.appearance.language` is a user setting in this build. Its options are the locale files present; only `en` ships. Changing it applies on restart.
- **Titles are strings keys.** Every setting's `title` and `description` are keys in the strings file (#21), for core settings and extensions alike (extensions register their own strings under their owner prefix).
- **API version.** The extension door (`registerSetting`, `registerSettingsSection`, `settings.get`/`subscribe`, plus `registerStrings` and `t` for #21) bumps `KINETIC_API_VERSION` to 0.4.0, after the drag-and-dock build's 0.3.0.

## Addendum 3: as built (2026-12-03)

What the build settled differently from the body and the first two addenda, or added. The guides describe each in full.

- **Four homes, as planned, plus state.** `settings.json` (user) and `machine.json` (machine) are keyed v2 files; `state.json` holds what the app remembers (window, recent, last project, layout, dismissed hints) and is not a setting; project values are the `prefs` member of project.json; project-local values are `.kinetic/prefs.json` in the project. The v1 file moves once, its original kept byte for byte as `settings.v1.json`; a 0.6 start after the migration is repaired on the next start (settings.md, The v1 migration).
- **Extensions may write too.** Beyond `settings.get` and `subscribe`, kineticApi 0.4.0 has `api.settings.set` for the owner's own registered settings only. An extension may not read a Kinetic setting declared `agent: "blocked"` (the editor command) unless it says `extensions: "read"`, may not register commands in the Edit category, and has caps (200 settings, 50 sections, 2000 strings keys per language). The runtime text check on toasts and titles guards against accidental literals; it is not a security boundary.
- **Failed saves are said once, by whoever asked.** The Settings dialog and the report viewer report their own failed write (in the dialog's footer while it is open, else a toast); main's own notice is only for writes nobody asked for. "Couldn't save {setting}." keeps the existing fix line, since the runtime puts the old value back (exemplar E23's "It resets when Kinetic restarts" would be false).
- **The dialog's footer, not toasts.** Inside the open dialog, a reset (a row's, Reset {section}, Reset All) and a failed save are said in one reserved footer slot, one at a time; a reset has Undo there. A pending Undo becomes a toast when the dialog closes. Export and import report in the same slot.
- **The ⋯ menu** holds Reset {section}, Reset All, Export Settings… and Import Settings…. Export and import are also palette commands; they are not in the File menu (user items stay apart from project items).
- **The Kinetic menu** (owner pick A) is the first menu and holds Settings only; on macOS it would become the system app menu. Settings has no ellipsis (it opens a window).
- **Badges.** The restart badge is a clockwise circular arrow; a row's reset button is a back arrow (the Undo shape), so the two can't be read as one (owner, S1: a power icon read as "restart the computer").
- **Controls.** An enum of 2 to 4 options is a segmented control that becomes a select of the same height while a title would be cut; 5 or more, and Language always, a select. Video rows on the Project tab are read-only with a lock badge until M3's `updateSettings`.
- **The Preview section** holds Show Optional Areas ("Safe zones hatch the areas an app covers only sometimes."); the safe-zone sets themselves stay a library.
- **Copy decisions from the build** (owner text review complete, 2026-12-03): no toast after a file changes on disk, an Output line instead (E22); "Dropping frames" is a status bar warning badge only; any failed command says "Details are in the diagnostics folder." (E19); the window title is "{project} – Kinetic"; Focus Mode, the "Mine" layout, the edge place names ("Across the Bottom") and the Live Checks row name as reviewed; unreadable settings say "Couldn't read your settings, so changes won't be saved".
- **A race found and fixed.** A project pref write could be undone by a file-watcher reload that read the file before the write landed; writes are now numbered and an older read is dropped. For M3: `store.applyPayload` still applies project data read before the latest write, so the check moves to a shared payload filter when operations edit the timeline.
- **Left for later** (issues filed at the end of the build): agent access per category, after the MCP design and before the MCP server; the CLI and MCP setting tools with it; a safe-zone library location setting with #8; customizable shortcuts on the registry; M3's `updateSettings` making the Video rows editable; translating in-tree extension module titles.
