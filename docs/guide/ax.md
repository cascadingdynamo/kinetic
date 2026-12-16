# Agent experience (AX)

Kinetic is edited by people and by AI agents. Every choice about what agents see is judged by one question: **does this make an unfamiliar agent more competent, efficient, independent or reliable?**

Agent independence: the user gives the creative direction, Kinetic holds the technical knowledge. An agent should never have to ask the user a fact Kinetic knows (which clips there are, which frame is free, what a field's unit is): such questions are friction, and every refusal, result and description here exists to answer them. Questions of taste ("which colour?") and explicit "ask" gates are not friction; they stay with the user.

The shapes below are shared by every agent-facing surface: `kinetic apply` and `kinetic settings` now, the extension API and MCP later. Change them here, once.

## The shapes

- **Refusal** (`packages/project/src/operations/refusal.ts`): `{ code, message, field?, accepted?, track?, overlap?, conflicts? }`. `code` is stable and dotted (`clip.notFound`, `moveClip.badPayload`, `<type>.refused` for an operation's own plain reason); `message` is the English explanation for agents. History translates structured overlaps and locks. An overlap includes both clip ids and the track name in `overlap`. Other operations supply their own explanation after the localized edit name; `field` is the payload member at fault; `accepted` is what would work (the candidates, the nearest free frame, an example call), never a call that undoes the user's own intent: a locked track's refusal (`track.locked`) gives the track's id in `track` and tells the agent to ask the user first. The shared helpers give it by class: a missing clip, track, modifier, key or asset names what there is; an overlap names the nearest free start, or for clips moved together (`moveClips`) the nearest move that fits them all (the rule in `packages/project/src/placement.ts`, which the Timeline's drags use too, so a drag shows the spot a refusal would name); a payload of the wrong shape lists every issue, each field named once.
- **Conflicts** (`packages/project/src/conflicts.ts`): an agent write is refused where it would overwrite a value changed since the agent's read by anyone but its own request. `conflict.changedSince` gives every such value in `conflicts` (`{ clip?, path, now }`, `now` absent when the value is gone, and for an order (`#order`), a place (`#place`) or the whole project (`path: []`, more than 256 values changed), which have no value to show); `conflict.baseUnknown` is for a read Kinetic doesn't know, or one older than the request's last step (`kinetic apply --base <revision>` runs the check under the write lock, on the bytes the write reads; without `--base` or `--request` the same check starts from the command's own first read, so it catches only what others save while the command runs, never a change made between the agent's read and the command). Neither gives the current revision (given as a base without a read, it would pass over changes the refusal doesn't name) or `accepted`: the fix is to read the project again and decide again, never to undo the other change. A whole-clip move by others since the read is followed (the batch's frames move with the clip by the net distance others moved it, also when they took the request's own move back), not refused, but a move in time, trim or split of that clip (its `from` or `duration`) is refused, never added to the other move; a move that only changes its track goes through; after a frame rate change every edit that carries frames is refused, naming `settings.fps` (`withFrameRate`), and any other edit goes through; a read in an older format is upgraded before comparing. A request's steps (`kinetic apply --request <id>`) share one read: its ledger (`apps/desktop/src/main/agent-requests.ts`, under the write lock) keeps the revision its last step left and every value others changed since the read, which stays theirs even when put back, until the agent reads again. Each read has its own id (`newReadId` in `apps/desktop/src/main/revisions.ts`): the revision, `-` and 15 hex digits, the first 11 the time the read began. A `--base` id new to the request and newer than its ledger (`time`) is a read again and starts the request over, also when that step is refused, writes nothing or is a dry run; one the request was given or gave before is the same read and goes on with it (so it never writes over the user taking the request back, and frames of a clip others moved are refused, not moved along). One new to it but not newer (an unused read from before its last step) is refused `conflict.baseUnknown`, and so is the first read given to a ledger from before read ids or after the clock was set back: that refusal writes the ledger's time again, so the next read goes through. Known limit: a read from before the clock was set back passes for new once the clock has caught up with it. A bare revision (the first 16 digits alone) is still taken, and there Kinetic guesses: one new to the request, or the one of its last refusal (a dry run's too), is a read again, any other a repeat. **That leaves a gap for agents that give bare revisions** (#399): after a read again of a state the request already knew, a step can write over a value the user typed again since, and a new one whose step is refused does not start the request over. A step without `--base` and no ledger kept (a first step, or a lost one) is refused `conflict.baseUnknown`, never written unchecked.
- **ChangeResult** (`packages/project/src/change-result.ts`): `{ applied, changed, created, verify, warnings }` for every successful edit. `changed` and `created` are `{ id, name }` (so an agent learns the ids Kinetic made up), `warnings` are the validation warnings the change added.
- **ChangeBy** (`apps/desktop/src/shared/change-by.ts`): who made a change. An agent is `agent:<name>`, never one "ai": the History names it. Agents' changes are on the others track; `kinetic apply --as <name>` writes as that agent (default `kinetic apply`), and a batch's `label` names the change. A command an agent runs in the app (the MCP tools, later) goes through `runCommand(id, { by: "agent:<name>" })` in `apps/desktop/src/ui/commands/registry.ts`, so its synchronous part never counts as the user's: an extension's command it runs edits on the others track there. After the run's first `await` the agent is no longer visible, and an edit is judged by the owner's open runs and the last press (ADR 0007, Task 30C). Every agent write notes itself and keeps the project before and after it (`apps/desktop/src/main/agent-write.ts`, the newest 32 of each), so several that land before the app looks at the file are told one by one, each with its agent and request. They are named only when the notes lead from exactly the bytes the app knew to exactly the bytes it read: with another program's save among them, or a note or copy missing, the whole run is one outside edit (the safe direction). A note names one change, once, and never one made while the project was closed.

## What the user lets agents do

The user sets what agents may do in Settings > Agents, by category: "Agent Edits" (`kinetic apply`, and `kinetic settings set` or `reset` of a project setting) and "Agent Exports" (`kinetic export`), each Allowed (the default), Ask First or Blocked. Reading is never refused. A refused command prints one JSON shape, whatever refuses it ([apply](../generated/cli.md#apply)). Every agent path asks one gate, `agentAccess` in `apps/desktop/src/shared/agent-access.ts`, before it acts; the app's own UI never does ([settings](settings.md#what-agents-may-do-the-agents-section)).

- **Say who you are:** give `--as <name>` to `kinetic export` as to `kinetic apply`. `apply` is always an agent's write; `export` is checked only with a name, so one without it counts as the user's own.
- **Refused, nothing is read or written**, with one of three codes: `agentAccess.ask` (ask the user: they do it themselves or set it to Allowed; a yes in the chat is not enough), `agentAccess.blocked` (tell the user, don't work around it) and `agentAccess.unreadable` (Kinetic can't tell what the user chose: the message says why; when another program only holds the file for now, the fix is to try again). There is no option that skips it.
- **A dry run is refused too.** Its result is only good for a write that would be refused, and within a request it keeps a record in the project's `.kinetic`. Read the project (`kinetic inspect`) to tell the user what you would change.
- **A guard rail, not a security boundary.** An agent with a shell can edit the files directly. The refusal says what the user wants; respect it.

## Writing while others edit

You, the user and other agents can change one project at the same time. For each request:

1. Read the project (`kinetic inspect <dir> --json`) and keep its `revision`, whole: the `-` and the 15 digits after it say which read it was, and when.
2. Make every edit of the request with `kinetic apply <dir> <batch.json> --as <name> --request <id>`, one after another, not at once. After every read, not only the first, give the `--base <revision>` of your newest read until a step has been written, then leave it out. One id for the whole request: the user sees it as one row in the History and undoes it whole.
3. On `conflict.changedSince` or `conflict.baseUnknown`, nothing was written. Read the project again, decide again with what is there now, and give the `revision` of that read as `--base`. Never put back a value only to get your write through.
4. Only a read gives a base. A result has a `revision` only when nobody else changed anything since your read; when it is null and a warning names others' changes, read the project again before you give a `--base`.

## Settings

An agent reads and changes Kinetic's settings with `kinetic settings` ([CLI reference](../generated/cli.md#settings)), and through the same module with the MCP tools, later. Each setting's own level decides and no option of these turns it off (`kinetic apply` with a `setProjectPref` operation doesn't check it yet): `allowed` is read and written, `ask` is read and only the user changes it (the refusal names the row in Settings), `blocked` is only named. A refusal here always has a `fix`. How it stays safe beside the open app: [settings.md](settings.md#agents-and-the-command-line).

## Units

Inside Kinetic, time is whole frames (hard rule 1), and every operation takes frames. Each number an operation takes names its unit from one fixed list (`UNIT_WORDS` in `packages/engine/src/units.ts`, re-exported by `@kinetic/project`: frames, pixels, degrees, fraction 0–1, percent, place, frames per second, multiplier, count); seconds are refused for time. Component and modifier props use the same list: a number prop declares `unit`, and every prop a `title` and a `description` (see [Prop and modifier words](#prop-and-modifier-words)). Friendlier units for agents (seconds, "the middle") belong at the tool layer only, converted to frames before an operation runs, never in the operations themselves.

## Checking a change

Every operation says how to check its result (`about.verify`), and `ChangeResult.verify` fits it to the change's scope (`packages/project/src/frame-ranges.ts`): it narrows "frames" to the ranges touched, and raises it to "project" when the change reached the settings or the layers' order:

| `verify.kind` | Meaning | What to do |
|---|---|---|
| `none` | A name, a label, a group, a pref: nothing draws differently | Nothing |
| `frames` | `ranges`: the frames the change can show on, several when it touched clips far apart | Render those frames |
| `project` | Size, frame rate, length, background or layer order | Render across the project |
| `read` | An asset, an audio clip: nothing is drawn | Read the project back (`kinetic inspect`) |

`kinetic validate` checks the project but draws nothing. Drawing errors (a draw that throws, an impure call, a missing asset) appear only on frames that are drawn, so after an edit render the frames it touched (`kinetic render-frame <dir> --frame <n> --out <file.png>`) and read its clip errors. `kinetic apply --dry-run` works a change out without writing it, with the same checks and refusals (a request under way keeps the read and the refusal as for a real write); the ids of things it would create are its own, and the real write makes new ones, so never reuse a dry run's ids. There is no separate command that runs every check; it is revisited only if the evals show agents missing errors.

## Enforced

Checks that run in `npm run check:fast`, so they cost nothing per change.

Hard (no exceptions):

- **Every refusal has a code** and **no refusal shows a stack trace**: `refusalLint` over the real output of every documented refusal (`runAbout`), `packages/project/test/refusal-lint.test.ts`. `applyOperation` catches what an operation throws and gives its message only.
- **Internal operations are unreachable**: `publicOperationTypes` (the operation registry) leaves them out and `kinetic apply` refuses them (`operation.internal`); `packages/project/test/operation-about.test.ts` and `apps/desktop/test/unit/cli-apply.test.ts`.
- **Every change can be undone**: `applyOperation` refuses a change whose undo would be refused (hard rule 3), and the operation kit runs apply, undo and redo for every operation (`packages/project/test/operation-kit.ts`).

Defaults (exceptions allowed, each with a written reason):

- A refusal is about 200 characters at most, names the thing or field it is about, and says what would work.
- An exception is written on the documented refusal, `exceptions: { fix: "<why>" }` (rules: `length`, `names`, `fix`), and counted against `EXCEPTIONS_BUDGET` in the lint's test. The budget only shrinks: lower it when an exception goes.

Every public operation's `about` is checked by `aboutProblems` when it registers: a summary, `whenToUse` (naming the sibling operation where one exists: setProp vs setKeyframe, moveClip vs trimClip), `verify` (kind and a sentence), every payload member described with its unit, an example that is accepted and refusals that are refused. The [operations reference](../generated/operations.md) is generated from it.

## Agent tools

The MCP server (being built, #414) lists only what the tool registry holds (`apps/desktop/src/main/mcp/registry.ts`, ADR 0017). It holds `find`, `learn` and `check` so far (`apps/desktop/src/main/mcp/tools/`). A tool is declared with `defineTool` (`apps/desktop/src/main/mcp/tool.ts`) in a file of its own and added to `BUILT_IN` in the registry. `registerTool` refuses one that breaks a rule, and says what to change:

- **Coverage:** a purpose, a resource, a description of at most 4,000 characters, an access category (or `"reads"`) and at least one eval task. No two tools share both purpose and resource. Only `set_setting` may work the category out from the input: the setting decides it.
- **Input:** `z.strictObject` at every depth, every parameter described and of a type (`z.any()` is refused). Frames are named in the parameter (`from_frame`); any other number says its unit from `UNIT_WORDS` in its name or description, and seconds are refused. No bare `id`, `user` or `from`. The payloads of `edit`'s calls are left to the operations' own check, and the type and unit of `set_setting`'s `value` to the setting.
- **Output:** strict too, but a map by name is fine. Every id has its name beside it (`id` and `name`, `clip_id` and `clip_name`), except `read_id`, `request_id` and `cursor_id`. It must have a JSON schema as the client gets it, so no transforms.
- **Hints:** a tool that only reads is read-only and not destructive; any other is the reverse.
- **Names:** Kinetic's are bare (`find`), an extension's are `<owner>.<name>`. Two names that differ only by `.` and `_` are refused.

- **Example:** one input the tool takes, shown with every refusal of bad arguments.

**The server** is `kinetic mcp <folder>...` ([CLI reference](../generated/cli.md#mcp), `apps/desktop/src/main/mcp/server.ts`). `runTool` (`apps/desktop/src/main/mcp/run-tool.ts`) runs every tool, so a handler has none of this itself:

- **Input:** checked against the tool's schema. The MCP SDK only publishes that schema, because its own error has no code, fix or example.
- **Access:** asked before the handler, from the category the tool declares, with the settings read again. What changes or exports a project reaches a handler only in `context.can`, and only for the category that was allowed. Such a power (`apps/desktop/src/main/mcp/powers.ts`) asks again right before it acts, and does nothing once the call has ended. An edit may wait for another write, so it asks once more under the write lock (`allowed` of `applyCalls`): only the setting is read there, never a form shown, as every other write waits too. An arch rule lists what tool files and the files they share may import: add there only what reads or works something out. A tool that only reads gets none, and an access function that fails is a refusal.
- **Paths:** a tool takes its project folder only from `context.project()`, never from its input: `loadProjectFolder` reads any folder it is given. `context.project` gives a reachable project, `confine` (`apps/desktop/src/main/mcp/projects.ts`) a path inside it, with links followed. A project whose project file or `.kinetic` folder is a link out of its folder is refused here; the command line follows it. Edits and exports look again just before they start, an edit under the write lock. That leaves the moment between that look and the write: whoever can swap a folder for a link in it can already write there without Kinetic.
- **Refusals:** the whole text (code, cause, argument, fix, example), under 8,000 characters. A refusal shared with the command line gets the server's own fix from `FIXES` in `apps/desktop/src/main/mcp/run-tool.ts`; a test fails for an access, settings or write code that has none. An error inside Kinetic goes to diagnostics, and the agent gets `tool.failed` without its text.
- **Standard output** belongs to the protocol. Everything else the process prints goes to standard error.

**What every tool uses:**

- **Budgets:** every limit on what an agent is given is in `apps/desktop/src/main/mcp/budgets.ts`. A contract test (`apps/desktop/test/contract/mcp-tools.contract.test.ts`) holds each tool's plain call on 500 clips to it, and lints every refusal of its own. A new tool lists its refusals there.
- **Naming an item:** an argument that names a clip, a track or another item takes its id or exact name through `resolveItem` (`apps/desktop/src/main/mcp/items.ts`). Two of one name are refused, a component's name included, each listed with its kind, track and time, and the fix names the arguments that tell them apart (`narrow`).
- **Long answers:** `pagesOf` (`apps/desktop/src/main/mcp/pages.ts`) gives every item once and drops no value. A value too long for a page follows in parts. Each page has a cursor of its own, at random, that only the page before it gives: whoever has a page has had all before it. The pages of one `find` are of one state of the project; the 8 finds used last are kept.
- **What was shown:** `findPage` gives, beside the answer, the project's values that page added (named as the conflict rule names them) and the read it continues. `readerOf` (`apps/desktop/src/main/mcp/shown.ts`) works them out from the finished answer: it reads it back as an agent does, and counts a value only if that is what project.json holds. So a new field needs no claim of its own, only a way to be read back; until it has one, its item is never counted whole. What Kinetic has no word for is in `other`, never beside Kinetic's own words. `apps/desktop/test/unit/mcp-shown.test.ts` reads random projects beside a copy with one change.

**`learn`** explains Kinetic. Its topics (`apps/desktop/src/main/mcp/topics.ts`) are made from the registries, and the generated references and `kinetic learn` take their text from the same place: a new operation, component or modifier is a topic by itself. Topic text names no `kinetic` command, since an agent may not have one.

**Technique folders are provisional** (#350): they may change or go once a trial has shown whether they help. Everything about their format is in `apps/desktop/src/main/techniques.ts`; build nothing else on it. A project's `techniques` folder can hold folders with a SKILL.md. None come with Kinetic. They are other people's files: no link is followed, nothing is run, sizes and the list of files are limited, a name with a line break or another control character isn't used, and `learn` marks every page of them as the project's. A folder that becomes a link just while a file in it is opened is noticed nearly always, not always: a program that keeps swapping the two can, rarely, have a file outside the project read. Such a program could as well copy that file into the project.

**`check`** gives the problems `kinetic validate` gives. Only with a range does it draw, and its `note` always says what was drawn. A call takes at most 30 s, loading included: it starts no new frame after 25 s, and a frame cut off by the limit is a problem (`frame-unfinished`), never ok. One fault is one problem: clip errors are grouped by clip, kind and place, since a message can differ on each frame.

An **eval task** (`evals/mcp/load-task.ts`) names the project it starts from (a folder, or a function that writes one), what the user asks, and a `check` that says why a result is wrong. The app doesn't ship them, so registering a tool only checks that it names one; `apps/desktop/test/unit/mcp-registry.test.ts` loads the tasks of every registered tool, without a model.

## Prop and modifier words

Every `p.*()` takes `title` (Title Case, the Inspector's label: "Corner Radius"), `description` (one sentence, the Inspector's tooltip) and, for a number, `unit` (a word from `UNIT_WORDS`); `defineModifier` requires a `summary` (one sentence on what it does). The Inspector, agents and the [components reference](../generated/components.md) read these words; there is no second label table.
- **Refused when defined** (`propProblem`, so `defineComponent` and `defineModifier` throw, as `prop "w": …`): only the form of a word: a unit outside the list, a unit on a prop that is not a number, a title or description that is not text or is empty, a modifier without a summary. What a word says is not checked there: a project component's description may be about a clock's seconds hand, so it loads, with no warning either.
- **Required of the built-ins:** `componentMetadataProblems` and `modifierMetadataProblems` (`packages/engine/src/metadata.ts`) list every prop without a title, a description or (numbers) a unit, and every title, description or modifier summary that measures time in seconds; object fields count, and so do the fields of a list's item object; `packages/engine/test/metadata.test.ts` holds every built-in to none. Their words are strings keys too (next bullet), so the copy lint reads them by the slot they fill. A project's own components may leave the words out (they still load), and the Inspector falls back to the prop name.
- **Translation:** the words are plain English in the engine, which knows nothing of the app's strings, and the engine stays their one source. `npm run docs:gen` writes them into two generated strings areas, `apps/desktop/src/shared/strings/en/engine-components.ts` and `apps/desktop/src/shared/strings/en/engine-modifiers.ts` (`scripts/docs/engine-words.ts`), under the keys the Inspector reads, each derived only by `apps/desktop/src/shared/strings/engine-words.ts` (the generator and the app both call it): `components.<Name>.<prop>.title` (`label` slot) and `.description` (`tooltip`), `modifiers.<Type>.summary` (`description`) and `modifiers.<Type>.<prop>.title|description`; object fields by path (`<prop>.<field>`, a list's item object `<prop>.item.<field>`). So the copy lint, the key-usage check, the en-GB check and the language files cover them like any key, and `npm run docs:check` fails when an area is stale. A built-in word with a US spelling ("Color") needs its en-GB entry, by hand like any key; the en-GB test also checks that each UK text still matches the English apart from spelling, so a reworded built-in fails until its entry follows. A project component's words are the user's own and shown as they are. One helper decides what is shown, `apps/desktop/src/ui/prop-words.ts`: a built-in's key in the current language, then the engine's English, then the prop's name; a project component's own words, then the prop's name. A name both a built-in and a project component have reads as the built-in, the props an edit is checked against (`registryOf` in `@kinetic/project`; the render worker warns that the project's replaces it). A fallback name is never text an extension may show as its own. Extensions read it through `api.words` (kineticApi 0.7.0), and every field of `api.project.clipSections` carries its words from the same helper.
- **What the Inspector shows of a clip** comes from one engine function per kind of member, never from reading `clip.component`: `clipContentSections` (the clip source's content, ADR 0015) and `clipModifierSections` (`packages/engine/src/content-sections.ts`), pure and window-free, so the CLI and the MCP tools can give agents the same fields.

## Measured

Planned: fresh-agent evals, tasks an unfamiliar agent does with only the generated docs and the tool output, scored on success, steps and questions asked. A small baseline comes first, after release 3; the checks above stay the floor.

## Writing components

Component drawing and project editing are separate topics: this section is only about what a component's `draw()` may use. The runnable examples teach it best: `examples/hello-short/components/TitleSlam.ts` (timing from clip time, `bounds`) and `examples/hello-short/components/BarChart.ts`. The rules in prose are in [components](components.md).

A component draws in a worker, the same frame always the same way. Not here, use this instead:

| Not here | Use this | Refused by |
|---|---|---|
| The DOM (`document`, `window`, `Image`, `FontFace`) | The canvas `ctx`; assets through `h.image(id)` and `h.font(id)` | `draw-threw` clip error on a drawn frame (they don't exist in the worker) |
| `Date.now`, `new Date()`, `performance.now` | `time.frame`, `time.clipFrame`, `time.progress` | `impure-call` clip error on a drawn frame (`packages/engine/src/sandbox.ts`) |
| `Math.random`, `crypto.getRandomValues`, `crypto.randomUUID` | `time.random(n)` (seeded by the clip) | `impure-call` |
| Timers, `requestAnimationFrame`, an async `draw` | Draw synchronously from `time` | `impure-call`; a returned Promise is refused (`must be synchronous`) |
| `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts` | Files in the project folder, as assets | `impure-call` |
| Node built-ins, `electron` | Nothing: a component draws only | `component-build` problem when the component loads |
| Canvas features a worker's canvas lacks (`drawFocusIfNeeded`, `scrollPathIntoView`) | Plain drawing calls | `draw-threw` on a drawn frame |
| Seconds | Whole frames (`time.fps` converts a rate) | Told, not enforced |
| State kept between frames (a counter in a module variable) | Work it out from `time` alone | Told, not enforced until the frame-order check ([#218](https://github.com/cascadingdynamo/kinetic/issues/218)) |

Told, not enforced: seconds, state between frames. This list should only shrink.

## Plugins (later)

Plugins will ship their own AX through the manifest: docs, workflows, how to verify their results and eval tasks, within a per-plugin up-front budget, held to the same checks as the built-ins.
