# The MCP server (#400; settles #210 and #350)

Status: **accepted by the owner, 2026-12-16**, all twelve decisions and all twelve confirmations, with
the [qualifications](#the-owners-qualifications) below. Plan:
`docs/superpowers/plans/2026-12-15-mcp-server.md`. Decision record:
`docs/decisions/0017-agent-tool-registry.md`. What was checked, and what wasn't: [Sources](#sources).

## Summary

`kinetic mcp` lets an AI app such as Claude Code work in a Kinetic project directly, with Kinetic
open or closed. It runs unseen, on your computer only. The agent's changes show up in History under
its name, one entry for each thing you asked for.

The agent gets eight tools: find things, learn how something is done, edit, check, look at frames,
export, and list or change settings. They use the code the app and the `kinetic` commands use.

- **Your changes are protected.** An edit that would replace something you changed since the agent
  last saw it is refused.
- **You can be asked first** without an AI panel in Kinetic: your AI app shows the question.
- **The biggest risk is Windows.** The plain way to connect may not work there, so it is tested
  before anything else is built.

## Decisions

Every recommendation here and every item in the list below it is accepted.

| # | Question | Recommended, and its cost | Alternative, and what changes |
|---|---|---|---|
| D1 | How does it run? | As its own hidden program beside the app. It can't see what you have selected. **On Windows a small script inside Kinetic** passes messages between the AI app and Kinetic: tested, and simpler than the extra program this decision allowed for | Inside the open app: the agent could see your selection, but Kinetic must be open, and every system needs that message channel |
| D2 | How many tools? | Eight, each for a whole job. The agent looks up the details of an edit when it needs them | One for each kind of edit, 27 now: nothing to look up, but a long list in every conversation and more steps per change |
| D3 | How does Kinetic know what an agent has seen (#399)? | Each look at the project gets its own number. The agent hands it back when it edits or looks again. An edit without one is refused; a look without one can cost an extra refusal. A number Kinetic no longer knows means the agent must look again before it may replace anything. One gap stays: after a restart, if the number is left out. On the command line, the gap closes only for agents that use the number | Kinetic keeps track alone: nothing to hand back, but two calls sent together, or two helpers of one agent, could replace your change unnoticed |
| D4 | What may an agent replace? | Anything except what someone else changed since the agent last saw it. It may replace an older value it never looked at; Undo takes that back | Only what it has looked at: safer for old values, but ordinary edits need an extra call |
| D5 | What if an agent sends two edits at once (#398)? | Kinetic runs them one after the other, and History keeps the agent's name on both. Changes how the app records outside edits, so it needs careful review | Only tell agents not to: nothing to build, but History can still lose the name |
| D6 | How are you asked? | Your AI app shows a question that covers one action. Some apps wait only 60 to 90 seconds. If yours can't ask, the action is refused | Wait for cards inside Kinetic (#23): until then Ask First would always refuse |
| D7 | Which folders can it reach? | Only project folders named in the setup text you paste into your AI app. You add a line for each new project | Any folder: no setup per project, but any project on your computer is in reach |
| D8 | How are creative techniques shared (#350)? | As folders with a text file that explains the technique. The format remains provisional after T3, so early folders may need rework. Kinetic reads folders you add and includes none of its own | Waiting for the trial would have avoided rework but left techniques out of the first release |
| D9 | Should Kinetic record where agents struggle (#74)? | Only in a mode for developers, off by default, kept on your computer. You learn nothing from ordinary use | Always on with an off switch: more to learn from, but it records everyone |
| D10 | When do we run tests that cost money? | By hand, and one round before a release that changes the tools agents use, for at most $2 (owner, 2026-12-17): [the rule](../../guide/ax.md#measured) | Before every release: catches more, costs more |
| D11 | Which AI apps can connect? | Current ones, and the older ones the official MCP package itself supports. Nothing extra is built for others | Current ones only: less testing, but apps that haven't updated can't connect |
| D12 | How much goes in the first release? | All eight tools, with a simpler `look`. **You asked for these, and they come in the release after:** comparing before and after, a view that follows a moving clip, showing one clip alone (#210), and the friction report (#74) | Everything at once: nothing waits, but the first release grows by two tasks and comes later |

**Also confirmed:**

1. **Fewer access rows than #103 named.** It named five: editing, exporting, publishing, files outside
   the project, and spending money, plus finer choices per action. Settings starts with **Agent
   Edits** and **Agent Exports**, both Allowed by default. **Files Outside the Project** comes with
   this server, Ask First by default. The other two come with the first feature that publishes or
   spends, and finer choices when a row covers more than one action.
2. **An agent can't change these rows through Kinetic's commands or tools.** If Kinetic can't read your choice, it refuses the agent.
3. **Reading is never asked about.** An agent can read everything in the folders you name, and your AI
   app sends what it reads to its AI provider.
4. **In the command line, Ask First always refuses,** trial runs included. There is no one to ask.
5. **Your AI app can be set to answer Kinetic's questions by itself.** Kinetic can't tell.
6. **This guides agents; it doesn't lock them out.** One that can run commands or edit files can
   change a project without Kinetic.
7. **No undo tool.** Undo stays yours. An agent corrects itself with another edit.
8. **No tool for writing component code.** Agents that can edit files do that as today. Others can only
   use the components a project already has.
9. **Agents that export outside the project with the `kinetic export --as` command will be refused**
   until you set Files Outside the Project to Allowed. That works today. The alternative: the row
   starts Allowed for exports, so nothing stops working, but an agent can save a video anywhere on your
   computer without asking.
10. **Through the server, an agent can replace only videos it made itself** since the server started, and
    Undo doesn't bring those back. Any other video is refused and the agent picks a new name, so old
    drafts can pile up. The alternative: it may replace any `.mp4` in the project folder that the
    project doesn't use, without asking, as `kinetic export` can today.
11. **An agent changes settings marked Allowed without asking.** Changes to app settings, and
    to settings a project keeps only on this computer, aren't in History, so Undo doesn't reach them. The agent is told the old value.
12. **Kinetic gets one new dependency:** the official MCP package, with what it needs.

### The owner's qualifications

1. **An expired read id forces a fresh look.** Where Kinetic can tell that an agent works from an id it
   can't honour, it refuses writes that could conflict until the agent has been shown the values again.
   Advice alone isn't enough. A new session is told apart from a stale one. No stored read chains. The
   limit about subagents that share a server is accepted for now (section 3).
2. **Older clients only as far as the SDK supports them.** No compatibility layer of our own.
3. **Honest words about access.** Kinetic enforces these permissions in its own commands and tools. It
   doesn't control what an external agent does with files, and it can't promise that a person answered
   a question an AI app showed. Code, docs and every text a user reads keep to that (section 4).
4. **Uncertain things are tested, not designed around:** the Windows spike, pictures, approval forms and
   the evals. Technique folders remain provisional after T3 (§7). What paid runs cost is
   measured before a recurring budget or a threshold is set.

## Goals

- An unfamiliar agent can find its way in a project, change it, see the result and export it, without
  asking the user a fact Kinetic knows (`docs/guide/ax.md`).
- One rule, one place: no second write path, conflict rule, refusal shape or access rule.
- The checklist in #210 is held by guards on the tool registry, so later tools inherit it.

## Non-goals

- Agent drafts (#401) and the "try to break it" review (#78): after the server.
- The in-app AI panel and its cards (#23), and knowing your selection or playhead (D1).
- Creating a project: waits for `kinetic new` (#229).
- Remote use and accounts.

## Anti-goals

- Replacing a value the user changed and the agent hasn't seen, with no refusal.
- An agent raising its own access, or one approval used twice or for anything but the action shown.
- A failed edit answered with an old picture that looks like success.
- Text inside a project presented to the agent as Kinetic's own instructions.

## What exists

- `applyCalls` (`apps/desktop/src/main/cli-apply.ts`): the checked, locked, all-or-nothing write, with
  request ledger, dry run, snapshot and the note that names the agent. It also checks
  a write without a base from the command's own first read (#405, merged).
- Revisions and ledgers (`revisions.ts`, `agent-requests.ts`); the pure conflict rule
  (`packages/project/src/conflicts.ts`).
- Access (#103, built): the one gate `agentAccess(category,
  stored)`, the settings `kinetic.agents.editing` and `kinetic.agents.exporting`, and the codes
  `agentAccess.ask`, `.blocked` and `.unreadable`. Every access refusal has a `fix`.
- Settings (#104, built):
  `listSettings`, `getSetting`, `setSetting` and `resetSetting` in
  `apps/desktop/src/main/agent-settings.ts`, which `kinetic settings` runs on. They print nothing and
  take no command-line text, so the server can call them. Their refusals are `setting.unknown`,
  `.blocked`, `.askFirst`, `.badValue`, `.needsProject`, `.notAProject`, `.busy`, `.fileNotReady`,
  `.fileUnusable`, `.prefsUnusable`, `.projectUnusable`, `.storedUnusable` and `.writeFailed`, each with a `fix`.
- `RenderHost` (`render-host.ts`): `inspect`, `renderFrame` (a PNG, clip errors, every clip's bounds)
  and `exportMp4` (progress, cancel, safe partial files), in a hidden window.
- Every public operation's `about`, and the shared `Refusal`, `ChangeResult` and `ChangeBy`.

## 1. How the server runs

- **Command:** `kinetic mcp <folder>...`, in the CLI's existing Electron mode: no window and no
  single-instance lock, so it runs beside the app and beside other servers.
- **Transport:** stdio, which the MCP security guidance recommends for local servers. No network port.
- **End:** the client closes the server's input; SIGTERM also works. An edit that has started writing
  ends whole. An export stops and removes its partial file.
- **SDK:** `@modelcontextprotocol/server` 2.x (2.5.0 today). It takes zod 4, as Kinetic does, and
  serves current and older clients. The older 1.x package stops at protocol 2025-11-25. **We support
  what it supports** and add no layer for other clients. Where an older client lacks something, such as
  a form, the usual refusal answers.
- **Fresh reads:** every call loads the project from disk. The hidden render window starts on first
  need and is kept.
- **The app open or closed:** one code path. An open app shows the edit as that agent's History entry;
  otherwise the snapshot taken before the write is the way back.
- **Standard output carries only the protocol.** Logs go to standard error and diagnostics.

### Windows and Linux

Tested on the installed packages (T4, [record](../spikes/2026-12-16-mcp-windows-stdin.md)):

- **Windows needs a go-between, but no second program.** Electron closes its own standard input there.
  The client starts `Kinetic.exe` in Electron's Node mode (`ELECTRON_RUN_AS_NODE=1`) with a small script
  from inside the app. The script starts Kinetic and passes bytes both ways over private pipes. It holds
  no rules. In the tests no message was lost or changed, and both processes always ended together.
- **What it costs:** one more process while the server runs, about 70 ms at the start, and Electron's
  Node mode (its RunAsNode fuse) has to stay on. It is on in Kinetic today. Anyone who can set Kinetic's
  environment can run scripts as `Kinetic.exe` while it is, so turning it off one day to harden the app
  would mean shipping a console program instead.
- **Linux needs no go-between.** But the MCP SDK's client passes on only a few variables, without
  `DISPLAY`, and Kinetic then doesn't start. The setup block has to cover that.

### Which projects

The folders in the command are the only ones the tools reach, after resolving links. At least one is
required, because clients differ in which folder they start a server from. `kinetic mcp --config
<folder>` prints the setup block with this install's path, the variables the client has to set and **that
project folder written out**.
`project` is optional in every tool while one project is reachable. MCP "roots" are deprecated and not
used.

### Who the agent is

The client's own name becomes `agent:<name>`, made to fit `AGENT_NAME`, or `agent:mcp` without one. It
labels History and is never a permission. The server adds a random part to each request id, so two
sessions that both choose `r1` stay apart.

## 2. The tools

- Times in and out are **whole frames**, named so (`from_frame`). `find` and `look` also show seconds.
- An item is described as people do, `"Title, 0:02–0:05, Text track"`, with its id beside it. Inputs
  that name a clip or track take the id or the exact name. Two matches are refused, listing each with
  its track and time.
- **Budgets to start with** (T5, which was to settle them, was [not run](#t1-and-t5-not-run-no-need-shown)): a default answer is at most 8,000 characters, about
  2,000 tokens; a `detailed` one 32,000; a tool description 4,000. A cut answer says how many items are
  missing and which argument narrows it.
- Schemas are strict. Results carry structured data and a short text form, except `look` (T2).

| Tool | Purpose | Access row | Read-only | Destructive |
|---|---|---|---|---|
| `find` | What is in the project | none | yes | no |
| `learn` | How to do something in Kinetic | none | yes | no |
| `edit` | Change the project | Agent Edits | no | yes |
| `check` | What is wrong with the project | none | yes | no |
| `look` | See frames | none | yes | no |
| `export` | Make the video file | Agent Exports | no | yes |
| `list_settings` | What settings there are | none | yes | no |
| `set_setting` | Change one setting | the setting's own level | no | yes |

"Destructive" is MCP's hint that a tool can replace things. It isn't our gate.

### Refusals

- **Our wrapper checks every tool's input.** Left to itself, the SDK answers a bad argument with its
  own text, without code, fix or example. So the SDK gets the strict schema to publish and passes the
  arguments through, and the wrapper checks them. (2.5.0's source allows this: it calls only the
  schema's own `validate`.)
- **Some answers stay the SDK's** (found in Task 6). An unknown tool name, a malformed call, or
  `arguments` that aren't an object get its protocol error, not our refusal: the protocol itself asks
  for an object. A call still running when the input closes gets no answer.
- **The whole refusal is in the text:** code, cause, field, fix, example. It is marked `isError` and
  stays under 8,000 characters, because Claude Code cuts error text above about 11,000. It lists at
  most 20 values and says how many more there are.
- **The words fit the tool.** The conflict rule's "use its revision as your base" is for the command
  line. Here it says: "Call find for clip "Title", then edit with the new read_id." The rule gives the
  facts and each surface its own fix.
- **Access and settings refusals need the same.** Built for the command line, they name `--project
  <dir>`, `kinetic validate` and the field `id`. Here the code and the facts stay, and the server gives
  its own fix and its own argument names (`project`, `setting_id`).

### `find`

In: `project?`, `query?` (name, text or component), `item?` (one item, by id or exact name), `from_frame?`, `to_frame?`, `track?`, `kind?`
(clip, track, asset, component), `changed_by_others?`, `response_format?` (`concise` or `detailed`),
`values_at_frames?` (with `item`, a clip), `cursor?`, `read_id?` (the last one the agent got, to continue from). With no filter it gives the
overview: size, frame rate, length, tracks, counts and the first clips. Out: `read_id`, `items`, `more?`.

```json
{ "query": "title", "response_format": "detailed", "read_id": "rd_4c1d0e7fa2b39586_02be" }
```
```json
{ "read_id": "rd_4c1d0e7fa2b39586_91c2",
  "items": [{ "id": "title", "name": "Title", "where": "Title, 0:00–0:03, Text track",
    "from_frame": 0, "to_frame": 89, "component": "Text", "source": "built-in",
    "props": { "text": "Hello", "size": { "keys": [
      { "at_frame": 0, "value": 80, "easing": "easeOutQuad" }, { "at_frame": 12, "value": 120 }] } } }] }
```

`detailed` gives every key with its value and **how it moves to the next one**, the component's source
file, and the props that can be edited. `changed_by_others: true` gives, in full, everything that is unseen for this
chain: what someone else changed, or, on a chain that starts from "nothing seen", every value not shown
yet. Removed items, tracks, project settings and assets are included. `query`, `track` and the frame
range narrow it. It is
the call to make after a conflict, and takes several pages when much changed. A value too long for one
answer is paged on its own, so every value can be seen.

`values_at_frames` gives what a clip is drawn with at those frames: every prop and transform value after
keys and easing, worked out by the code that draws (#499). Motion inside a component's code isn't in
them (#416).

On the command line, `kinetic inspect` already gives the whole project, and with `--clip` one clip's
values at frames. It has no filters; a filtered form is **not planned** until a trial needs one.

### `learn`

In: `project?` (for its techniques), `topic?` (an operation, component, modifier, guide or technique), `query?`, `cursor?`. Nothing
gives a short index. Out: `title`, `summary`, `body`, `example?`, `source` (`kinetic` or `project`),
`more?`; for the index, `topics`.

```json
{ "topic": "operation:moveClip" }
```
```json
{ "title": "moveClip", "source": "kinetic", "summary": "Move a clip in time or to another track.",
  "body": "…when to use it, each member with its unit, its refusals…",
  "example": { "type": "moveClip", "payload": { "clip": "title", "from": 30 } } }
```

It reads what the generated docs are made from. `edit` lists the operation names, and a wrong payload
is refused with a valid example. T1 was to compare this with putting all 27 schemas in `edit`
([not run](#t1-and-t5-not-run-no-need-shown)). The command line gets `kinetic learn`.

### `edit`

In: `project?`, `read_id`, `request_id`, `label?`, `calls` (1 to 500 operation calls), `dry_run?`.
Out: `saved` (whether the project was written), then the shared `ChangeResult`. After a dry run `saved` is false,
`would_apply` stands in place of `applied`, and there is no `verify`. `applied` is there only when
something was written. A `note` says why nothing was written.

- `read_id`: from the agent's own latest `find`. An edit gives no new one.
- `request_id`: one for everything done for one user message, so it is one History entry and one Undo.
  It only groups: an edit sent twice runs twice.
- A member that an operation doesn't have is refused, never dropped.
- Edits run in the order their calls came in, one queue for the whole server.
- `warnings` come before the lists of ids. When the answer is too long, warnings are cut first, down to
  about 2,000 characters, then the ids; `left_out` counts what is missing of each list.
  The project's own settings are never in `changed`.

```json
{ "read_id": "rd_4c1d0e7fa2b39586_91c2", "request_id": "bigger-title", "label": "Make the title bigger",
  "calls": [{ "type": "setProp", "payload": { "clip": "title", "path": ["props", "size"], "value": 160 } }] }
```
```json
{ "saved": true, "applied": 1, "warnings": [], "changed": [{ "id": "title", "name": "Title" }], "created": [],
  "verify": { "kind": "frames", "ranges": [{ "from_frame": 0, "to_frame": 89 }] } }
```

### `check`

In: `project?`, `from_frame?`, `to_frame?`. Out: `ok`, with a range `complete` and `checked` (its first and last frame), `problems` (with a fix where one is known),
`muted`. With a range it also draws those frames and reports clips that fail; after 30 s it stops and gives `next_from_frame`. Without one it draws
nothing, as `kinetic validate`, and says so.

```json
{ "from_frame": 0, "to_frame": 89 }
```
```json
{ "ok": false, "complete": true, "note": "Drawn: frames 0 to 89.",
  "checked": { "from_frame": 0, "to_frame": 89 }, "drawn_frames": 90, "problems": [{ "code": "draw-threw",
  "clip": { "id": "bars", "name": "Bars" }, "at_frame": 42, "message": "values is empty" }] }
```

It says whether Kinetic can play the project, not whether it looks right, and points to `look`.

### `look`

In: `project?`, and one of `frames` (up to 16), a range (`from_frame`, `to_frame`, `every_frames`), or
`at: "changes"` (the frames before, at and after each cut and key in a range). Options: `crop` (a fixed
box) and `safe_zone`.

Out: one labelled picture, a strip when there are several frames, then text: the exact frames drawn,
their times, a hash of the component code, clip errors, each clip's bounds, and the clips that leave
the safe zone. Safe zones stay suggestions, never problems (owner, 2026-12-02).

```json
{ "from_frame": 324, "to_frame": 338, "every_frames": 1, "crop": { "x": 400, "y": 200, "width": 640, "height": 640 } }
```
```text
[picture: 15 cells, each labelled with its frame and time]
Frames 324–338 (0:10.8–0:11.3), cropped. No clip errors. Component code 91bc04de.
```

- A failed render returns the error and no picture.
- The command line gets the same strip as `kinetic contact-sheet` (#233).
- **In the release after** (D12): the same frames before and after an edit, a crop that follows a clip,
  that crop with the full frame inset, and showing or hiding chosen clips without changing the project.
  "Before" covers project.json only. Both sides use today's component code and asset files.
  The answer reports changed inputs and gaps in the comparison with the earlier find (#417).
- **Not planned here:** a loop that plays at normal speed, other frame sizes side by side, contact
  points, audio analysis. They stay in #233, #2 and #14.

### `export`

In: `project?`, `out_file` (relative to the project folder), `overwrite?`. Out: `file`, `seconds`,
`problems`, `clip_errors`. It reports progress, and cancelling the call stops it.

```json
{ "out_file": "exports/draft-2.mp4" }
```
```json
{ "file": "exports/draft-2.mp4", "seconds": 32, "problems": [], "clip_errors": [] }
```

- **It writes only names that end in `.mp4`,** and **never a file the project uses**, even with
  `overwrite`. A video in the project can be an asset, so this is checked against the resolved files.
- **Another existing file** is replaced only with `overwrite`, and only if this server made it and nobody
  changed it since. A new video never replaces a file made meanwhile (but on a drive without hard
  links, in the moment of the rename). Otherwise the refusal suggests a free name. After a restart the server has made
  nothing yet.
- Outside the project folder it also needs Files Outside the Project.
- **Its folder must be there:** `export` makes none. On Windows a name that stands for a stream or a
  device is refused.
- **All of this is checked again** when the video is written but doesn't have its name yet, the user's
  setting included. On a no, no file is left.

### Resources and prompts

None in v1. Clients differ in whether the agent itself can reach resources; a tool works everywhere.
The server's `instructions` (at most 4,000 characters) give the workflow: find, edit, look, and what to
do on a conflict.

## 3. Reads, edits and requests

### The rule (D4)

**An edit is refused only where it would replace a value that someone else changed since this agent last
saw it, or, after an expired id, one it hasn't been shown.** In a session with no expired id, a value the
agent never saw, and that nobody changed since the server's first `find`, may be written.
The cost: an agent can replace an older value it never looked at. Undo takes it back. This is the rule
`kinetic apply` has, with "last saw" made exact for reads that show only part of a project.

**Supporting evidence (2026-12-17).** An independent investigation of MCP servers tested Kinetic v0.43.0
and v0.44.0 directly and confirmed this protection: an edit didn't overwrite a change made in between
that its agent hadn't actually seen. That supports keeping the chain of reads. It doesn't lift the limits
listed below.

### Why the agent passes `read_id`

An id stands for one chain of reads: what this `find` showed, plus everything the id it continued from
stood for. The agent passes its own newest id to `find` and to `edit`, and the server adds the reads
up. Without ids it would have to guess what an agent knew when it wrote an edit.

**While the server runs, a wrong id costs a call, not a change.** An edit without an id, or with an
unknown one, is refused with what to call. An older id, or a `find` without one, only leaves more
unseen. The cost is one optional argument, and an occasional extra refusal after finds sent in
parallel, because each continues from the same id and neither covers the other.

**What it doesn't protect:**

- **After a restart,** the server has forgotten the chain. The id therefore names the last project
  state in which nothing was unseen for it, which the server keeps as a revision. A `find` with the old
  id starts from that state: everything changed since is unseen, the agent's own edits included, until
  shown. So is every value that differs in any other revision kept: the agent may have seen that one
  before the user put the value back. It costs a look at what changed shortly before, too. A state that
  is no longer among the 32 kept can't tell. If that revision is gone, or any kept one can't be read,
  the id has expired (below). **If the id is left out** and nothing else shows that the session is an
  old one, it looks like a new session, and the agent can replace a change it last saw the old value of.
- **An id given without one, before an expired id came,** names a project state. After yet another
  restart it starts from that state, so what its agent had missed before it isn't unseen any more.
  Closing this would mean storing chains.
- **An id passed from one agent to another** counts as if the second had seen it all.
- **Subagents of one server can replace each other's work,** because the server's own edits count as
  known. The instructions say to give each its own clips and its own chain.

### An expired id

An id is **expired** when the server didn't give it out, or no longer remembers it, and can't start from
the revision it names (the newest 32 are kept). So is one it can't read.

- **An `edit` with any id this server doesn't know is refused,** expired or not, and nothing is written.
  The refusal (`read.expired`) gives the next call: `find`, for the items the edit touches, with the
  same id.
- **A `find` with an expired id works, but its chain starts from "nothing seen":** every value the project
  has counts as unseen until a `find` on that chain shows it. An edit that would replace one is refused
  with `read.refresh`, which names the values and the `find` that shows them. An edit that only adds a
  new clip, track or asset replaces nothing, so it passes. A new key or modifier changes a clip that
  exists, so that value or clip must have been shown.
- **Until everything has been shown, an id on such a chain names no state.** After another restart it is
  expired again, never taken for a good one.
- **The way out always ends.** Both refusals give one complete `find` call that shows the values in
  full: a `detailed` one for a single item, else `changed_by_others`, narrowed to the track or frames the
  edit touches where that covers it. Once its last page is read, the same edit passes, unless someone
  changed one of its values meanwhile. An edit of the whole project needs the whole project's pages. Only an id
  over 200 characters, or a very long name, is never shown whole: an edit that needs it is refused with
  that reason, and the agent is told to leave it and tell the user.
- **Leaving the id out afterwards doesn't help.** Once the server has been given an expired id for a
  project, every chain started without an id there, **earlier ones included**, counts only what its own
  finds showed, for as long as the server runs. The same goes for an old id whose revision is kept, and
  for a `find` cursor of an older server. Each counts as soon as a call gives it, also when that call is
  refused for something else.
- **A new session** is a server that was never given an id it doesn't know. Its first `find` starts
  fresh, with no extra refusals. An empty id counts as left out. An id this server gave for another of
  its projects is refused, names that project, and marks nothing as expired. An id from another server
  can't be told from an old one, so it is treated as one: that costs extra looks, never a change.

**The cost:** after a long break or a restart an agent may have to look again at a value nobody changed,
because Kinetic can't tell. Nothing about a chain is stored, only the revisions kept today.

**Large projects forget ids sooner.** The server remembers about 200,000 unseen values for each project,
and a `find` without an id counts every value it didn't show. In a project with 1,500 clips one overview
is 36 pages, and only the newest 14 ids of an untouched project are still known at its end. An older
one is refused with the `find` to call. It costs calls, never a change.

### How reads add up

The server keeps one record per project, in memory: what others changed since its first `find`, and
which of it each id has been shown. This record replaces the request ledger's check for edits through
the server; the request id only groups History. So there are never two answers.

| Case | What happens |
|---|---|
| A `find` with an id | The new id covers that chain and what this `find` showed |
| A `find` with an expired id, or without one after an expired id was seen | Nothing counts as seen but what it showed, changed or not |
| A `find` without one, in a new session | Its id covers only what it showed. All else that others changed since the server's first `find` is unseen |
| Several requests | An id stays good. A new request needs no new `find` |
| Pages of one `find` | One snapshot of the project. Each page has its own id, continuing the last page's, so an edit sent with page 2 doesn't count page 2 |
| Values shown | `concise` shows name, place, timing and component; `detailed` also every value. One cut short or paged counts once its last part is shown |
| Edits by this server | Known to every chain |
| A change put back, or an Undo by the user | Unseen until shown, also after a restart while the state between is kept |
| `look`, `check`, `learn`, a dry run, a refusal | Never count as reading. Sending a refused edit again is refused again |
| A save between the check and the write | Compared again under the write lock, from the last state the server knew, with what was already unseen |

**Values that aren't simple:**

- **Order and place:** a track's order is seen when one `find`, or the chained pages of one, lists the
  whole track; a clip's place when the clip is listed.
- **A clip someone moved:** edits inside it follow the move, as today, until a `find` shows its new
  timing. Moving, trimming or splitting it is refused.
- **A clip whose component was swapped,** or a modifier whose type was: an edit of its props is refused
  until a `find` shows it (#432). Its place, name and transform can still be edited.
- **More than 256 changed values:** today that counts as the whole project. The server's record has no
  such limit, so each clip can still be cleared by seeing it; only the list in the refusal is cut.
- **A project replaced by something Kinetic can't compare:** every id given before it counts as
  expired, so the rules above apply: edits are refused until a `find`, and every chain then starts from
  "nothing seen".
- **A changed frame rate:** refuses every edit that holds frames until a `find` shows the new rate.
  Every `find` shows it. Clip timings it rewrote stay unseen until shown, which on a big project takes
  several pages of `changed_by_others`.
- **Edits that touch many clips** (closing a gap, changing the frame rate): refused if any one of those
  clips has an unseen change it would replace. `changed_by_others` shows them, in pages if needed.

### On the command line (#399, #402)

- `kinetic inspect`, and `kinetic apply` where it gives a revision to go on from, print
  `<revision>-<15 hex>`: the first 11 digits are the time the read began, the last 4 are random.
  `--base` takes it.
- An id the request doesn't know, and that is newer than the request's last step, is a new read and
  starts it over, **even if that step is refused**, which fixes #402. One it knows goes on with the
  request. **An older one it doesn't know is refused** (`conflict.baseUnknown`): two reads before the
  first step, then the unused one after the user undid the step, would else write over that undo.
- The same refusal comes once after the computer's clock was set back, and for a ledger from before
  read ids; the next read goes through. Known limit: a read from before the clock was set back passes
  for new once the clock has caught up with it.
- A refusal gives no revision: used as a base without a read, it would pass over changes the refusal
  doesn't name.
- `refusedAt` is used only for a bare revision, where it guesses that the project was read again. With
  a read id there is nothing to guess: **an id already seen is the same read**, also when its revision
  equals `refusedAt`, so it goes on and is refused again. It may come after a newer read the request
  wasn't given, so frames of a clip others moved are refused, not moved along.
- A bare revision is still taken and behaves as today, **so #399 stays possible for agents that pass
  one**. It is closed for agents that pass the new id. Through the server it is closed except after a restart with the id left out, as above.

### Parallel calls (#398)

- The server runs edits of one project in the order they arrive. Reads and renders aren't held up. The
  write lock still covers other processes.
- Today one note names only the last write. Notes become a chain of the newest 32. The app walks it from
  the state it knew and records each step with its agent and request.
- **Every agent write keeps the revision it started from and the one it leaves.** Today it does so only
  for some writes, which would leave gaps. If a link or revision is missing, the app records one
  outside edit, as now.
- A dry run compares project.json again, under the lock, before it writes the ledger.

### Stopping

The user stops the agent in its own client. The cancelled call writes nothing more, and Undo Agent
Change takes back what landed. A Stop button in Kinetic needs the panel (#23).

## 4. Access and approval (#103)

`agentAccess` answers for the CLI and the server, before a tool runs. **Settings are the exception:**
whether a setting is an edit of the project depends on the setting, so `agent-settings.ts` asks the gate
itself. The server's wrapper doesn't ask a second time for `set_setting`.

| Level | What happens |
|---|---|
| Allowed | The tool runs |
| Ask First, and the client says it can show a form | It shows one. The tool runs only on Allow Once |
| Ask First, no form | Refused `agentAccess.ask` |
| Blocked | Refused `agentAccess.blocked` |
| The choice can't be read, or must be made again because Kinetic repaired its settings | Refused `agentAccess.unreadable` |

- **Files Outside the Project** (`kinetic.agents.outsideFiles`, Ask First) is a new category, built with
  `export`. It also covers `kinetic export --as` (item 9 to confirm). The built code needs two changes
  for it: every category now starts at Allowed, so a category must be able to name its own default; and
  a command names one category, while an export outside the project needs two. The strictest answer wins.
- **The wording in Settings changes when forms exist.** Today each row says "Ask First has the agent ask
  you, and stops it until you choose Allowed here." With a form that is only half true: you can also
  allow one action in your AI app. Without one it stays true, and on the command line always.
- **The form** has one or two sentences built by Kinetic (`"claude-code" wants to change 1 clip
  ("Badge") in "Moon Mail".`) and one required choice, Allow Once or Don't Allow. Text from the agent or
  the project is quoted and shortened. It names up to three clips for each of change, add and remove,
  by the names the Timeline shows before the edit, then "and N more" (#451); clips shown with one name
  are one name with their number (`2 × "Badge"`). One action that needs two rows is asked once.
- **The counts come from a preview inside Kinetic that is never returned to the agent.** Under Ask
  First a dry run is refused, as on the command line. An edit that would be refused anyway is refused
  without asking you.
- **One approval, one action.** The signed state holds a one-time id, the exact arguments and the
  project's revision, and lasts 10 minutes. The id is marked used before the action starts, and used
  ids are remembered until they expire, so an approved export can't be replayed. Another argument, a
  changed project or a used id asks again.
- **Passing an approval on.** For `edit` and `export` the wrapper runs the tool once the answer is Allow
  Once. `setSetting` is different: it refuses Ask First by itself, both for Agent Edits and for a
  setting whose own level is `ask`, and today nothing can tell it that the AI app sent Allow Once. It gets an
  optional approval that only the server's approval code can make, good for one call, one setting and
  one value. It turns Ask First into yes and nothing else: Blocked and unreadable still refuse, and both
  levels are read again at the write. **The command line can't pass one:** it has no option for it, and
  a check fails if any code outside the server makes an approval.
- **Our handler checks the state,** not the SDK's hook, which answers a bad state with a protocol error
  the agent can't act on.
- **Time:** Anthropic says to plan for 60 seconds in Claude Code on the web and 90 in chat. A late
  answer may never arrive, so nothing has happened and the agent is told the question went unanswered.
- **What an approval proves:** that the AI app sent Allow Once. Some apps can answer by themselves, and
  Kinetic can't tell. So no text, log or History entry says that a person approved. The same honesty
  holds for the rows: they decide what Kinetic does for an agent, not what the agent can do to files.
- Anything but Allow Once is a no: closed, empty, or the wrong type. Unattended runs have no one to ask.
- **Later (#23):** a card in Kinetic shows the same prepared question.

## 5. Settings (#104)

The server calls the functions `kinetic settings` runs on, so both give the same answers. Each setting
has its own level: `allowed` is read and written, `ask` is read and only written after your AI app sends Allow Once,
`blocked` is only named.

- `list_settings`: in `query?`, `setting_id?`, `cursor?`. Without `setting_id`, each setting's id, name,
  value and level; with it, also what it does, scope, accepted values, default and whether a value is
  stored. `query`, `cursor` and the short form are the tool's own, over the list `listSettings` gives:
  the list is short today, but extensions will add to it.
- **Blocked settings are listed by name, with no value,** as `kinetic settings` does. An agent asked to
  change one then knows that it exists and that only the user can, and says so, instead of searching or
  trying another way. Hiding them protects nothing: the names are in the public docs.
- `set_setting`: in `setting_id`, and `value` or `reset: true`. Out: the setting, its old and new value,
  whether anything was written, whether it needs a restart, and a note on when it shows.

```json
{ "setting_id": "kinetic.editing.timeFormat", "value": "frames" }
```
```json
{ "setting": { "id": "kinetic.editing.timeFormat", "name": "Time Format" },
  "old_value": "seconds", "new_value": "frames", "written": true, "restart": false }
```

**What the built functions still need for this:**

- **The old value.** `setSetting` returns only the new one. Item 11 to confirm promises the old one,
  because Undo doesn't reach app settings. It must be the value the write itself replaced, read under the
  same lock, not one read before it.
- **An approval for one call** (section 4), and a way to learn whether a write would be refused anyway
  before asking you. Today the Ask First answer comes before the value is checked.
- **`read_id` and `request_id` for a project setting.** Such a write is an edit: it follows Agent Edits,
  it must not replace a change the agent hasn't seen, and it belongs to its request in History. Today
  `setSetting` passes on only the agent's name. **No setting is stored in project.json yet**, so this is
  needed with the first one that is.
- **No way around through `edit`.** Its `setProjectPref` operation follows the setting's own level, in `kinetic
  apply` too (#406). An extension's setting is known only in the app's window, so its level isn't checked.

## 6. Safe zones (#88)

`look` reports clips that leave a zone, so the pure core moves to `packages/project` first. v1 offers the
built-in zones. Your own sets need a confined reader of your user folder: **open**, in #8.

## 7. Technique folders (#350)

- **Where v1 looks:** `techniques/` in the project, for folders you add. **None come with the first
  release.** Nothing is downloaded.
- **What it reads:** a folder with a `SKILL.md` file, laid out as
  [Agent Skills](https://agentskills.io/specification) are. The format remains provisional.
  The decision after T3 (#415) was to keep the existing listing without expanding it.
- **What it does:** `learn` lists name and summary, then gives one file at a time as text.
- **Reading never grants running.** Scripts are text. A folder's example changes nothing until the agent
  makes an ordinary `edit`. Its component code runs only once it is in the project, in the same sandbox
  as any component.
- **What a folder may hold:** a preview, the editable project, notes on timing and controls, a revision
  exercise, frame lists and crops for `look`, review questions, examples of failure.
- **Creators must be able to revise the result** (#351). T3 did not settle that question.
  **Reusable motion** (#352) is saved from a project, not taught. It gets its own design.

## 8. Friction (#74), in the release after

- **Development mode only:** `kinetic mcp --dev`. Outside it nothing is recorded and no extra tool
  exists. Later, a plugin loaded from a local folder is in this mode for its own tools.
- **Recorded, locally:** tool, refusal code, rejected field names, retries, time, and calls until the
  first success. Never values, project text or paths.
- **`report_friction`** (tool, kind, a note of at most 500 characters) exists only in this mode.
- **`kinetic friction`** prints the report by tool and version, to copy. Drafting an issue on a plugin's
  repository waits for plugins.

## 9. Ending the app (#124)

The server is a separate process: quitting Kinetic doesn't stop it, and v1 doesn't need the app's
agent-stop step. Both write whole files under one lock and read the file again inside it. The plan tests
an agent's write landing while the app quits. #124 stays open for the first agent that runs inside it.

## 10. Tools from extensions

One registry (ADR 0017). An extension's tool is named `<owner>.<name>`, picks one of Kinetic's
categories and passes the same guards. What agents use from an extension is data or code that runs
without the window. **v1 opens no door for them**: there is no plugin format yet (ADR 0007). Claude Code
replaces dots in some tool names with `_`, so two names that differ only there are refused.

## 11. Security and trust

- **Project text is data.** Results carry it in named fields, never in tool descriptions or server
  instructions, and `learn` marks what came from the project. This reduces prompt injection; it can't
  rule it out.
- **Paths** are checked after resolving links, for every read and write. A project whose `project.json`
  or `.kinetic` leads out of its folder is refused; the command line follows such links.
- **Approval answers, signed state and read ids come from the client** and are checked as untrusted.
- **Component code** runs where it does today: the render sandbox, with no network or file access.
- **Nothing leaves through Kinetic:** no port, no account. On Windows there may be a channel on this
  computer only (section 1).

## 12. Evals

Realistic tasks whose results a program can check. Each scores success, calls, tokens, refusals and
questions asked. A fifth is held out and never used for tuning.

- **Each tool's task is written with the tool** and checked without a model. Paid runs come later (D10).
- **Projects:** the shipped Example, the 500-clip fixture, and small ones made for a task. The Feature
  Showcase (#145, #146) joins when it ships.
- **The first one** (from #210): an unfamiliar cycling clip with one planted fault, and an unchanged
  control. Find the first bad contact, fix it in one undoable edit, show the same frames before and
  after. In the first release "before" is the agent's own earlier strip. The second aspect ratio waits:
  `look` can't change the frame size.
- Others: a conflict, an edit after a partial read, 500 clips, a setting, a blocked export, and an
  instruction hidden in a clip's text.
- A reviewer still judges whether motion looks right. Missed visual faults are counted apart.

| Trial | Question | Decides |
|---|---|---|
| T1 | `learn` plus refusals, or every schema in `edit`? Frames only, or seconds too? **[Not run](#t1-and-t5-not-run-no-need-shown)** | `edit`'s input |
| T2 | Which picture size and layout can a model read? Is a picture kept beside structured data? | `look`'s output |
| T3 | Does a technique folder help, and in which format? | The [completed trial](../../research/2026-12-17-technique-guidance.md) (#415) found no clear gain in how many known faults agents corrected. It did not compare folder formats. The listing in `learn` stays as it is |
| T4 | Does packaged Windows get its input from a client? Do the AppImage and `.deb` speak cleanly? **Done:** Windows through a go-between, Linux directly | D1 on Windows |
| T5 | Structured data or Markdown; the budgets. **[Not run](#t1-and-t5-not-run-no-need-shown)** | Result format |

**T2 was run once** (2026-12-16; its code is in the history, `evals/mcp/picture-trial.ts` at 0ef5b8cd):
Claude Code 2.1.348, headless, with only
Kinetic's server, model `claude-opus-5-5`. 12 calls in 13 turns took 48 s and cost $0.39 at list prices.
Codes read right, of 12, by their font size in a 1080 × 1920 frame, with their font size in the picture:

| Picture | Size | Tokens | 200 px | 80 px | 36 px |
|---|---|---|---|---|---|
| small grid | 962 × 616 | 770 | 12 (27.9 px) | 12 (11.2 px) | 5 (5.0 px) |
| small line | 1088 × 191 | 273 | 12 (15.3 px) | 11 (6.1 px) | 0 (2.7 px) |
| **middle grid** | 1382 × 864 | 1,550 | 12 (40.9 px) | 12 (16.3 px) | 12 (7.4 px) |
| middle line | 1568 × 261 | 560 | 12 (22.6 px) | 12 (9.0 px) | 0 (4.1 px) |
| large grid | 1652 × 2267 | 4,779 | 12 (74.7 px) | 12 (29.9 px) | 12 (13.4 px) |
| large line | 2576 × 410 | 1,380 | 12 (38.1 px) | 12 (15.2 px) | 12 (6.9 px) |

All 12 pictures arrived, and each scored the same alone and beside structured data. Of 432 codes 368 were
right, 64 were marked as unreadable and none was wrong.

- **Decision:** the middle grid (`STRIP` in `apps/desktop/src/main/frame-strip.ts`). It is the smallest
  grid in which everything was read. The large line also was, for a little less, but not every Claude
  model takes 2,576 pixels without making them smaller.
- **In use:** a font size of about 7 pixels in the picture was read, of 5 mostly not. With 16 frames of
  1080 × 1920 that is a font size of about 40 in the video, with 4 frames about 20. `look`'s note says so.
- **The picture stays without structured data.** In this version of Claude Code it arrived beside them too,
  so #54737 didn't show, but the rule asks for two clients and one was tested.
- **Limits:** this is evidence for a first default, no promise for other models. One run, one model, one
  client; bold sans-serif codes, white on one dark colour, in 12 portrait frames. It says nothing about
  thin or pale text, busy pictures, motion or judging a layout. No broader comparison is planned (owner).

### T1 and T5: not run, no need shown

Owner, 2026-12-17. In the three rounds of the [baseline](../../guide/ax.md#measured) agents passed 30 of
30 tasks, and the only refusals were the two a round that the tasks provoke. So finding commands through
`learn` and today's answers and budgets work reliably for the tested tasks, which is enough for now.

- **What this doesn't show:** that today's way of finding commands, or the answers' format, is the best
  one. No other was tried. The tasks are fairly easy, so a perfect score can't rank designs, and it was
  one model at one effort. Tokens for Arabic, Chinese and emoji weren't measured: the budgets count
  characters, and "about four to a token" probably fails there.
- **What would justify taking them up again:** agents fail or are refused more often on edits, they read
  much more text, or harder real work shows trouble with finding commands or with long answers.

## 13. Guards

From the owner's comment on #210. The first six run in `npm run check:fast`.

| # | Guard | How |
|---|---|---|
| 1 | Tool coverage | A purpose, a category (or "reads only") and an eval task. No two tools share a purpose and a resource |
| 2 | Schema lint | Every input parameter described and typed; frames in the name, any other unit in the name or the description; bare `id`, `user`, `from` refused; strict; a tool description at most 4,000 characters. Outputs should name frames too, which review checks, not this guard; the exceptions are `ChangeResult`'s `ranges: { from, to }` and the seconds that `find`, `look` and `export` show. `calls[].payload` is exempt: operations have `aboutProblems`. So are the type and unit of `set_setting`'s `value`: the setting decides them |
| 3 | Response budget | Every tool's default call on 500 clips stays in budget, and a cut answer says how to narrow. Drawing is stubbed |
| 4 | Names beside ids | An id in an output needs a name beside it. `read_id`, `request_id` and cursors (`cursor_id` too) are exempt |
| 5 | Errors | Every refusal, bad arguments included, has a code, a cause and a fix or example, fits the text limit and has no stack trace |
| 6 | Annotations | Both hints are set and agree with the category |
| 7 | Eval regression | Not in `check:fast`: it costs money. One round before a release that changes the tools agents use, held against a baseline of three. A task that fails again when repeated fails the round; more tokens are only looked into. [The rule](../../guide/ax.md#measured) |

## 14. Delivery

**Windows input** (T4) at once; after #103 and #104, **safer writes** that help without MCP; **a reading server**
with its registry and guards; **writing**, with the rule, `edit`, approval and settings; **seeing and
exporting**; **measuring and shipping**. The plan put D12's follow-ups and T3 after the first release.
`edit` never ships without the rule and the gate.

## Coverage

Every point raised. "Open" means this spec doesn't settle it. "Next release" means D12.

### #210, the checklist

| Point | Answer |
|---|---|
| Few workflow tools, one atomic `edit` | §2, D2 |
| Names over ids | §2; guard 4 |
| Context budget, filters, `response_format`, narrowing hints | §2; guard 3. The numbers are those to start with: T5 was not run (§12) |
| Actionable errors | §2, Refusals; guard 5 |
| Descriptions, units, clear names, strict schemas | §2; guard 2 |
| Annotations tied to #103 | §2 table; guard 6 |
| Evals from day one, held-out set, metrics | §12. Tasks from day one, paid runs later |
| Evals on the showcase and template projects (#145, #146) | §12. **Partly open**, #145: the Example is used; the Feature Showcase is parked |
| Namespacing, JSON or Markdown | Structured data and a short text form (§2); T5 was not run (§12). Names follow §10 |

### #210, the comments

| Point | Answer |
|---|---|
| Seven guards at one registry | §13, ADR 0017 |
| Guard 7: trigger and budget are the owner's | D10, guard 7: [the rule](../../guide/ax.md#measured) (#414) |
| Extension tools: one registry, `<owner>.<name>`, fixed categories | §10 |
| Agent-facing contributions are data or headless code; the line in ADR 0007 | §10; the plan's first task adds the line |
| Same behaviour with the app open or closed | §1 |
| Edits land as `agent:<name>` or `extension:<owner>` | §1. The second waits for plugins |
| Shared Refusal, ChangeResult, agent names | §2 |
| Include #350, #351, #352; folders work from the CLI; reading doesn't grant running | §7; `kinetic learn` |
| Discovery, preview and one reversible edit with an existing project | `learn`, `find`, `edit`. A preview is a file path in v1 |
| Moon Mail: find the beat | `find`, interpolation, source and editable props included. **Open**, #416: motion inside a component has no keys |
| Moon Mail: strip, range, fixed crop, cuts, exact frames | `look` |
| Moon Mail: following crop, full-frame inset, isolation, comparison | Next release |
| Moon Mail: normal-speed loop | **Open**, #233 |
| Moon Mail: declared relationships, layer order across frames | **Open**, needs #2 |
| Moon Mail: sizes and shots side by side | **Open**, #233 |
| Moon Mail: pin reads to project, components and assets | #417 pins project.json and [compares the bundle and asset metadata](../../guide/ax.md#agent-tools) in memory. A difference warns the agent. Only project.json participates in conflict checks. |
| Moon Mail: expected revision, what changed, nearest free frame, no old render | §3, existing refusals, `look` |
| Moon Mail: temporary visibility | Next release |
| Moon Mail: CLI and MCP use the same material | `kinetic learn`, `kinetic contact-sheet`. `find`'s filters are MCP only |
| Moon Mail: the first evaluation | §12, without its second aspect ratio |

### #350

| Point | Answer |
|---|---|
| Short index first, details when needed | §7, `learn` |
| Preview, project, source, assets, notes, exercise | §7 |
| Inspect intermediate frames and cuts | `look` |
| Review at playback speed | **Open**, #233. Until then the agent or user plays an export |
| Compare preview with export | **Open**, #418. `look` and export share the renderer, but no tool compares a frame with the finished video |
| Discover summaries, fetch on demand; works across clients and from the CLI | §7 |
| Existing operations and permissions; reading never authorizes | §7, §4 |
| Personal direction kept apart from techniques | [The user decides what the AI app may remember](../../guide/ax.md#personal-direction) (#419). `learn` writes nothing |
| Compatible version, capabilities and licence in the index | No additions after T3 (#415) |
| First evaluation, with and without the folder | T3 |
| Motion strip; frame lists, crops and review prompts | `look`; §7, as text |
| Isolation | Next release |
| Attachment overlay, scenery sweep | **Open**, #2 and #233 |
| Lighting and weight | A reviewer judges it from `look` |

Every open point above has an issue, so #210 and #350 are closed. #414 tracks the build.

### #400

| Point | Answer |
|---|---|
| Tool shape (#210) | §2, §13 |
| Techniques (#350) | §7, provisional format |
| Agent permissions (#103) | §4. Three categories are built. **Not yet:** publishing, spending money, finer choices per action |
| Approvals as inline cards (#23) | **Not in v1:** a form in the AI client instead. §4 |
| Settings tools (#104) | §5. The functions are built; §5 lists what the server still needs |
| Feedback (#74) | §8, next release |
| Safe-zone core (#88) | §6 |
| Read ids (#399) | §3. **Stays possible** for a bare revision on the command line, and through the server after a restart with the id left out |
| Parallel calls (#398) | §3 |

## Sources

Checked 2026-12-15:

- Protocol 2026-07-28: [changes](https://modelcontextprotocol.io/specification/2026-07-28/changelog) (no
  sessions, server-minted handles, roots deprecated),
  [tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools),
  [elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation),
  [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio),
  [security](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices).
- SDK: [asking for input](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/servers/input-required.md),
  [stdio](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/stdio.md), and
  the source of the published 2.5.0 package.
- Claude: [Claude Code and MCP](https://code.claude.com/docs/en/mcp) (forms, automatic answers, output
  limits), [forms in Claude](https://claude.com/docs/connectors/building/elicitation) (time limits).
- Electron: [#4218](https://github.com/electron/electron/issues/4218), closed in 2016.

**Not confirmed:**

- Whether the Windows go-between works on a desktop Windows 10 or 11, with antivirus, on ARM, or from a
  folder with spaces or non-ASCII letters. It was tested on Windows Server 2025 (T4).
- Whether clients other than Claude's show forms. The server decides from what each call says, so this
  changes what users see, not what is safe.
- How long Claude Code in a terminal waits for an answer. The limits above are for the web and chat.
- Whether a picture beside structured data reaches the model. Claude Code dropped it in
  [#54737](https://github.com/anthropics/claude-code/issues/54737), closed 2026-05-02. A bot had marked
  it a duplicate, and I found no proof of a fix. T2 saw it arrive in 2.1.348; other clients are open.
- Whether our own input checks work with every client. I read the SDK's source and ran nothing.
