# Extensions: an early investigation

*1 December 2026. Branch `ext-investigation` (made from `m2-app-shell` at c97c716). This is exploration only. It must never be merged into milestone work. Builds on the grounding notes and the owner's first reactions to them.*

## TL;DR

1. **The main doors are already shared.** Every built-in panel and every command is registered exactly the way an outsider would register one, and built-in components use the same `defineComponent` as project components. The status bar, dialogs, settings, Problems sources, layout presets and panel styles are wired in by hand.
2. **The experiment worked.** "Project info" (a panel plus a "Copy project summary" command) lives in its own folder. It talks to the app only through a small API object (about 80 lines of types), and a build rule fails if it reaches for anything else.
3. **It needed one edit outside its folder (its CSS) and showed seven rough edges.** All seven are cheap base fixes. None is a reason to stop.
4. **The way to avoid a fragile tack-on:** freeze a small API (`kineticApi` 0.x), put a contract test behind every promise it makes, and move two or three core features behind it. Only then design the plugin format: a manifest, installing, per-project pinning.
5. **For agents, the gap is commands.** A command is reachable from menus and Ctrl+K but not from the CLI or AI. Fix that in the milestone 7 MCP design: one command list, two doors, with each command's own access level ("Allowed / Ask first / Blocked", deferred).

---

## 1. Base or extension? The test, updated

The five questions from the grounding notes still hold. Ask them in order. Two or more "extension" answers means it is probably an extension.

1. **Day-one miss.** Would a short-form creator notice it missing in week one? If so, it's base.
2. **AI core job.** Does the AI need it for *any* decent short? If so, it's base.
3. **Its own app elsewhere** (rigging, 3D, grading)? Then it leans extension.
4. **Narrow audience or heavy dependency** (a big model, a binary, an account, a big asset pack)? Then it leans extension.
5. **Privilege** (network, files, secrets)? It can still be an extension, but a trusted one.

The owner's reactions add two rules on top.

- **Some things are base because the owner says so.** Upload and scheduling are native. Getting a short *out* is part of making it, even though it needs network and accounts. Question 5 decides *how* a feature is built (in the main process, with secrets kept there), not *whether* it is base.
- **Every capability has to be reachable by agents, and they have to know how to use it.** That holds for base features and extensions alike. An extension with no agent docs is unfinished.

### Candidate table (changes only; everything else is as in the grounding notes)

