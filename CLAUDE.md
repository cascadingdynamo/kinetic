# Kinetic: rules for every Claude session

Kinetic is an open-source, programmable motion graphics editor built for humans and AI agents. Read this before writing code.

**Starting a new session?** Read the latest handoff first: `docs/superpowers/handoffs/2026-12-15-after-v0.31.0.md`. Handoffs also state the [Perspective Review](docs/development/perspective-reviews.md#status) checkpoint (merges since the last review, deferrals).

**Before planning any work,** read `ROADMAP.md` (what is done, being built and next, in order). Handoffs point to it instead of repeating the order.

## Git rules (from the owner)
- `main` holds only release versions. All work happens on feature branches; merge to main only after the final review passes and every check is green on the PR's head SHA (Claude may merge then, with a merge commit, never an admin override; owner, 2026-12-01); releases are tagged semver (v0.1.0, ...). Never commit directly to main.
- Commit messages: `type(scope): summary`.
- A pre-commit hook runs `npm run check:fast` (typecheck, lint, architecture, unit tests). Never skip it.
- **Several worktrees at once:** follow `docs/guide/parallel-work.md` (own worktree and `npm ci`, no plain `git stash`, heavy jobs take turns, the git-config guard).
- **Permission refusals:** permission boundaries are constraints, not obstacles. An action a tool, hook or permission mode refuses is never tried another way (another tool, command, path or copy); stop and report it, or use a location you are explicitly allowed. No probing for or use of administrator rights unless the task authorizes it (owner, 2026-12-20).
- **Issues:** a PR says `Closes #N` for each issue it resolves and `Part of #N` for partial work (`.github/pull_request_template.md`). Every handoff does an issue sweep (close, link or comment on what the work touched) and a branch cleanup: delete merged branches, and before deleting a branch that docs point at, copy what they need onto the main line first.

## UI rules (from the owner)
- "If you need text to explain it, it's usually bad UI or bad UX." Fix the picture before adding labels or hints.
- No content shifts, horizontal or vertical: reserve space, overlay instead of insert, keep scrollbar gutters stable.
- No "default AI" styling: no accent side stripes, glows, gradient fills, tracked-caps eyebrows, or everything-a-pill.
- In UI, show counts and states as badges. Text belongs only in console-like places (Output, logs, copied reports), except a short name label where no icon or badge can tell look-alike things apart. Give it a fixed width and an ellipsis, with the full words in the tooltip and accessible name. Otherwise the words go in the tooltip and the accessible label.
- Look: "tight but approachable". Design tokens only. Enforced by the look guards; see docs/guide/look.md.
- Load the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing) for any UI work, and tell subagents to as well.

