# Overlapping Edits and Whole-Request Undo Implementation Plan (#248 Layer 1, #289)

> The request ledger was reworked in the final review (`theirs` and `known` in place of `base`, `own` and `nextOwn`): the spec, §1 and §4, says how it works now.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax. Review depth follows each task's risk tier (CLAUDE.md, Plans).

**Goal:** An agent's write is refused where it would overwrite a value changed since the agent's read, and an agent's whole request is one History group that Undo and Redo Agent Change take back and put back whole.

**Architecture:** A pure conflict rule in `packages/project` (`conflicts.ts`) compares the agent's base document with the file now. Desktop main keeps the revisions it handed out and a ledger per request, and `kinetic apply` runs the rule under the write lock. The request id travels in the agent-write note to the page's History, which groups entries by request without merging them.

**Tech Stack:** TypeScript, zod, vitest (unit), Electron integration tests, React (History panel).

**Spec:** `docs/superpowers/specs/2026-12-15-overlapping-edits-design.md`. Written to the spec's recommendations; an owner answer that differs changes the named task only.

## Global Constraints

- Branch `feat/overlapping-edits`; Conventional Commits, lowercase subjects, body lines under 100 chars; never skip the hook.
- The rule lives only in `packages/project/src/conflicts.ts`; no other module diffs a base.
- Refusal codes: `conflict.changedSince`, `conflict.baseUnknown`. New optional `Refusal` members: `conflicts?: { clip?: string; path: string[]; now: unknown }[]`, `revision?: string`.
- Revision: first 16 hex digits of SHA-256 of project.json's bytes. Kept at `.kinetic/revisions/<rev>.json`, newest 32.
- Request ledger: `.kinetic/requests/<agent>/<id>.json` = `{ base: string, last: string, own: Touched[] }`; request id matches `AGENT_NAME` (`apps/desktop/src/shared/change-by.ts`).
- Without `--base` and `--request`, `kinetic apply` behaves exactly as today (existing `cli-apply.test.ts` passes untouched).
- UI work loads the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing); UI text only through strings files.
- Full `npm run check` after Tasks 3, 6 and 8.

## Review Focus

1. The base copy was pruned or never handed out: refused `conflict.baseUnknown` with the current revision, never a silent unchecked write (Task 3).
2. project.json was upgraded to a newer schema between the read and the write: the base copy is migrated and only real changes conflict (Task 1).
3. The user changes a value the agent itself wrote earlier in the same request: the next write touching it is refused (Task 4).
4. Two `kinetic apply` runs of one request at once: the ledger is read and written under the write lock, so the second sees the first's write as its own (Task 4).
5. Another agent's write lands between two steps of a request: Undo Agent Change takes back only the newest group, never the other agent's entry (Task 5).

---

### Task 1: The conflict rule

**Risk:** High. It decides whose change survives when an agent and the user overlap.

**Files:**
- Create: `packages/project/src/conflicts.ts`
- Modify: `packages/project/src/operations/refusal.ts` (two optional members), `packages/project/src/index.ts` (exports)
- Test: `packages/project/test/conflicts.test.ts`, `packages/project/test/refusal-lint.test.ts` (cover the new codes)

