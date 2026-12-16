# Overlapping user and agent edits, and undoing a whole request (#248 Layer 1, #289)

Status: approved by the owner, 2026-12-15: every open question below takes its recommendation
(owner: "accept all"). The plan is written to them. Plan:
`docs/superpowers/plans/2026-12-15-overlapping-edits.md`.

## Intent

You and an agent edit the same project. Today the last writer wins: you switch a track's
Opacity to 0.4 in the Inspector while an agent, working from what it read a minute ago, sets it
back to 1, and nothing tells either of you. And an agent that makes 12 edits for one request
leaves 12 History rows, so taking the request back takes 12 presses of Ctrl+Alt+Z.

The owner asked for both before the MCP server (ROADMAP, "Next, in this order"), because the
server multiplies agent writes. They share one idea, so they share one design: **an agent's
request is the unit.** A request starts from what the agent read (its base), it is refused
where it would overwrite something changed since that read, and it is undone and redone whole.

## What the user and the agent see

- **The agent** reads the project (`kinetic inspect`) and gets a `revision`. It passes it back
  with its edits (`kinetic apply --base <revision> --request <id>`). If anything it is about to
  write changed since that read, and the change was not its own, nothing is written and it gets
  one refusal, `conflict.changedSince`, naming each value (clip, path) and what it is now. It
  reads again and decides again. Edits to values nobody else touched
  go through as today.
- **The user** keeps their value: a conflicting agent write never lands. Nothing new appears in
  the app for a refused write (open question 5).
- **History** shows one row per agent request, with a count badge and a disclosure to show its
  steps. Undo Agent Change (Ctrl+Alt+Z) takes the whole request back in one write; Redo Agent
  Change puts the whole request back in one write. Choosing a step row in the expanded group
  undoes back to that step, as choosing any row does today.

## Goals

- #248 Layer 1: field-level conflict refusals for agent writes, with the user's value kept.
- #289: one History group per agent request; Undo and Redo Agent Change act on the whole group.
- One rule, one place: the conflict rule is pure code in `packages/project`, so `kinetic apply`
  uses it now and the MCP server uses it unchanged.

## Non-goals

