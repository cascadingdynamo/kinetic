# The MCP server (#400; settles #210 and #350)

Status: **proposed, waiting for the owner.** No server code exists or starts before approval.
Plan: `docs/superpowers/plans/2026-12-15-mcp-server.md`. Decision record:
`docs/decisions/0017-agent-tool-registry.md`. Facts about MCP and its clients were checked on
2026-12-15; the links are in [Sources](#sources).

## Summary

`kinetic mcp` starts a small program that an AI client (Claude Code, for example) runs in the
background and talks to directly. It opens no window and no network port. It works with the app
open or closed, and its edits appear in an open app's History as that agent's, one row per request.

The agent gets **eight tools**, not one per operation: `find`, `learn`, `edit`, `check`, `look`,
`export`, `list_settings` and `set_setting`. They run the code the app and the `kinetic` commands
already run. `edit` takes a batch of operations and refuses to overwrite what you changed.

Three things are new:

- **Every read gets its own id.** That closes the rare overwrite in #399, for the CLI too.
- **An agent can only write what it has been shown.** Short answers save tokens, but an agent that
  saw half a project could overwrite a change in the other half without knowing. It is refused, and
  the refusal shows it the values.
- **Asking you works without an AI panel.** At "Ask first", your AI client shows the question. If it
  can't, the agent is refused and told what you can do.

## Decisions for you

Saying "accept all" takes every recommendation.

| # | Question | Recommended | Alternative, and what changes |
|---|---|---|---|
| D1 | How does the server run? | Its own hidden process, started by the AI client, writing through the same files and lock as `kinetic apply` | Inside the running app: the agent could see your selection and playhead, but it needs the app open and a channel into it. Adds a second way to write, and #124 becomes a requirement |
| D2 | How many tools? | Eight workflow tools | One per operation (27): familiar names, but a much longer list for the agent to carry, and more calls for one change |
| D3 | Does every read get its own id (#399)? | Yes, for the CLI and MCP | Keep the content hash: nothing to build, and the rare overwrite stays |
| D4 | What may an agent write after a partial read? | Only values it was shown; otherwise refused, with the values | Allow it: fewer calls, but it can overwrite a change it never saw |
| D5 | Two edits of one request at once (#398)? | The server runs them one after another, and the app learns to follow several writes in a row | Only tell agents not to: no code, and History can still lose the request's name |
| D6 | How do you approve an "Ask first" action? | A form in your AI client, for that one action. No form possible: refused | Wait for the in-app cards (#23): until then "Ask first" would mean "refused" everywhere |
| D7 | Which folders can it reach? | Only those named when it starts (by default, the project folder it starts in) | Any folder on the machine: less setup, much wider reach |
| D8 | Technique folders (#350)? | v1 finds and reads them as text through `learn`. The trial decides the format; Agent Skills (`SKILL.md`) is the first candidate | Fix the format now: faster, but it goes against #350's "leave it open until that trial" |
| D9 | Friction capture (#74)? | Only in a development mode, off by default, stored locally | Always on with a switch to turn it off: more data, but it records ordinary users |
| D10 | When do the paid evals run? | By hand, and before a release that changes a tool. Measure one baseline, then you set the spending cap | On every release: catches more, costs more. **I have no cost figure yet** |
| D11 | Which MCP versions? | The current one (2026-07-28) and older ones, through the official SDK 2.x | Only the current one: simpler to test, but older clients can't connect |

**Please also confirm** what #103 and #104 are being built on now:

- **Categories:** Editing (allowed), Exporting (allowed) and Files Outside the Project (ask first).
  Publishing and Spending Money are added with the first feature that does either, so no row in
  Settings does nothing.
- **Values:** Allowed, Ask First or Blocked, stored per user. An agent can never change them. A stored
  value that can't be read counts as Blocked.
- **Later:** a project that tightens access, and per-action overrides, wait until a category holds
  more than one action.
- **On the command line** there is no one to ask, so Ask First is a refusal that says what the user
  can do.
- **It is a guard rail, not a security boundary.** An agent that can run commands or edit files on
  your machine can change a project without Kinetic. The settings guide and Settings must not
  suggest otherwise.

## Goals

- An unfamiliar agent can find its way in a project, change it, see the result and export it, without
  asking the user a fact Kinetic knows (`docs/guide/ax.md`).
- One rule, one place: the server adds no second write path, conflict rule, refusal shape or access
  rule.
- The checklist in #210 is held by guards on the tool registry, so later tools inherit it.

## Non-goals

- Agent drafts (#401) and the "try to break it" review (#78): after the server.
- The in-app AI panel and its cards (#23), and knowing your selection or playhead (see D1).
- **Creating a project:** waits for `kinetic new` (#229).
- **Writing component code:** agents that have file tools use them in the project's `components`
  folder. A client without file tools can't write components in v1.
- **An undo tool:** History is yours. An agent corrects itself with another edit.
- Remote use, accounts and any network transport.

## Anti-goals

- An agent overwriting a value the user changed and the agent was never shown, with no refusal.
- An agent raising its own access, or an approval being used for anything but the action shown.
- A failed edit answered with an old picture that looks like success.
- Text inside a project being presented to the agent as Kinetic's own instructions.

## What exists

- `applyCalls` (`apps/desktop/src/main/cli-apply.ts`): the checked, locked, all-or-nothing write,
  with the request ledger, dry run, snapshot and the note that names the agent.
- Revisions and ledgers (`revisions.ts`, `agent-requests.ts`), and the pure conflict rule
  (`packages/project/src/conflicts.ts`).
- `RenderHost` (`render-host.ts`): `inspect`, `renderFrame` (a PNG, clip errors and every clip's
  bounds) and `exportMp4` (progress, cancel, safe partial files), in a hidden window.
- Every public operation's `about`: summary, when to use, units, example and refusals.
- `Refusal`, `ChangeResult`, `ChangeBy` (`docs/guide/ax.md`).
- `agentAccessOf` on every setting, declared and enforced from #103 on.

## 1. How the server runs

- **Command:** `kinetic mcp [<folder>...]`, in the CLI's existing Electron process mode. No window, no
  single-instance lock, so it runs beside the app and beside other servers.
- **Transport:** stdio only. The MCP security guidance recommends it for local servers because it
  limits access to the client that started it. There is no listening port.
- **Start and end:** the client starts it and ends it by closing its input. It also ends on SIGTERM.
  An edit that has started writing ends whole; an export stops and removes its partial file.
- **SDK:** `@modelcontextprotocol/server` 2.x (2.5.0 today). It takes zod 4, which Kinetic already
  uses, and serves current and older clients from the same code. The older
  `@modelcontextprotocol/sdk` 1.x stops at protocol 2025-11-25 and brings web-server packages we
  don't need.
- **No protocol session.** The 2026-07-28 protocol has none, and tells servers to hand out their own
  handles as ordinary arguments. Read ids (section 3) are that.
- **Rendering starts on first need** and is kept for the server's life. Every call loads the project
  folder fresh, so an answer is never from an older file.
- **The app open or closed:** the same code path. The app already watches the file and reads the
  agent's note. In an open app the edit is one live History entry; in a closed one, the snapshot
  taken before the write is the way back.
- **Standard output carries only the protocol.** Logs go to standard error and diagnostics.
- **Setup:** `kinetic mcp --config` prints the block to paste into a client, with this install's own
  path. Packaged Windows and Linux builds must each prove a full exchange in the release smoke test
  (trial T4). There is no Mac release to set up from yet.

### Which projects

The folders given at start are the only ones the tools reach, after resolving links. With none
given, the starting folder is used if it is a project. `project` is optional in every tool while
only one project is reachable, and otherwise names the folder. MCP "roots" are not used: the current
protocol deprecates them in favour of server configuration.

### Who the agent is

The client's own name (`clientInfo`) becomes `agent:<name>`, made to fit `AGENT_NAME`, or
`agent:mcp` without one. It is a label for History, never a permission: the protocol says servers
shouldn't rely on it. The server adds a short random part to each request id, so two sessions that
both choose `r1` never share a ledger.

## 2. The tools

Common rules:

- Times in and out are **whole frames**, named so (`from_frame`). Results also show seconds for
  reading. `edit` takes frames only; friendlier units wait for trial T1.
- An item is described as people do, `"Title, 0:02–0:05, Text track"`, with its id beside it. Inputs
  that name a clip or track take the id or the exact name. Two matches are refused, listing each with
  its track and time.
- **Budgets**, the numbers to start with: a default answer is at most 8,000 characters (about 2,000
  tokens), a `detailed` one 32,000. A cut answer says how many items are missing and which argument
  narrows it. A tool's description is at most 4,000 characters, because Claude Code cuts at 4,096 when
  it loads tools upfront.
- A refusal is an ordinary result marked `isError`, holding the shared `Refusal`. Never a stack trace.
- Each tool has strict input and output schemas. Results carry structured data and a short text form,
  except `look`: an open report says a client drops the picture when both are present (trial T2).

| Tool | Purpose | Category | Read-only | Destructive |
|---|---|---|---|---|
| `find` | What is in the project | none (reading) | yes | no |
| `learn` | How to do something in Kinetic | none (reading) | yes | no |
| `edit` | Change the project | Editing | no | yes |
| `check` | What is wrong with the project | none (reading) | yes | no |
| `look` | See frames | none (reading) | yes | no |
| `export` | Make the video file | Exporting | no | yes |
| `list_settings` | What settings there are | none (reading) | yes | no |
| `set_setting` | Change one setting | the setting's own level | no | yes |

"Destructive" here is MCP's hint that a tool can replace existing things. It is a hint to the
client, not our gate. All are marked as not reaching the outside world.

### `find`

In: `project?`, `query?` (name, text or component), `from_frame?`, `to_frame?`, `track?`,
`kind?` (clip, track, asset, component), `response_format?` (`concise` or `detailed`), `cursor?`.
With no filter it gives the overview: size, frame rate, length, tracks, counts and the first clips.

Out: `read_id`, `items`, `more?` (how many are missing, how to narrow).

```json
{ "query": "title", "response_format": "detailed" }
```
```json
{ "read_id": "rd_7f3a91c2",
  "items": [{ "id": "title", "name": "Title", "where": "Title, 0:00–0:03, Text track",
              "from_frame": 0, "to_frame": 90, "component": "Text",
              "props": { "text": "Hello" }, "keyframes": { "size": [0, 12] } }] }
```

### `learn`

In: `topic?` (an operation, component, modifier, guide or technique), `query?`, `cursor?`. With
nothing it gives a short index. Out: `title`, `summary`, `body`, `example?`, `source` (`kinetic` or
`project`). The content comes from what is already generated: operations' `about`, component and
modifier words, and the agent workflow.

```json
{ "topic": "operation:moveClip" }
```
```json
{ "title": "moveClip", "source": "kinetic", "summary": "Move a clip in time or to another track.",
  "body": "…when to use it, each member with its unit, its refusals…",
  "example": { "type": "moveClip", "payload": { "clip": "title", "from": 30 } } }
```

It exists because the full schemas of 27 operations would sit in every conversation. `edit` lists
the operation names; a wrong payload is refused with a valid example. Trial T1 compares this with
putting all schemas in `edit`.

### `edit`

In: `project?`, `read_id`, `request_id`, `label?`, `calls` (1 to 100 operation calls), `dry_run?`.
Out: the shared `ChangeResult`, and `read_id?`.

- `request_id` is required: one id for everything done for one user message, so it is one row in
  History and one Undo.
- **The agent always gives the `read_id` of its latest read.** It never has to work out when to leave
  it out, as `--base` asks today (section 3).

```json
{ "read_id": "rd_7f3a91c2", "request_id": "bigger-title", "label": "Make the title bigger",
  "calls": [{ "type": "setProp", "payload": { "clip": "title", "path": ["props", "size"], "value": 160 } }] }
```
```json
{ "applied": 1, "changed": [{ "id": "title", "name": "Title" }], "created": [],
  "verify": { "kind": "frames", "ranges": [{ "from": 0, "to": 89 }] }, "warnings": [] }
```

### `check`

In: `project?`, `from_frame?`, `to_frame?`. Out: `ok`, `problems` (each with its fix where one is
known) and `muted`. With a range it also draws those frames and reports clips that fail to draw.
Without one it draws nothing, as `kinetic validate`, and says so.

```json
{ "from_frame": 0, "to_frame": 89 }
```
```json
{ "ok": false, "drawn_frames": 90, "problems": [{ "code": "draw-threw", "clip": { "id": "bars", "name": "Bars" },
  "frame": 42, "message": "values is empty" }] }
```

It reports whether Kinetic can play the project, not whether it looks right. Its description says
that, and points to `look`.

### `look`

The part of #233 that v1 needs: **stills and strips**. In: `project?`, and one of `frames` (up to
16), or a range (`from_frame`, `to_frame`, `every_frames`), or `at: "changes"` (the frames before, at
and after each clip edge and key in a range). Options: `crop` (a fixed box, or a clip to follow),
`only_clips` or `hide_clips` (for this picture only, never written), `safe_zone`, and `before`
(a `read_id`, to draw the same frames of the older project beside the new).

Out: one labelled picture (a strip when there are several frames), then text: each frame's number and
time, the `read_id` and a hash of the component code drawn, clip errors on any drawn frame, the
bounds of each clip, and, with `safe_zone`, the clips that leave it. Safe zones stay suggestions,
never problems (owner, 2026-12-02).

```json
{ "from_frame": 324, "to_frame": 338, "every_frames": 1, "crop": { "follow_clip": "pianist" } }
```
```text
[picture: 15 cells, each labelled with its frame and time]
Frames 324–338 (0:10.8–0:11.3), following "Pianist". No clip errors. read_id rd_91bc04de
```

- A failed render returns the error and no picture.
- `before` covers project.json only. Component code and assets are drawn as they are now, and the
  result says so. A full comparison needs revisions that cover them, which is **left open**.
- Not in v1: a playable loop, other frame sizes side by side, declared contact points, and audio
  analysis (#14). They stay in #233.

### `export`

In: `project?`, `out_file` (relative to the project folder), `overwrite?`. Out: `file`, `seconds`,
`problems`, `clip_errors`. It reports progress, and cancelling the call stops it. An existing file is
refused unless `overwrite` is true. A path outside the project folder needs Files Outside the Project
as well as Exporting.

```json
{ "out_file": "exports/draft-2.mp4" }
```
```json
{ "file": "exports/draft-2.mp4", "seconds": 32, "problems": [], "clip_errors": [] }
```

### `list_settings` and `set_setting`

In section 5.

### Resources and prompts

None in v1. Clients differ in how, and whether, the agent itself can reach resources; a tool call
works everywhere. Technique folders may later be offered through the official Skills extension, which
is built on resources (section 7). A prompt would only repeat what the user can type.

The server's `instructions` (at most 4,000 characters) give the workflow: find, edit, look, and what
to do on a conflict.

## 3. Reads, revisions and requests

### Read ids (#399)

A revision is a hash, so two reads of the same bytes look alike. Now each read gets its own id:

- `kinetic inspect` prints `<revision>-<6 hex>`. `--base` takes it, and still takes a bare revision,
  which behaves as today.
- The server hands out `rd_<8 hex>` and remembers, in memory, its project, its revision and what it
  showed. After a server restart an old id is unknown and refused `conflict.baseUnknown`, so the
  agent reads again.
- The request ledger keeps the read ids it was started from. One it has **not** seen is a new read and
  starts the request over, as a new `--base` does today. One it has seen goes on with the request.

In the #399 sequence the second read has a new id, so the user's restored text counts as changed
since that read, and the step is refused.

### What a read covers (D4)

A read that shows part of a project moves the base forward for all of it. Without more, this happens:
the agent reads clip B; the user changes B; the agent reads only clip A and then edits B. The newest
read is current, so nothing conflicts, and the user's change is lost.

So a read id records what it showed (a clip's timing, or all its values), and:

1. A new read clears others' changes only where it showed them. Elsewhere they stay theirs.
2. A write over an existing value that no read in use has shown is refused `conflict.notRead`. The
   refusal gives up to 20 current values and a new `read_id` that covers them, so one more call is
   enough. Past 20 it says which `find` to make.
3. Adding something new needs no earlier read of it. A key added to an animated value needs that
   value to have been shown.

The comparison is pure code beside the conflict rule. `kinetic inspect` shows the whole project, so
the CLI is unaffected.

### Parallel calls (#398)

- The server runs edits of one project **in the order they arrive**, one at a time. Reads and renders
  are not held up. The write lock still covers other processes.
- **The app follows several writes in a row.** Today one note names the last write, so two writes
  before the app looks lose the agent's name. Notes become a short chain (the newest 32), each from
  one state to the next. The app walks the chain from the state it knew, using the kept revisions,
  and records each step. If a link or a revision is missing it records one outside edit, as today.
- A dry run compares project.json again under the lock before it writes the ledger.

### Stopping a request

The user stops the agent in its own client; the cancelled call writes nothing more, and a write that
has started ends whole. Undo Agent Change takes back what landed. After that, a step that touches an
undone value is refused, as now. A Stop button in Kinetic needs the panel (#23).

## 4. Access and approval (#103)

One gate, shared with the CLI, runs before a tool's handler. A tool names one category from Kinetic's
fixed list, or none when it only reads. `set_setting` uses the setting's own level.

| Level | What happens |
|---|---|
| Allowed | The tool runs |
| Ask First, the call says its client can show a form | The client shows one form. The tool runs only if the user picks Allow Once |
| Ask First, no form | Refused `access.needsApproval`: what it wanted to do, and that the user can do it themselves or change the level in Settings |
| Blocked | Refused `access.blocked`. The refusal tells the agent not to look for another way |

**The form** says what will happen in one or two sentences built by Kinetic, such as "Claude Code
wants to write /Users/you/Desktop/draft.mp4, outside the project." It has one required choice, Allow
Once or Don't Allow. Text from the agent or the project is quoted and shortened. For an edit it names
the counts from the dry run ("change 3 clips, remove 1").

- **One approval, one action.** The approval is signed and tied to the exact arguments and the
  project's current revision, and it expires after 10 minutes. If the project changed meanwhile, it
  asks again. There is no "always": that is a setting.
- Anything but Allow Once is a no, including a closed form or an empty answer.
- **Can a form appear?** Claude Code says on each connection that it can, and shows a dialog in an
  interactive session. It warns that saying so doesn't promise a person sees it, and unattended runs
  have no one to answer. Those end as a no.
- The user's own client may answer forms automatically (Claude Code has a hook for it). That is the
  user's choice, and one more reason this is a guard rail.
- **Later (#23):** the in-app card is a second way to show the same prepared question. The gate and
  the approval don't change.

## 5. Settings (#104)

The same functions as `kinetic settings`, generated from the registry.

- `list_settings`: in `query?` or `setting_id?`, `cursor?`. Out, per setting: id, title, what it does,
  scope, type and range, value, default, and the agent's access. Blocked settings are not listed or
  readable; a line says how many are hidden.
- `set_setting`: in `setting_id`, and `value` or `reset: true`; for a project setting also `read_id`
  and `request_id`, because that is an operation in History. Out: old and new value, and whether it
  needs a restart.

```json
{ "setting_id": "kinetic.editing.timeFormat", "value": "frames" }
```
```json
{ "setting": { "id": "kinetic.editing.timeFormat", "name": "Time Format" },
  "old_value": "seconds", "new_value": "frames", "applies": "live" }
```

## 6. Safe zones (#88)

Yes, the server needs them: `look` reports clips that leave a zone with the app closed. Moving the
pure core to `packages/project` comes first. v1 offers the built-in zones only. Your own sets live
in a user folder and need a confined reader, which is **left open** in #8.

## 7. Technique folders (#350)

- **Where v1 looks:** the folders that ship with Kinetic, and `techniques/` in the project. A folder is
  listed when it has a readable index file. Nothing is downloaded.
- **What v1 does:** `learn` lists name, summary and source, then returns one file at a time, as text
  or an example project's path. The CLI gets the same through `kinetic learn`.
- **Reading never grants running.** A folder's scripts are text. Its example changes nothing until the
  agent makes an ordinary `edit`, under the ordinary gate. Component code in it runs only once it is
  in the project, in the same sandbox as any component.
- **The format stays open** until trial T3. The first candidate is an Agent Skills folder (`SKILL.md`
  plus files): clients already know it, and MCP now has an official extension that serves it. If it
  wins, the server can offer the same folders through that extension.
- **What a folder should be able to hold** (from #350 and its review notes): a preview, the editable
  project, notes on timing and controls, a revision exercise, saved frame lists and crops for `look`,
  review questions, and examples of failure. Named points and contact checks wait for #2.
- **Creators must be able to revise the result** (#351): T3 scores how well the next human edit
  survives an agent's revision. **Reusable motion** (#352) is a different thing, saved from a project
  rather than taught. It gets its own design and can reuse `learn` for discovery.

## 8. Friction (#74)

- **Development mode only:** `kinetic mcp --dev`. Outside it nothing is recorded and no extra tool
  exists, so there is nothing to opt out of. Later, a plugin loaded from a local folder is in this
  mode for its own tools.
- **Recorded, locally:** tool, refusal code, rejected field names, retries after a refusal, time, and
  calls until the first success. Never values, project text or paths.
- **`report_friction`** (tool, kind, a note of at most 500 characters) exists only in this mode, and
  refusals mention it there.
- **`kinetic friction`** prints the report grouped by tool and Kinetic version, as text to copy.
  Drafting an issue on a plugin's repository waits for plugins.

## 9. Ending the app (#124)

The server is a separate process, so quitting Kinetic doesn't stop it and v1 doesn't need the app's
agent-stop step. What matters is that nothing is lost: both write whole files under one lock and read
the file again inside it. The plan tests an agent's write landing while the app quits. #124 stays
open for the first agent that runs **inside** the app.

## 10. Tools from extensions

- One registry (ADR 0017). An extension's tool is named `<owner>.<name>`, picks a category from the
  fixed list, and passes the same guards.
- What agents use from an extension is manifest data or code that runs without the window, and it
  behaves the same with the app open or closed. Its page code only shows and starts things.
- **v1 opens no door for them:** there is no plugin format yet (ADR 0007). The registry takes an owner
  from the start, so the door needs no redesign.
- Dots are allowed in MCP tool names. Claude Code replaces them with `_` in the names it shows to
  Claude, at least for plugin servers, so the registry also refuses two names that differ only there.

## 11. Security and trust

- **Project text is data.** Names, text, code and technique files can come from someone else. Results
  carry them in named fields, never in tool descriptions or server instructions. `learn` marks what
  came from the project. This reduces prompt injection; it can't rule it out.
- **Paths:** checked after resolving links, against the allowed folders, for every read and write.
- **Approval answers and read ids come from the client** and are checked as untrusted input.
- **Component code** runs where it does today: the render sandbox, with no network or file access.
- **No port, no account, nothing sent out.** Your AI client does send what it reads to its model. The
  setup guide says that plainly.
- **What this doesn't stop** is stated once, above: an agent with a shell doesn't need Kinetic.

## 12. Evals

Realistic tasks with results a program can check, run with a real model. Each scores success, calls,
tokens, refusals and questions asked. A fifth of the tasks is held out and never used for tuning.

- **First one to build** (from #210): an unfamiliar cycling clip with one planted fault, and an
  unchanged control. Find the first bad contact, fix it in one undoable edit, show the same frames
  before and after. The two-aspect-ratio part waits, because `look` can't change the frame size.
- Others: a conflict with a user's change, an edit after a partial read, a project of 500 clips,
  changing a setting, a blocked export, and an instruction hidden in a clip's text.
- A reviewer still judges whether motion looks right. Missed visual faults are counted apart from
  mechanical failures.

**Trials**, for questions only a run can answer:

| Trial | Question | Decides |
|---|---|---|
| T1 | `learn` plus refusals, or every operation's schema in `edit`? Frames only, or seconds too? | `edit`'s input |
| T2 | Which picture size and strip layout can a model read? Does a client drop a picture beside structured data? | `look`'s output |
| T3 | Does a technique folder help, and in which format? | #350's manifest |
| T4 | Does a packaged Windows and Linux build speak clean stdio when started by a client? | Packaging |
| T5 | Structured data or Markdown, and the budgets | Result format |

## 13. Guards

From the owner's comment on #210. All but the last run in `npm run check:fast`.

| # | Guard | How |
|---|---|---|
| 1 | Tool coverage | Registering needs a purpose, a category (or "reads only") and at least one eval task. No two tools share a purpose and a resource |
| 2 | Schema lint | Every parameter described; numbers name their unit (`_frame`, `_seconds`); bare `id`, `user`, `from` refused; schemas strict. `calls[].payload` is exempt: operations have their own check (`aboutProblems`) |
| 3 | Response budget | Every tool's default call on a 500-clip project stays in budget, and a cut answer says how to narrow. Pictures and exports are stubbed |
| 4 | Names beside ids | An output schema with an id and no name beside it is refused. `read_id`, `request_id` and cursors are exempt |
| 5 | Errors | Every refusal has a code, a cause and a fix or example, and no stack trace (the existing `refusalLint`, over the tools' real refusals) |
| 6 | Annotations | Read-only and destructive hints are set and agree with the category |
| 7 | Eval regression | On demand and before a release that changes a tool (D10). **Not** in `check:fast`: it costs money |

## 14. Delivery

The plan has the tasks. After #103 and #104:

1. **Safer writes, useful without MCP:** read ids, chained notes.
2. **The registry and its guards,** then a server with `find`, `learn` and `check`.
3. **Writing:** coverage, `edit`, the approval form, settings.
4. **Seeing and exporting:** safe-zone core, `look`, `export`.
5. **Measuring:** friction, evals, trials, packaged builds, guide.

Steps 1 and 2 can ship alone. `edit` never ships without coverage and the gate.

## Coverage

Every point raised, and where it is answered. "Open" means this spec doesn't settle it.

### #210, the checklist

| Point | Answer |
|---|---|
| Few workflow tools, one atomic `edit` | §2, D2 |
| Names over ids | §2; guard 4 |
| Context budget, filters, `response_format`, narrowing hints | §2; guard 3. The numbers are a start, settled by T5 |
| Actionable errors with a fix or example | §2; guard 5 |
| Descriptions with units, clear names, strict schemas | §2; guard 2 |
| Annotations tied to #103 | §2 table; guard 6 |
| Evals from day one, held-out set, metrics | §12 |
| Namespacing and JSON or Markdown settled by evals | T5 |

### #210, the comments

| Point | Answer |
|---|---|
| Seven guards at one registry | §13, ADR 0017 |
| Eval trigger and budget are the owner's | D10. **Open: the cap**, until a baseline is measured |
| Extension tools: one registry, `<owner>.<name>`, fixed categories | §10 |
| Agent-facing contributions are data or headless code; the line in ADR 0007 | §10. The line is in the plan's first task, after approval |
| Same behaviour with the app open or closed; the right name in History | §1, §3 |
| Uses the shared Refusal, ChangeResult and `agent:<name>` | §2 |
| Include #350, #351, #352; folders work from the CLI; reading doesn't grant running | §7 |
| Moon Mail: "find the beat" (clips, keys, ambiguous names) | `find`. **Partly open:** motion inside a component has no keys to find |
| Moon Mail: look at motion, cuts, crops, isolation, exact frames | `look`. **Open:** a normal-speed loop |
| Moon Mail: declared relationships (contact points) | **Open**, needs #2 |
| Moon Mail: compare sizes and shots | **Open**, stays in #233. Same-size frames can be compared |
| Moon Mail: pin reads to project, components and assets | **Partly open:** project.json is pinned, component code only identified, assets not |
| Moon Mail: expected revision, show what changed, nearest free frame, no old render | §3, existing refusals, `look` |
| Moon Mail: temporary visibility without changing the project | `look`'s `only_clips`, `hide_clips` |
| Moon Mail: the first evaluation | §12, without its second aspect ratio |

### #350

| Point | Answer |
|---|---|
| Short index first, details when needed | §7, `learn` |
| Preview, project, notes, exercise, failures in the folder | §7 lists them; the format waits for T3 |
| Works across clients, models and the CLI | §7 |
| Existing operations and permissions; reading never authorizes | §7, §4 |
| Personal direction kept apart from techniques | `learn` never writes to a folder. **Open:** where personal direction lives |
| Compatible version, capabilities and licence in the index | **Open**, part of T3 |
| First evaluation, with and without the folder | T3 |
| Motion strip, isolation | `look` |
| Attachment overlay, scenery sweep | **Open**, with #2 and #233 |

#350 asked for a direction with its manifest left open, so it can close on approval once T3 has an
issue of its own. The plan's first task opens it.

### #400

| Point | Answer |
|---|---|
| Tool shape (#210) | §2, §13 |
| Techniques (#350) | §7 |
| Permissions and approvals (#103, #23) | §4 |
| Settings tools (#104) | §5 |
| Feedback (#74) | §8 |
| Safe-zone core (#88) | §6 |
| Read ids and parallel calls (#399, #398) | §3 |

## Sources

Checked 2026-12-15:

- Protocol: [changes in 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog)
  (no sessions, server-minted handles, roots deprecated),
  [tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) (names, annotations,
  structured output), [elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation),
  [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio),
  [security](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices).
- SDK: [asking for input](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/servers/input-required.md)
  (signed state, older clients), [stdio](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/stdio.md);
  versions and dependencies from the npm registry.
- Claude: [Claude Code and MCP](https://code.claude.com/docs/en/mcp) (forms, output limits, name
  rules), [elicitation in Claude](https://claude.com/docs/connectors/building/elicitation).
- [Skills extension](https://modelcontextprotocol.io/extensions/skills/overview) and
  [which clients support which extensions](https://modelcontextprotocol.io/extensions/client-matrix).

**Not confirmed:**

- Forms in clients other than Claude's. The server decides from what each call declares, so this
  changes what users see, not what is safe.
- The [report](https://claudeissues.com/issue/54737-bug-mcp-tool-results-image-content-blocks-dropped-when-structuredcontent-is-also)
  that a picture is dropped beside structured data (T2). I saw it listed, not its current state.
- Clean stdio from the packaged Windows app (T4).