**Interfaces:**
- Produces: `changedSince(base: ProjectDoc, now: ProjectDoc, own?: { touched: readonly Touched[]; last: ProjectDoc }): Touched[]`; `conflictRefusal(changed: readonly Touched[], planned: readonly Touched[], now: ProjectDoc, revision: string): Refusal | null`; `followMoves(calls: readonly OperationCall[], changed: readonly Touched[]): { calls: OperationCall[]; moved: Map<string, number> } | null` (null: a call can't follow, which then counts as a conflict); `nextOwn(own: readonly Touched[], last: ProjectDoc, now: ProjectDoc, planned: readonly Touched[]): Touched[]` (what the request ledger keeps as `own` after a write: values changed by anyone since `last` drop out; Task 4 must use it, with `planned` from `touchedValues(now, after, Infinity)`).

- [ ] **Step 1: Write the failing tests** in `conflicts.test.ts` on `exampleProject()`:
  - `user change to the same value refuses`: base → now sets the title clip's `props.opacity` 1 → 0.4; planned touches the same path; refusal `code === "conflict.changedSince"`, `conflicts[0].now === 0.4`, `revision` equals the one passed, `accepted === undefined`.
  - `change to another value goes through`: now changed `props.opacity`, planned touches `props.text`: null.
  - `own change is not a conflict`: own.touched holds the path, last === now: null.
  - `user change after own write conflicts`: own.touched holds the path, last has 0.7, now has 0.4: refused.
  - `removed clip conflicts`: now removed the clip, planned touches one of its props: refused.
  - `whole-clip move is followed`: now moved the clip +60; `followMoves` shifts a `setKeyframe` frame by 60 and `moved.get(clip) === 60`.
  - `upgraded base`: a base in the previous `schemaVersion` migrated with `migrate` gives no change for untouched values.
- [ ] **Step 2:** Run `node_modules/.bin/vitest run --project unit conflicts.test.ts`; expected FAIL (module missing).
- [ ] **Step 3:** Implement with `touchedValues`, `touchesOverlap`, `shiftsOf`, `rebaseCalls`; the message names the value and its current value in under 200 characters and says to read the project again.
- [ ] **Step 4:** Run the test and `refusal-lint.test.ts`; expected PASS.
- [ ] **Step 5:** Update `docs/guide/ax.md` (The shapes: the two members and both codes). Commit `feat(project): add the conflict rule for agent writes`.

### Task 2: Revisions

**Risk:** Medium. New files in `.kinetic`; a wrong prune loses bases, which only refuses (safe), but `inspect`'s output changes for every agent.

**Files:**
- Create: `apps/desktop/src/main/revisions.ts`
- Modify: the `inspect` command's output (text line and JSON `revision`), `apps/desktop/src/main/cli-commands.ts` (inspect note)
- Test: `apps/desktop/test/unit/revisions.test.ts`, the existing inspect unit test

**Interfaces:**
- Produces: `revisionOf(bytes: Uint8Array): string`; `keepRevision(dir: string, bytes: Uint8Array, io?: Partial<FileIo>): Promise<string>`; `readRevision(dir: string, rev: string, io?: Partial<FileIo>): Promise<Buffer | null>`.

- [ ] **Step 1: Failing tests:** `revisionOf` is 16 hex digits and stable; keeping 33 revisions leaves the newest 32; `readRevision` of an unknown or malformed rev (`../x`) is null; a revision folder that is a link is never followed (as `noteAgentWrite` does); inspect JSON has `revision` equal to `revisionOf(project.json bytes)`.
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement with `writeTextAtomic(…, { follow: false })` and `ensureLocalFolder`; a failure to keep a revision never fails inspect (the revision is still printed; a later `--base` with it gets `conflict.baseUnknown`).
- [ ] **Step 4:** Run; PASS. `npm run docs:gen`.
- [ ] **Step 5:** Commit `feat(cli): print and keep the revision an agent read`.

### Task 3: `kinetic apply --base`

**Risk:** High. It changes the one write path every agent write takes; a check outside the lock would let a user edit slip between check and write.

**Files:**
- Modify: `apps/desktop/src/main/project-write.ts` (`applyProjectBatch` option `guard`), `apps/desktop/src/main/cli-apply.ts`, `apps/desktop/src/main/cli.ts`, `apps/desktop/src/main/cli-commands.ts`
- Test: `apps/desktop/test/unit/cli-apply.test.ts`, `apps/desktop/test/unit/project-write.test.ts` (or the file that tests `applyProjectBatch`)

**Interfaces:**
- Consumes: Task 1's `changedSince`, `conflictRefusal`, `followMoves`; Task 2's `revisionOf`, `readRevision`, `keepRevision`.
- Produces: `applyProjectBatch(…, o.guard?: (w: { bytes: Buffer; doc: ProjectDoc }) => Promise<{ refusal: Refusal } | { calls: OperationCall[]; warnings: string[] } | null>)`: run under the lock after the read, before planning; a refusal writes nothing, `calls` replaces the batch (followed moves). `applyCalls` option `base?: string`; `ApplyResult` ok gains `revision: string`.

- [ ] **Step 1: Failing tests** in `cli-apply.test.ts`: `--base` equal to now writes; a user edit to the same value between inspect and apply refuses `conflict.changedSince` and leaves project.json byte-identical; an edit to another value writes; an unknown base refuses `conflict.baseUnknown` with `revision`; `--dry-run --base` refuses the same; a moved clip's key follows the move and the result warns; a save landing during the lock wait is seen (the guard reads the bytes the write read: a seam test with `o.lock`); ok results carry `revision` of the written bytes, kept for the next `--base`.
- [ ] **Step 2:** Run `node_modules/.bin/vitest run --project unit cli-apply.test.ts`; FAIL.
- [ ] **Step 3:** Implement the `guard` hook and `--base <revision>` (`cli-commands.ts` option and note; `formatRefusal` lists each conflict on its own line).
- [ ] **Step 4:** Run; PASS. `npm run docs:gen`.
- [ ] **Step 5:** `npm run check`. Commit `feat(cli): refuse an agent write over values changed since its read`.

### Task 4: Requests in `kinetic apply`

**Risk:** High. The ledger decides which changes count as the agent's own; a wrong "own" set lets an agent overwrite the user.

**Files:**
- Create: `apps/desktop/src/main/agent-requests.ts`
- Modify: `apps/desktop/src/main/cli-apply.ts`, `apps/desktop/src/main/cli.ts`, `apps/desktop/src/main/cli-commands.ts`, `apps/desktop/src/main/agent-write.ts` (note `request`)
- Test: `apps/desktop/test/unit/agent-requests.test.ts`, `apps/desktop/test/unit/cli-apply.test.ts`

**Interfaces:**
- Consumes: Task 3's `guard`.
- Produces: `readRequest(dir, agent, id, io?): Promise<RequestLedger | null>`; `recordRequest(dir, agent, id, l: RequestLedger, io?): Promise<void>`; `RequestLedger = { base: string; last: string; own: Touched[] }`; `AgentWrite.request?: string`; `applyCalls` option `request?: string`.

- [ ] **Step 1: Failing tests:** two applies of one request, the second without `--base`, on values the first wrote: written (own); the user changes a value the first apply wrote, then the second apply touches it: refused; a new `--base` on a later apply starts the ledger over; a bad id (`../x`, 65 characters) is a usage error; two concurrent applies of one request both end with a ledger holding both writes' `own`; the note read back holds `request`.
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement; read and write the ledger inside the `guard` and `beforeWrite` hooks (under the lock); prune ledgers older than 7 days on write.
- [ ] **Step 4:** Run; PASS. `npm run docs:gen`.
- [ ] **Step 5:** Commit `feat(cli): group agent writes by request`.

### Task 5: History knows requests; Undo Agent Change undoes the newest one

**Risk:** High. It changes what Ctrl+Alt+Z takes back.

**Files:**
- Modify: `apps/desktop/src/main/project-session.ts` (pass `request` from the note), `apps/desktop/src/shared/bridge.ts` (`ProjectOutsideChange.request`), `apps/desktop/src/ui/history.ts` (`Entry.request`, `requestGroups`, `undo("others")`)
- Test: `apps/desktop/test/unit/history.test.ts`, `apps/desktop/test/unit/history-follows-move.test.ts`

**Interfaces:**
- Produces: `requestGroups(entries: readonly Entry[]): RequestGroup[]`, `RequestGroup = { by: ChangeBy; request: string; steps: Entry[] }` (write order); an entry without `request` is a group of one.

- [ ] **Step 1: Failing tests:** three outside changes of one request: one Undo Agent Change undoes all three in one write; your own edit between steps 2 and 3 on another value stays; your edit to a value step 1 wrote makes Undo ask the existing question; another agent's entry between steps ends the group, and Undo Agent Change undoes only the newest group; entries without `request` undo one by one as today.
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement: `undo("others")` calls the `undoTo` path with the newest done group's first step.
- [ ] **Step 4:** Run; PASS.
- [ ] **Step 5:** Update `docs/guide/app-shell.md` (History). Commit `feat(desktop): undo an agent's whole request`.

### Task 6: Redo Agent Change redoes the whole request in one write

**Risk:** High. A new multi-entry redo path; a half-redone request is an anti-goal.

**Files:**
- Modify: `apps/desktop/src/ui/history.ts` (`redoGroup`, `redo("others")`)
- Test: `apps/desktop/test/unit/history.test.ts`, one case in `apps/desktop/test/integration/` for the agent-apply flow (the file that already drives `kinetic apply` with the app open)

**Interfaces:**
- Consumes: Task 5's `requestGroups`.
- Produces: `redoGroup(group: RequestGroup): Promise<boolean>`: all steps' redo calls, oldest first, as one write; refused whole (existing Redo toast naming the later change) when any step's values changed since its undo.

- [ ] **Step 1: Failing tests:** undo then redo a three-step request gives the file back byte for byte; your change to one step's value after the undo refuses the redo whole and the file is unchanged; the redo is one write (one `heard` number).
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement on `redoOne`'s checks, run over the group's steps before one write.
- [ ] **Step 4:** Run; PASS.
- [ ] **Step 5:** `npm run check`. Commit `feat(desktop): redo an agent's whole request`.

### Task 7: History panel groups a request

**Risk:** Medium. Visible UI with keyboard and accessibility rules; no data path changes.

**Files:**
- Modify: `apps/desktop/src/ui/panels/history/history-view.ts`, `apps/desktop/src/ui/panels/history/HistoryPanel.tsx`, `apps/desktop/src/ui/panels/history/history.css`, the History area strings file in `apps/desktop/src/shared/strings/en/`
- Test: `apps/desktop/test/unit/history-view.test.ts`, the History panel integration test

**Interfaces:**
- Consumes: Task 5's `requestGroups`.
- Produces: `HistoryRow.group?: { count: number; open: boolean; steps: HistoryRow[] }`.

- [ ] **Step 1: Failing tests:** `historyRows` gives one row for a three-step request at its newest step's place with `count: 3`; a request with your edit between steps still gives one group row plus your row in its own place; the group row's accessible name says the count and the agent; Right opens, Left closes, arrows move into the steps; choosing a step row undoes back to it (existing `undoTo`); the strike preview of the group row covers all its steps.
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement with kit components and tokens; the count is a badge, the disclosure an icon button with its words in the tooltip and accessible name.
- [ ] **Step 4:** Run; PASS; `npm run kit:snapshots` if a kit piece changed.
- [ ] **Step 5:** Commit `feat(desktop): show an agent request as one history row`.

### Task 8: Docs, roadmap and the final check

**Risk:** Low. Docs only, after the behaviour is reviewed.

**Files:**
- Modify: `docs/guide/ax.md` (requests and bases for agents), `ROADMAP.md` (#248 Layer 1 and #289 done; Layer 2 placed per the owner's answer to question 8)

- [ ] **Step 1:** Write the agent workflow in `ax.md`: inspect, keep `revision`, apply with `--base` and `--request`, on `conflict.changedSince` read again.
- [ ] **Step 2:** `npm run docs:check`; PASS.
- [ ] **Step 3:** `npm run check`; PASS.
- [ ] **Step 4:** Commit `docs: describe agent requests and conflicts`. The PR says `Closes #289` and `Part of #248`.

## Redo-better candidates

- **Small:** `cli-apply.ts` passes `applyProjectBatch` eight positional arguments; Task 3 adds another option. Folding the positional ones into the options object would make the next addition a one-line change.