- #248 Layer 2, now #401 (agent drafts replayed on your latest version, draft Preview, merge review).
  Requests are built so a draft accepted later lands as one request group (#289's note).
- Cancelling a request that is still running (#289 comment 1): only the MCP server knows a
  request is running. Deferred to the MCP design, which builds on the request id here.
- Conflicts between two edits made in the app: History already handles those (Task 18, #282).

## Anti-goals

- An agent overwriting a value the user changed after the agent's read, with no refusal.
- Undo Agent Change taking back another agent's or another program's change without asking.
- A refusal that tells the agent to undo the user's change (`ax.md`: `accepted` never undoes the
  user's intent).
- A half-redone request.

## What exists

- `touchedValues(before, after)` and `touchesOverlap` (`packages/project/src/touched.ts`): the
  exact values a change touched, by clip id and path. Used for cross-track undo conflicts.
- `rebaseCalls` and `#shift` markers (`packages/project/src/shift.ts`, #282): calls that follow a
  whole-clip move.
- `kinetic apply` (`apps/desktop/src/main/cli-apply.ts`): one write through
  `applyProjectBatch` under the write lock; `--as`, `--dry-run`, a labelled batch; the agent-write
  note (`apps/desktop/src/main/agent-write.ts`) that lets the open app name the agent.
- History (`apps/desktop/src/ui/history.ts`): agent writes from another process arrive by
  `recordOutside` as one others-track entry each; `undoTo(entryId)` undoes an entry and every
  later one on its track as one write, asking about the other track's later changes to the same
  values.

## Approaches

**The base (what the agent read).**

1. *Revision = a hash of project.json's bytes, and Kinetic keeps the bytes it handed out*
   (recommended). `inspect` and `apply` print the revision and keep a copy under
   `.kinetic/revisions/`. The check diffs that copy with the file now. Works with the app open or
   closed, for any writer, including editors that know nothing of Kinetic. Costs a small copy per
   read (project.json is small; the newest 32 are kept).
2. *A revision counter.* Needs every writer to bump it; an editor saving project.json won't, so
   the counter lies exactly when it matters. Rejected.
3. *The values read*, sent by the agent per call. Precise, but every agent must do bookkeeping
   Kinetic can do itself (`ax.md`: Kinetic knows the facts). Rejected for now; the pure rule
   below would accept it later.

**Grouping a request in History.**

1. *Keep one entry per write; group consecutive others-track entries with the same agent and
   request* (recommended). Every step keeps its own place among the writes, so `undoTo`, the
   conflict question and #282's follow-the-move work unchanged. The group is a view plus "undo
   to its first step".
2. *Merge into one entry* (the `merge` key path). A merged entry has one place among the writes,
   so a user edit between two steps would not count as "later" and its undo could overwrite the
   user silently. Rejected.
3. *A new composite entry kind.* Duplicates what `undoTo` does. Rejected.

## Design

### 1. The conflict rule (packages/project, pure)

New `packages/project/src/conflicts.ts`:

- `changedSince(seen, now, theirs)`: the values others changed since the agent's read: what
  changed from what the request last left (its base, for a first step or a single write) to now,
  plus what others changed before that (`theirs`, kept at each step). A value stays changed until
  the agent reads again, also when it was put back; the request's own writes are in no part of it.
- `conflictRefusal(changed, planned, now)`: null when `planned` (the batch's touched values, from
  the planned write on `now`) does not overlap `changed`; else a `Refusal` with code
  `conflict.changedSince` (no `field`: a changed value is not a payload member), and one new
  optional member of the shared shape: `conflicts: { clip?, path, now }[]` (every overlapping value
  with its current value). It gives no revision: only a read gives the next base.
- A whole-clip move since the base is followed by edits that don't place the clip (owner
  decision 3): the batch's calls are rebased by `rebaseCalls` with the moves found in `changed`,
  and the `ChangeResult` gets a warning naming the clip and the frames it moved. A call that
  moves the clip in time, or changes its start or length, is refused `conflict.changedSince`
  before anything is rebased, and the batch with it: the two moves are never added together.
- A format upgrade between base and now: the base copy is migrated before diffing. A frame-rate
  change since the base touches every frame value, so frame edits conflict (the safe direction):
  a write that carries frames (a start, a length, a key, a prop that counts frames) also counts as
  writing `settings.fps` (`withFrameRate`), so one at a frame the change left alone (0) conflicts
  too. An edit without frames goes through.

### 2. Revisions (desktop main)

New `apps/desktop/src/main/revisions.ts`: `revisionOf(bytes)` (first 16 hex digits of SHA-256),
`keepRevision(dir, bytes)` (writes `.kinetic/revisions/<rev>.json`, keeps the newest 32),
`readRevision(dir, rev)`. `kinetic inspect` prints and keeps the revision it read; `kinetic apply`
prints the revision it wrote (a dry run: the one it read) only when the agent has seen all of it:
a base was checked and nobody else changed anything since. Else it gives none (null in JSON), and
a warning names what others changed: only a read gives the next base.

### 3. `kinetic apply --base <revision>`

The check runs under the write lock on the bytes the write itself read (a new `guard` hook on
`applyProjectBatch`, beside `beforeWrite`), so nothing can land between check and write. Same
revision as now: no check. Unknown revision (pruned, never handed out): refused,
`conflict.baseUnknown`. `--dry-run` runs the same check. Without
`--base`, the batch is checked only from the command's own first read (open question 2; from
#386): a value saved while it runs is refused the same way, one changed before it started is not. A dry run of a step whose ledger exists
keeps the read it was given and its refusal there as a real step does, under the write lock; it
never makes a ledger or changes project.json.

### 4. Requests

`--request <id>` (same characters as an agent name). A ledger per request,
`.kinetic/requests/<agent>/<id>.json`: `{ last, theirs, known, refusedAt? }`, written under the
write lock at each step: the revision the step left, what others changed since the read, the
revisions the request was given or gave, and the one it was last refused at. A later apply of the
same request, without `--base` or with a known one, is checked from `last` and `theirs`; a `--base`
it doesn't know, or the one it was refused at, is a read again and starts the ledger over,
whether the step writes, changes nothing, is refused by its operation or is a dry run. Steps
run one after another. A first step that writes nothing keeps no ledger. After
every read `--base` is given until a step has been written. The agent-write note carries the
request id, so the open app's History knows it. Without `--request`, each apply is its own
request, as today.

Accepted limit: a read again of a state the request knew can't be told from a repeated `--base`
(a revision is a hash of the bytes). If, after that read and before the step, the user puts a
value back to what the last step left, the step may write over that value (the request's own, or
one the user typed and the agent read earlier), or place frames by a clip's older start. This
holds value by value, whatever else the user changes. Other such reads cost one more refusal at
most (#399).

Since then (MCP server design, section 3): each read has its own id, `<revision>-<15 hex>` (the
first 11 are the time it began), which `inspect` and `apply` print and `--base` takes. An id the
request doesn't know starts it over only when it is newer than the ledger (`time`), also when its
step is refused as a conflict (#402); an older one is refused `conflict.baseUnknown`. So with ids the
limit above is gone, but for a read from before the computer's clock was set back, given once the
clock has caught up with it. The limit stays for a bare revision. A base given again may come after
a newer read, so frames of a clip others moved are refused, not moved along.

Accepted limit: once a newer read was given, the request goes on from it, also when that step was
refused (#402). But it only knows the reads it was given and its own writes. So an agent can write
over a value of the request's own that the user put back, if it gives an older id again after a newer
read it didn't give, or gives a read it has already written from outside the request.

More accepted limits (#398):

- A run of agent writes that passes through its starting state again shows only what came after it.
- A base expires after 32 writes by others, or after 16 when someone else saves between each two:
  every write keeps the project before and after it, and the newest 32 are kept. The agent is then
  refused and reads again.
- When another process is writing project.json, the app can wait up to 10 seconds for it before it
  shows a change to the project. A change to a component's code doesn't wait.
- A write that fails takes its note away again. A crash, or a lock held by another process, can leave
  the note: whoever then saves exactly the same bytes is shown as that agent.

A refusal no longer gives the current revision: as a base without a read it would pass over changes
the refusal doesn't name.

### 5. History

`ProjectOutsideChange` and `Entry` gain `request?: string`. A group is a maximal run of
others-track entries with the same `by` and `request`, in write order; your own entries may sit
between its steps (open question 6), but another agent's or another program's entry ends the run.
`requestGroups(entries)` is one pure helper that the panel, Undo and Redo all read.

- Undo Agent Change: `undoTo(first step of the newest done group)`; one write, the existing
  question when your later changes overlap.
- Redo Agent Change: the newest undone group, all its steps, in one write (`redoGroup`), refused
  whole with the existing Redo toast when any step's values changed since.
- History panel: one row per group at its newest step's place, a count badge, a disclosure
  button showing the steps under it (only the user's own click opens it, so no row moves by
  itself). Keyboard: Right opens a group, Left closes it, as a tree does.

## Constraints

- Layers: the rule is in `packages/project` (no `node:*`); revisions, ledger and CLI in desktop
  main; grouping in the page's history.
- Every refusal passes `refusalLint`; the new Refusal members go in `ax.md`.
- CLI facts are generated (`cli-commands.ts` → `docs/generated/`).

## Left to the builder

File-level structure inside the named modules, ledger pruning (suggest: older than 7 days),
strings wording within the copy lint.

## Owner decisions (2026-12-15: each recommendation accepted)

1. **Base form.** Recommended: content hash with kept copies. Alternatives: a counter (unsafe with
   outside editors), the values read (agent bookkeeping).
2. **Is `--base` required for `kinetic apply`?** Recommended: optional now (no break for
   existing scripts), always sent by the MCP server, and the `inspect` output says to pass it.
   Alternative: required, refusing a batch without it.
3. **A whole-clip move since the agent's read.** Recommended: follow it, as #282 does for Undo,
   and warn in the `ChangeResult`. Alternative: refuse with `conflict.changedSince`.
   **Refined by the owner, 2026-12-15 (#393):** follow only for edits compatible with the move
   (keys, values, a change of track). A stale move, trim or split of that clip is refused, because it
   was decided from where the clip was: you move it to 30, the agent asks for 50, and following
   would put it at 80, where neither asked.
4. **Whose changes count as a conflict.** Recommended: any change since the base that is not the
   request's own (yours, another agent's, another program's): the CLI can't tell who saved.
   Alternative: only yours, which needs the app open and would let two agents overwrite each
   other.
5. **What the user sees when an agent write is refused.** Recommended: nothing; your value stays
   and the agent is told. Alternatives: an Output line; a marker in History.
6. **Your edits in the middle of a request.** Recommended: allowed; the group row sits at the
   request's newest step, and undoing the request asks about your overlapping edits as Undo
   does today. Alternative: your edit ends the group, so a request can show as two rows.
7. **Request id form.** Recommended: chosen by the agent, scoped by agent name (the MCP server
   will use its own request id). Alternative: issued by Kinetic (`kinetic request start`).
8. **When Layer 2 (drafts) comes.** Recommended: after the MCP server, driven by its evals.