| Candidate | Was | Now | Why |
|---|---|---|---|
| Direct upload to platforms | Extension | **Base** | Owner decision: getting the short out is core. Built as a trusted main-process provider, one per platform behind one interface. Defaults to "Ask first" for agents. |
| Scheduling posts | (not listed) | **Base** | Owner decision, goes with upload. Same provider. |
| Particles / confetti | Extension | **Lean extension** | Owner: either could work, but keep the base lean. A good *first* component pack later. |
| Voice scripts (issue #3) | — | **Base data, extension-friendly tools** | A script (text, beats, who speaks) is project data the AI writes and captions use, so it is base. TTS for it stays a provider/extension. |
| Series (issue #4) | — | **Base** | Many shorts sharing a look and template is the everyday short-form job, and the AI needs it to make "part 2". Built on templates and the brand kit. |
| Asset browser (issue #4) | — | **Base panel** | Day-one need. The *catalogue sources* behind it (stock libraries) stay extensions, via a source registry. |
| Puppet / rig (issue #2) | Extension, base fix first | **Unchanged** | Still needs animatable `select`/`asset` props with hold keyframes in the base first. |

---

## 2. The dogfooding audit

The question: **does each M2 feature come in through a door an extension could also use, or is it wired in somewhere an extension can't reach?**

"Public door" means a registry with a register call. "Hard-wired" means named directly in shell code (mostly `App.tsx`, `Dock.tsx`, `look/index.css`).

| Feature | How it gets in today | Verdict | What would put it behind a door | Worth it? |
|---|---|---|---|---|
| Preview panel | `registerPanel` in `panels/builtins.tsx` | **Door** | Already there | — |
| Problems panel | `registerPanel` | **Door** | Already there | — |
| Inspector / Timeline placeholders | `registerPanel` | **Door** | Already there | — |
| Panel styles | One `@import` per panel in `look/index.css` | **Hard-wired** | Panels bring their CSS with them (a `styles` field, or CSS bundled per panel folder) | **Yes, small** |
| "Show <panel>" commands | Created once, when the Dock mounts, from the panels known *at that moment* | **Half** | Panel registry gets `subscribe`; the layout rebuilds the Show commands when it fires | **Yes, small** |
| App commands (palette, settings, full screen) | `registerCommand` in `commands/defaults.ts` | **Door** | Already there | — |
| File commands (open, recent, close) | `registerCommand` in `commands/project.ts` | **Door** | Already there | — |
| Playback and view commands | `registerCommand` in `panels/preview/commands.ts` | **Door** | Already there | — |
| Layout commands | `registerCommand` in `layout/commands.ts` | **Door** | Already there | — |
| Menu bar | Built from the command registry by category | **Door, closed list** | Categories are a fixed list of six. An extension can't add a menu or a submenu | Later, once there's a real need |
| Status bar items | Typed straight into `App.tsx` | **Hard-wired** | A status-item registry: `{ id, side, order, component }` | **Yes**, render progress and upload status will want it |
| Dialogs (palette, shortcuts, settings, go to frame) | A closed `Overlay` list plus JSX in `App.tsx` | **Hard-wired** | A dialog registry opened by id | Medium. Wait for a second outside need |
| Settings | One hand-built dialog; settings shape fixed in `shared/settings-schema.ts` | **Hard-wired** | A settings-section registry with a schema per section, stored under its own key | **Yes**, the agent access setting needs exactly this |
| Problems *sources* | Two fixed lists in the store (main's and the worker's) | **Hard-wired** | A problem-source registry. Lint rules would be its first users | **Yes**, the base edit-lint rules need it anyway |
| Toasts | `store.toast` | **Door (informal)** | Already fine; the API wraps it | — |
| Crash dialog | Hard-wired in `App.tsx` | **Hard-wired, keep it** | Safety net: must work when everything else is broken | **No** |
| Start screen, file-drop overlay | Hard-wired in `App.tsx` | **Hard-wired, keep it** | App frame, not a feature | No |
| Layout presets (Edit, Focus, Compact) | Fixed panel ids in `layout/presets.ts` | **Hard-wired** | Presets name *places* ("right column"); panels say which place they prefer | Later. Extension panels open fine via "Show" |
| Docking library | Behind the `layout` module | **Door (internal)** | Already isolated by an arch rule | — |
| The store | Zustand store; its shape is internal | **No public shape** | A read-only snapshot facade (built in the experiment) | **Yes**, this is the main thing that protects extensions from refactors |
| Built-in engine components | `defineComponent` (the same call project components use), gathered in a fixed map `BUILTIN_COMPONENTS` | **Door, mostly** | Same definition API as project components. Only the *list* is fixed. An extension pack would add one more list, like project components do | Small, when a pack exists |
| Component docs for agents | `docs/generated/components.md` is generated for built-ins only; `inspect` lists every component | **Half** | Generate docs for every source (built-in, project, extension) | **Yes**, the agent rule needs it |
| Commands for agents | Not reachable. Commands exist only in the window | **Missing** | CLI/MCP `run_command` over the same registry, gated by the access setting | **Yes, in M7** |

**Score:** of 23 rows, 9 are fully behind a door, 4 are part-way, 8 are hard-wired and 2 are missing. Of the hard-wired ones, 3 should stay that way (crash dialog, start screen, file drop) and 5 should get a door eventually. The registries the owner cares about most (panels, commands, components) are already dogfooded. The **missing public shapes** are the store's state, the Problems source, the status bar, settings sections, menus (closed categories) and dialogs.

---

## 3. The experiment: can a core feature live entirely behind the public registries?

### What was built

**Project info**: a panel showing the open project's size, frame rate, length, clip count, problem count, tracks (with clip counts) and assets. It has a "Copy summary" button and a **Copy project summary** command (File menu and Ctrl+K). The copied text is plain and readable by a person or an AI.

**Why this one:**
- It's small but useful. Until the Inspector arrives in M3, nothing in the window shows fps, size or the asset list.
- It exercises a panel, a command and store reads, which is exactly the shape asked for.
- It edits nothing, so it doesn't need M3's operations yet.

### How it's put together

```
src/ui/extension-api/index.ts   the public API: types + KINETIC_API_VERSION = "0.1.0", imports nothing from the app
src/ui/extension-api/host.ts    the app side: builds one API object per extension on the real registries and store
src/ui/extensions/index.ts      the installed list: EXTENSIONS = [projectInfo]   (one line per extension)
src/ui/extensions/project-info/ index.ts (activate), ProjectInfoPanel.tsx, summary.ts, project-info.css
```

What an extension gets (the whole API):

```ts
interface KineticApi {
  apiVersion: string; extensionId: string;
  registerPanel(panel): void;            // id must start with "<extension id>."
  registerCommand(command): void;        // same rule
  project: { get(): ProjectSnapshot | null; subscribe(onChange): () => void };
  toast(text, tone?): void;
  copyText(text): Promise<void>;
}
```

`ProjectSnapshot` is a plain read-only object: name, width, height, fps, durationFrames, tracks (id, name, kind, clipCount), assets (id, type, path) and problemCount. **Its shape is the promise, not the store's shape.** The store can be restructured in M3 and only `host.ts` changes.

### Guardrails

- **Build rule** `extensions-use-only-the-public-api` in `.dependency-cruiser.cjs`. Code in `extensions/<name>/` may import only its own folder, `extension-api/index.ts`, the kit, the icons and React. It may not import the store, layout, registries, the bridge, or *another extension*. Fixtures prove it fires: one extension importing the store, one importing a sibling extension, and an allowed one that stays clean.
- **No-globals test.** Import rules can't see `window.kinetic`, so a unit test scans extension code for `window`, `document`, `navigator`, `globalThis` and `__kinetic`.
- **Contract tests** (unit). The snapshot is `null` with no project. It keeps the same object while only playback changes, and subscribers aren't woken 30 times a second. It survives a messy project.json. Ids outside the extension's prefix are refused. Version ranges follow caret rules. An extension that targets the wrong API or throws while starting is skipped with a toast, and the others still start.
- **Compile-time check** that the API's copies of "menu category" and "panel placement" stay identical to the app's. If the app changes one, typecheck fails in `host.ts` rather than inside an extension.
- **Integration test.** In the real window: open the example, Ctrl+K → "Show Project info", check the panel shows `hello-short` and `1080 × 1920`, then press Copy summary and see the toast.

`npm run check` is green (unit 448 tests, integration 179 passed / 5 skipped). The integration suite was green on the first run, with no flakes.

### What felt awkward (the useful part)

1. **Panels get no props.** The registry stores a bare component, so the API had to reach the panel through a closure. The linter rightly objected (a component made inside a function) and needed an override. *Fix:* the panel registry passes `{ api }` (or a context) to the component.
2. **CSS needed an edit outside the folder.** `look/index.css` imports every panel's stylesheet by hand. This was the **only** line touched outside the extension folder, but it is exactly the "edit elsewhere" the extension-point rule forbids. *Fix:* panels declare their stylesheet.
3. **"Show <panel>" is a snapshot.** The layout makes its Show commands once, when the Dock mounts. An extension that registers later gets no Window-menu entry. *Workaround:* extensions start before the first render (`main.tsx`). *Fix:* the panel registry gets `subscribe`.
4. **There's no way to turn an extension off.** Commands can be unregistered, panels can't. And if `activate` throws halfway, what it already registered stays. *Fix:* `unregisterPanel`, plus the host keeps each extension's registrations and undoes them together.
5. **The store holds project.json unchecked** (`unknown`). The snapshot has to re-read it defensively. M3 will bring a typed, validated project. Then the snapshot should come from it.
6. **The window has no clipboard permission**, by design. `copyText` needed a new bridge method in main. That is the right way for the API to grow: the base adds a safe capability, and the API exposes it. But every such addition is a public promise.
7. **The same facts exist twice.** The CLI's `inspect` already prints settings, tracks and components for agents. Project info computes its own copy, and its command can't be run by an agent at all. *Fix:* one summary function shared by both, and commands reachable through the CLI/MCP.

Also noticed: the extension panel opened as a new right-hand column rather than as a tab beside the Inspector, because presets only know the built-in panel ids. It's fine, just not quite polished.

### What it proves, and what it doesn't

**It proves:**
- A real UI feature can live in one folder behind ~80 lines of public types.
- The base registries didn't need to change at all.
- A build rule can keep an extension honest.
- One bad extension can't stop the others or the app from starting.

**It doesn't prove:**
- Anything about **edits** (no operations until M3).
- Anything about **components** (render worker side), **sandboxing** (the extension runs in the main page with full trust), **loading from outside the app** (it's compiled in), **AI reach**, or **long-term stability** (an API one day old has never been broken).

---

## 4. Next steps toward "not a fragile tack-on"

**1. Freeze a small public API, then grow it on purpose.** Start from the experiment's facade and add only what a real feature needs:
- `registerPanel` / `registerCommand` (with unregister);
- the read-only project snapshot;
- `toast`, `copyText`;
- in M3: `applyOperations` (the *only* way to change data);
- later: `registerStatusItem`, `registerSettingsSection`, `registerProblemSource`.

Nothing else is public. Everything public lives in one file, so a change to it shows up in review.

**2. Version it.** `KINETIC_API_VERSION` follows semver. Each extension declares a `kineticApi` range. While it's 0.x, every minor may break; that's honest for now. Go to 1.0 once two features have lived behind it through one milestone without change.

**3. Contract tests are the promise.** Every method in `extension-api/index.ts` has a test in a `contract` suite. A change that breaks one either bumps the major version or isn't allowed. This is the main tool against "breaks constantly".

**4. Dogfood two more core features through it, in this order:**
- **The Problems panel**, through a new `registerProblemSource`. It forces the problem-source door the base edit-lint rules need anyway, and it's read-only.
- **The M3 Inspector**, through the snapshot plus `applyOperations`. This is the real test: it edits, so it proves operations, undo and the AI path all work through the API.
- (If time allows) **the status bar's problem count** via `registerStatusItem`.

When these three live behind the API with **no special access**, the API is real.

**5. Base fixes the audit found** (each about an evening): panel `subscribe`/`unregister`, panels bring their own CSS, panel props, the problem-source and status-item registries, and one shared project-summary function for the CLI and UI.

**6. When to build a real plugin format** (manifest, install, per-project pinning, a sandbox): **not before** two conditions both hold:
- (a) the API has reached 1.0 by the rule above;
- (b) there are two real outside candidates.

Puppet (#2) plus one component pack (particles) would do. At that point, take the manifest sketch from the grounding notes. Pin extensions per project in `project.json` so a project renders the same on any machine. Run component code in the existing render-worker sandbox. For panels, decide between an iframe and in-page trusted code (see open questions).

---

## 5. Agent reachability

**The rule:** every contribution type has an agent door and generated agent docs. The registry *is* the source of both, so docs can't drift.

| Contribution | How an agent reaches it | How the agent learns it |
|---|---|---|
| Component | Project JSON + `inspect`/`render-frame` (today); MCP `list_components` (M7) | Generated props reference for **every** source, not only built-ins (extend `scripts/docs/generate.ts`) |
| Operation (M3) | CLI `apply` + MCP `apply_operations`, same registry | Generated op reference from each op's schema, plus one worked example per op |
| Command | **Missing today.** Add CLI/MCP `run_command <id>` over the same command registry | Generated command list (id, title, what it does), marked with its access level |
| Panel | Not directly (panels are for people). Its *abilities* must exist as commands/operations | Covered by the above |
| Problem source / lint rule | CLI `validate` and MCP problems output already flow from Problems | Generated rule list with "how to fix" per rule |
| Extension as a whole | Everything above, automatically | The extension's `agentDocs` file merged into the generated `AGENTS.md` section; no docs means it doesn't load |

**Access setting (deferred, recorded):**
- Each command and operation will declare a sensitivity. Settings lets the user set it to **Allowed**, **Ask first** or **Blocked**.
- Upload, publish, delete and anything that costs money start at "Ask first".
- The UI and the AI call the same command. The setting only gates the AI's path, and the generated docs say what is blocked.
- This belongs in the M7 MCP design and in the extension manifest. It also needs the **settings-section door** the audit found missing.

---

## 6. Open questions for the owner (most important first)

1. **Panel trust.** Should extension panels run inside the app's page, so they get the real kit and the same look but must be trusted, or in a sandboxed frame that is safer but may look slightly off? The experiment used the first. For a UI-picky owner this is the biggest choice.
2. **Who are extensions for?** If they're mainly for *you and your agents*, a compiled-in folder plus a stable API may be enough for a long time. If they're for strangers, a manifest, sandbox and install flow are needed. Which matters first?
3. **May the next two core features (Problems, M3 Inspector) be built through the extension API**, even if that costs a little extra effort in M3?
4. **Per-project or per-user?** Should a project carry its own copy of the extensions it uses, so it renders the same anywhere, or should extensions be installed once for you, which is simpler but means a project can break on another machine?
5. **Upload and scheduling:** one milestone of their own, or folded into export? Either way they're base. Which platforms first?
6. **The access setting:** default "Ask first" for upload, publish, delete and spending money. Anything else that should start there, such as overwriting files outside the project?