## Building it right (from the owner)
- **Design for inexpensive change across every layer.** Before coding, identify the existing owner and consumers of the decision. Give each rule one authoritative definition. Extend the existing operation, registry, service or kit component when it fits. Keep independent policies separate even when their values happen to match.
- Start at [Development](docs/development/README.md) and load the example that fits the task. In review ask “If this decision changes, where else would someone have to edit?” Check another consumer, including a non-UI one where applicable. Turn recurring failures into a focused automated check. Give each subagent one task and use an independent reviewer for sign-off according to the risk tier.
- Kinetic is never "features slapped together". Each feature plugs in at its extension point, with one place per concern.
- Fix bugs by class, not one by one: when the same kind of bug shows up twice, open an issue with the cases and fix it with a shared helper plus a guard that makes the mistake hard to write (example: #113).
- Do it right the first time; groundwork before features is welcome. Plans and handoffs list "redo-better candidates" (code that could be simpler or clearer, with cost and benefit) for the owner to pick from.
- Enforce these with tools, not ceremony: a guard, lint rule, shared helper or generator that runs in `check:fast` costs nothing per change; a new manual step, review round or gate is a last resort. When a guard makes a manual step redundant, propose dropping the step. Process that slows work without catching real problems is itself a redo-better candidate.

## Agent rules (from the owner)
- Every agent-facing choice answers one question: does this make an unfamiliar agent more competent, efficient, independent or reliable? Kinetic knows the facts; agents never ask the user them.
- Refusals are one `Refusal` shape, edits give one `ChangeResult`, an agent's change is `agent:<name>`; operations describe `whenToUse` and `verify`. The AX checks run in `check:fast`.
- Guide: `docs/guide/ax.md`.

## Plans (from the owner)
- Every new task in a plan gets a `**Risk:**` line with a tier and a reason, decided when the task is written: `**Risk:** High|Medium|Low. <reason>`. `npm run docs:check` fails a task without one in plans dated after 2026-12-02.
- Review depth follows the tier. High: full adversarial review until clean. Medium: full review plus one re-review. Low: a grouped review gate. Reviewers may fix trivial items themselves (`chore(review): …`).

## Commits and versions
- Commit messages are Conventional Commits (`feat(engine): add easing`, `fix!: drop field`); a commit-msg hook enforces it. The label decides the version.
- Versions are computed from the labels and tags, never hand-edited. Merge PRs with a merge commit, not squash. Details: `docs/VERSIONING.md`.

## The three layers
```
apps/desktop      (Electron UI)         may use project + engine
packages/project  (files, schema, edits) may use engine + zod only
packages/engine   (pure rendering logic) may use zod only
```
Dependencies point **down only**. Never sideways, never up.
- `engine` and `project` must not use Node modules (`node:*`) or `electron`; they must run anywhere.
- Import another package by its name (`@kinetic/engine`), never by path into its source folder.
- `npm run arch` enforces this. A failure means the design is wrong, not that the rule should be bent.

## Hard rules
1. Time is measured in **integer frames**, never fractional seconds.
2. All edits go through **operations** (from milestone 3 on). No ad-hoc changes.
3. Never change project data silently. Every change is an operation that can be undone.
4. The pre-commit hook runs `npm run check:fast`; run the full `npm run check` (adds integration tests) at least once every 3 tasks of a plan and after its final task; in between, `check:fast` plus the integration files the change touches.
5. Write the failing test first, then the code.

## Extension points (where each kind of change plugs in)
Adding to one of these must not need edits elsewhere.

| Likely change | Extension point |
|---|---|
| New panel (node graph, templates, AI tools...) | **Panel registry**: register id, title, component; it reads/writes only the store |
| New action (menu item, shortcut, anything a user or agent can trigger) | **Command registry**: every action is a named command; shortcuts live only in its definition |
| Overlay (a dialog a command opens) | **Overlay registry** (`apps/desktop/src/ui/commands/overlay-registry.ts`): register id and component; the shell mounts it, `setOverlay(id)` opens it |
| New window (tool window, pop-out, clean preview) | **Window registry** (`apps/desktop/src/ui/windows/`, ADR 0016): `registerWindowKind`, `openWindow`; nothing else opens a window |
| A command that edits a value shown in a panel | **Value homes** (`apps/desktop/src/ui/values/`): `requestValue` edits the value's home field when its panel is on screen, else the palette's ask stage; never opens a panel |
| New visual element or effect | **Component registry** (built-ins + the project's own components folder) |
| New effect applied to any clip (shadow, blur, glow...) | **Modifier registry** (`packages/engine/src/modifiers/`, ADR 0010) |
| New kind of edit | **Operation registry**: operation = schema + validate + apply + invert |
| New tool for AI agents (MCP) | **Tool registry** (`apps/desktop/src/main/mcp/registry.ts`, ADR 0017): `defineTool` in a file of its own, added to `BUILT_IN`; guide `docs/guide/ax.md` |
| New export format / encoder (FFmpeg fallback, GIF, WebM) | **Encoder interface** |
| New clip source (video footage, AI-generated clips) | **Clip source interface** in the engine (ADR 0015, `docs/decisions/0015-clip-sources.md`; component clips are the only one today) |
| Different AI (API key, other agents) | **`AgentBackend` interface** |
| Feature that should work like an outside extension (status item, check source, panel + command) | **Extension API** (kineticApi 0.x, `apps/desktop/src/ui/extension-api/index.ts`); in-tree extensions live in `apps/desktop/src/ui/extensions/<name>/` and may import only their own folder, that file, the kit (`apps/desktop/src/ui/look/kit/`), the icons (`apps/desktop/src/ui/look/icons.tsx`) and React; never the store, layout, registries, bridge or another extension (`npm run arch` enforces it) |
| Different docking library | **`layout` module** |
| Project format changes | **`schemaVersion` + migrations** |
| New setting (an option the user can change) | **Settings registry** (`apps/desktop/src/shared/settings/`, ADR 0009) |
| A button in Settings that runs a command | **Section actions** (ADR 0018): the command's id in the section's `actions` in `CORE_SECTIONS` |
| New project template (Blank, Example, later user-saved or from an extension) | **Templates registry** (ADR 0013, `docs/decisions/0013-templates-registry.md`): id, title key, default size, and a source that makes its files (generated, or copied from a resource); the New Project dialog lists whatever it holds |
| New UI text | **Strings files** (`apps/desktop/src/shared/strings/en/`, one file per area) |
| Something that differs by OS or install | **Machine facts** (`apps/desktop/src/shared/machine-facts.ts`, ADR 0012): read with `machineFacts()`, declare `requires: [...]`; UI code never checks the platform itself (a guard) |

### How to add one
- **Panel:** make a component file in the desktop panels folder. Register `{ id, title, component }` in the panel registry. Read and write only through the store. Add a test that the panel appears in the registry. Import its own stylesheet from the panel module. Guide: `docs/guide/app-shell.md`.
- **Template:** one entry in `apps/desktop/src/shared/templates/builtins.ts` (bare id, strings keys for title and default name, default size, source: `generated` or a `resource` folder); a resource template also needs its folder in `DEV_RESOURCE_PATHS` and an `extraResources` line. Anything else registers through `registerTemplate` with an `<owner>.<name>` id. Guide: `docs/guide/app-shell.md` (Templates registry).
- **Command:** call `registerCommand({ id, title, category, shortcut?, run })` (built-ins in `apps/desktop/src/ui/commands/defaults.ts`). Never bind keys in components; avoid the reserved keys. Set `needsProject` if it acts on the open project, `requires` if it exists only on some machines and `windows: "main"` if it acts on the main window's dock, and give it a row in `apps/desktop/test/unit/command-availability.test.ts`. Test that it runs. Guide: `docs/guide/app-shell.md`.
- **Overlay:** beside its component, declare its id in `OverlayIds` and export a function that calls `registerOverlay({ id, component })`; the component takes `open`. Call it from `registerBuiltInOverlays` (`apps/desktop/src/ui/shell/builtin-overlays.ts`); open it with `setOverlay(id)` from a command. Guide: `docs/guide/app-shell.md`.
- **Window:** call `registerWindowKind({ id, title, component, chrome, size, remember, single?, keepOnTop?, onCloseRequest? })` from `apps/desktop/src/ui/windows/index.ts` (a bare id only for Kinetic's own kinds, else `<owner>.<name>`), open it with `openWindow(id, { props })` (plain data). Test it with a test kind in `apps/desktop/test/integration/app-windows.test.ts`. Guide: `docs/guide/app-shell.md` (Windows).
- **Value command:** call `requestValue(kind, { title, apply })` from the command's `run`. A new kind of value: `defineBuiltInValueKind` (or `defineValueKind` with an `<owner>.` id) naming its type and home panel, and a type with `defineValueType` if none fits; the home's field registers with `registerValueHost` while mounted. A command that only works with its panel open sets `needsPanel` instead. Set `asks: kindId` on the command; test both answers (home on screen, ask stage). Guide: `docs/guide/app-shell.md`.
- **Check source** (feeds Live Checks): in an extension, call `api.registerCheckSource({ id, get, subscribe, titleOf })` with an id starting `<owner>.`; `titleOf(code)` names each check (UI never shows the code). Add a contract test. Guide: `docs/guide/app-shell.md`.
- **Status item:** in an extension, call `api.registerStatusItem({ id, side, order, component })`. The model is `apps/desktop/src/ui/extensions/check-count/`. Guide: `docs/guide/app-shell.md`.
- **Component or effect:** add a file defining its props schema and render function. Register it in the component registry. Add a golden-frame test. Do not touch the renderer.
- **Modifier:** `defineModifier({ type, summary, props, apply(dst, src, props, env), margin?(props) })` in its own file in `packages/engine/src/modifiers/`; add it to `BUILTIN_MODIFIERS` in `packages/engine/src/modifiers/registry.ts` (validation, resolving, drawing and the generated doc pick it up). `apply` draws the layer `src` (the clip so far) onto `dst` with its effect; `margin` says how many frame pixels the effect reaches past the clip; never touch the renderer. Test it in `packages/engine/test/modifiers.test.ts` and add a golden frame. Guide: `docs/decisions/0010-modifiers.md`.
- **Edit operation:** define `{ schema, validate, apply, invert, about }` in one file in `packages/project/src/operations/` and add it to the operation registry (`packages/project/src/operations/registry.ts`). `about` (summary, every payload member, an example, its refusals) is how agents learn it: `registerOperation` and a guard refuse gaps, and `npm run docs:gen` puts it in `docs/generated/operations.md`. Test apply, reject, and undo (undo gives back the original).
- **Encoder:** implement the Encoder interface in its own file (feed frames and audio in, get a file out). Register it by format name. Test with a short fixture and check duration, size, fps.
- **Clip source:** implement the clip source interface in the engine (what a clip's content looks like at a content frame; the engine keeps the shared members and the time mapping). Register it by `type`. Facts agents need (`fields`, `assets`, `inspector`) are pure code that runs without the window. Add resolve tests and a golden frame. Guide: `docs/decisions/0015-clip-sources.md`.
- **AI backend:** implement `AgentBackend` in its own file. Select it in settings. Never call a specific AI from the UI directly.
- **Docking library:** keep all library calls inside the `layout` module. Swap its internals, keep its public functions.
- **Format change:** bump `schemaVersion`, add a migration from the previous version, and add a migration test with an old sample file, then run `npm run format:snapshot`. An optional, additive member that older readers keep untouched (such as `prefs`) needs no bump, only its reason (`npm run format:snapshot -- --no-bump "<member>: <why>"`); see `docs/decisions/0009-settings-registry.md`.
- **New setting:** `defineSetting` in `apps/desktop/src/shared/settings/core.ts`. From an extension: `api.registerSetting({ id: "<owner>.<section>.<name>", section, scope, kind, default, title })` (its own section through `api.registerSettingsSection`; title keys are its own), read with `api.settings.get`, written with `api.settings.set` (own ids only); add a contract test. Never a field in a schema or a hand-built dialog section. Test the default, that an invalid value is rejected, reset, and that it is listed in the generated doc. Guide: `docs/guide/settings.md`.
- **Section action** (a button in Settings): register the command, then add its id to the section's `actions` in `CORE_SECTIONS` (`apps/desktop/src/shared/settings/core.ts`). Kinetic's own sections only. Guide: `docs/guide/settings.md`.
- **New UI text:** a key in the area file of `apps/desktop/src/shared/strings/en/` that holds its neighbours, with its slot and translator note; never a literal. From an extension: an in-tree one adds its keys there under its owner id and reads them with `api.t`; any other calls `api.registerStrings("en", { "<owner>.<key>": { text, slot, note } })` (each entry must pass the copy lint) and then `api.t`. Panel and command titles and toasts take only `api.t` text. Guide: `docs/guide/strings.md`.

## When a request doesn't fit an extension point
Stop and propose where it should plug in (or a new extension point) before writing code. Record the decision in `docs/decisions/` (copy `docs/decisions/0001-three-layers-and-data-first-timing.md` as a template).

## Docs
Docs stay organized and current by machine checks (`npm run docs:check`, part of `check:fast`). Why: `docs/decisions/0003-documentation-hygiene.md`.
- **Doc map:** `docs/doc-map.json` lists each code area (engine, project-format, desktop, packaging, tooling) with its code globs and the docs that describe it. Every glob must match a file.
- **Hub rule:** README.md, this file and `docs/README.md` are hubs: short, they link to topic files. When a doc grows, split it into `docs/guide/<topic>.md`, link it from a hub and add it to the doc map. An unlinked or unmapped doc fails the check. Prefer merging or deleting over adding.
- **Stale references fail:** a doc may not mention repo paths, `npm run` scripts, links, anchors or CLI commands that do not exist. History (`docs/archive`, `docs/superpowers`, `docs/decisions`) is exempt. For an intentional example, put `<!-- docs-check: ignore-next-line -->` on the line before.
- **Generated docs:** facts that exist in code (CLI commands, built-in component props, settings) are never hand-written. Register a generator in `scripts/docs/generate.ts` (output goes to `docs/generated/*.md`; the one code output is the built-ins' words strings areas, `apps/desktop/src/shared/strings/en/engine-*.ts`) and run `npm run docs:gen`. Never edit generated files. Adding a CLI command or a built-in component means registering or updating its generator; a new setting needs only `npm run docs:gen`.
- **Doc-touch rule:** on a PR, if code in an area changed, one of that area's docs must change too. If none is affected, add the commit trailer `Docs: unaffected — <reason>` (a reason is required). Docs-only and test-only changes need nothing.
- **Roadmap rule:** on a PR that closes an issue (`Closes #N`, `Fixes #N`, in a commit or the PR body) or adds or moves a plan (`docs/superpowers/plans/`, `docs/archive/`), `ROADMAP.md` must change too, or a commit carries the trailer `Roadmap: unaffected — <reason>`. The Roadmap workflow checks it, again on every PR body edit; issues linked only in GitHub's Development sidebar are not seen.
- **Archive rule:** when a plan's release is tagged, move its plan (only the plan) to `docs/archive/<version>/` with the banner `> Historical: shipped in vX.Y.Z. Current behaviour: see <hub link>.` The spec stays where it is: it is the living vision, updated as the app changes. See `docs/archive/README.md`.
- `npm run docs:size` prints line counts, growth and staleness. Informational, never blocks.

## Commands
- `npm run desktop:dev` builds and opens the app window (the "Kinetic (dev)" menu entry rebuilds when stale and shows an error dialog naming its log if that fails)
- `npm run check:fast` typecheck + lint + arch + unit tests + versioning tests + doc checks (pre-commit)
- `npm run check` the above plus integration tests (before finishing work). On Linux they run on a private virtual display; if it fails to start or no tool for one is installed, the run stops with exit 1 (`KINETIC_VDISPLAY=fallback` uses the real display when it fails to start, `=0` always, `=xvfb` forces Xvfb as CI does). Never start integration tests with `vitest` directly: they refuse (`npm run test:integration -- <files>` runs only those); a file with a frame ceiling is named `*.alone.test.ts` and runs after the rest with no other test app open (`docs/guide/app-shell.md`, Files that run alone)
- `npm run test:integration:stress -- [files...] [--load N] [--runs R] [--gpu-delay S] [--long "<reason>"] [--needed-by "<what>"]` runs the integration tests R times under full CPU load to shake out races (`--gpu-delay` also starts the GPU process late, as a cold CI disk does); waits first, as an integration run does, until the memory a run with one test app needs is available, and each run opens as many apps at once as fit (`--min-mem-gb` sets the need outright); between runs it gives the heavy lock way to waiting jobs unless `--needed-by`; `--long` says why a hold over 30 min is needed (required with an `--estimate` over 30); `node scripts/heavy-lock.mjs status` shows the lock and `extend "<reason>"` re-justifies an overdue hold (guides: `docs/guide/app-shell.md`, Tests; `docs/guide/parallel-work.md`)
- `npm run kit:snapshots` checks the kit showcase screenshots (`-- --update` rewrites them; guide: `docs/guide/look.md`)
- `npm run typecheck | lint | arch | test | test:integration | test:versioning` run one step
- `npm run docs:check` doc references, doc map, orphans, generated docs, that the old working name is gone (outside history folders), and that every task of a new plan has a risk tier; `npm run docs:gen` regenerate; `npm run docs:size` size and staleness report
- `npm run eval:mcp -- --limit <US dollars>` gives the MCP eval tasks to an AI app: it costs money: agreed is one round with `--limit 2` before a release that changes agent tools, anything else only with the owner's yes to the amount; `-- --dry` is free (guide: `docs/guide/ax.md`, Measured)
- `npm run api:snapshot` rewrites the extension API surface snapshot after an intended change to `apps/desktop/src/ui/extension-api/index.ts` (then bump `KINETIC_API_VERSION`)
- `npm run format:snapshot` rewrites the project format's snapshot after a new `schemaVersion` and its migration; a change without one needs `-- --no-bump "<member>: <why>"`
- `npm run version:next | changelog` preview the next version and the changelog
- `npm run package` builds the Windows installer, AppImage and `.deb` (`-- --linux` / `-- --win` for one; building the Windows installer on Linux needs `wine`); on a Mac, the Mac app only. It takes the heavy lock (waits its turn behind test runs) and prints one line when memory is short, without waiting for it. Guide: `docs/guide/packaging.md`
