# MCP Server Implementation Plan (#400, #210)

> **DO NOT START.** This plan waits for the owner to approve the spec, and then for #103 (agent access) and #104 (settings tools) to be merged. An answer that differs from a recommendation changes the tasks named beside it below.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax. Review depth follows each task's risk tier (CLAUDE.md, Plans).

**Goal:** `kinetic mcp` lets an agent find its way in a project, change it, see it and export it, under the same rules as the app and the CLI.

**Architecture:** A new CLI command runs an MCP server over stdio in the existing Electron CLI mode. Its tools come from one registry (ADR 0017) whose entries are linted when registered. Handlers call the existing code: `applyCalls`, `RenderHost`, the settings functions from #104 and the gate from #103. Read ids and what each read showed feed the existing conflict rule.

**Tech Stack:** TypeScript, zod 4, `@modelcontextprotocol/server` 2.x (new dependency), Electron, vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-mcp-server-design.md`. Decision numbers (D1 to D11) and trials (T1 to T5) are the spec's.

**Decisions and the tasks they change:** D1: 5. D2: 4, 6, 8, 11. D3: 2, 7. D4: 7. D5: 3, 8. D6: 9. D7: 5. D8: 6, 16. D9: 13. D10: 14. D11: 5.

## Global Constraints

- Conventional Commits; never skip the hook. The failing test comes first.
- Standard output carries only the protocol. Nothing under the server may `console.log`.
- A handler holds no conflict, access or validation rule of its own.
- Paths in this plan are proposals until the task starts: #103 and #104 may have moved things. Read the current code first.
- Look up the MCP SDK's current documentation before using it (spec, Sources).
- Full `npm run check` after Tasks 3, 6, 9, 12 and 15.
- Tool descriptions, refusals and the approval form are read by people too: `docs/guide/copy.md`.

## Review Focus

1. The user changes a value the agent was never shown; the agent reads something else, then writes the first value: refused, never overwritten (Task 7).
2. An approval is replayed with other arguments, after the project changed, or after ten minutes: asked again, never run (Task 9).
3. The client answers the form with nothing, a wrong type or a cancel: a no (Task 9).
4. Two edits of one request arrive together: both land, in order, as one History entry by that agent (Tasks 3, 8).
5. A path reaches outside the allowed folders through a link, `..` or another drive: refused for reading and writing (Tasks 5, 12).
6. The client closes the input during an edit or an export: the file is whole or unchanged, and no partial video is left (Tasks 8, 12).

---

## Step 1: Safer writes

### Task 1: Record the approval

**Risk:** Low. Docs and issues only.

**Files:** Modify `docs/decisions/0017-agent-tool-registry.md`, `docs/decisions/0007-extension-api.md`, the spec's status line, `ROADMAP.md`.

- [ ] **Step 1:** Record the owner's answers in the spec. Set ADR 0017 to accepted, with any change.
- [ ] **Step 2:** Add to ADR 0007, under Next doors: "agent-facing contributions are data or headless code; page code only shows and starts (ADR 0017)".
- [ ] **Step 3:** Open an issue for the technique folder trial (T3) and one for each point the spec's coverage tables leave open that has no issue. Only then close #210 and #350, linking the tables.
- [ ] **Step 4:** Run `npm run docs:check`; expected: passes. Commit `docs: accept the mcp server design`.

### Task 2: Read ids (#399)

**Risk:** High. It decides which of the user's changes an agent may write over, and changes the stored ledger.

**Files:** Modify `apps/desktop/src/main/revisions.ts`, `agent-requests.ts`, `cli-apply.ts`, the `inspect` command and `cli-commands.ts`, `docs/guide/ax.md`. Test: `revisions.test.ts`, `agent-requests.test.ts`, `cli-apply.test.ts` in `apps/desktop/test/unit/`.

**Interfaces:** Produces `newReadId(revision): string` (`<revision>-<6 hex>`), `parseBase(text): { revision, read? } | null`, and an optional `reads` list on `RequestLedger`.

- [ ] **Step 1: Failing tests:** the exact sequence in #399 is refused on its last step; a read id seen before goes on with its request; a new one starts it over; a bare revision behaves as today; a ledger written before this change still reads; a malformed id is `conflict.baseUnknown`; a refused step whose read was new still counts that read as new next time (the case in #402).
- [ ] **Step 2:** Run them; expected: fail.
- [ ] **Step 3:** Implement. Keep the revision file named by its revision, so two reads share one file.
- [ ] **Step 4:** Run them, then regenerate the docs. Commit `fix(desktop): give each agent read its own id`.

### Task 3: Several agent writes in a row (#398)

**Risk:** High. It changes how the app attributes outside changes, under the write lock.

**Files:** Modify `apps/desktop/src/main/agent-write.ts`, `project-session.ts`, `cli-apply.ts`. Test: their unit tests, and one integration test with the app open.

**Interfaces:** Produces a note file holding up to 32 links `{ id, agent, label, request, before, after }`, and a function giving the chain from a known state to the current one, or null.

- [ ] **Step 1: Failing tests:** two writes before the app looks become two changes with their agent and request; a missing link or revision gives one outside edit, as today; a person's save in the middle isn't credited to the agent; an old single note still reads; an undone change told by its note once isn't told again; a dry run racing a real step leaves the ledger as the real step wrote it.
- [ ] **Step 2:** Run them; expected: fail.
- [ ] **Step 3:** Implement. The dry run compares project.json under the lock before writing the ledger.
- [ ] **Step 4:** Run them and the full check. Commit `fix(desktop): keep every agent write in a run of writes`.

## Step 2: The registry and a reading server

### Task 4: The tool registry and guards 1, 2, 4 and 6

**Risk:** Medium. Every later tool, extensions' included, depends on these checks refusing the right things.

**Files:** Create `apps/desktop/src/main/mcp/registry.ts`, `apps/desktop/src/main/mcp/tool-lint.ts`. Test: `apps/desktop/test/unit/mcp-registry.test.ts`.

**Interfaces:** Produces `defineTool({ name, owner, purpose, resource, access, description, input, output, hints, evals, run })`, `registerTool(tool)`, `listTools()` in a fixed order, and `toolProblems(tool): string[]`.

- [ ] **Step 1: Failing tests,** one bad tool for each rule: no purpose, unknown category, no eval, same purpose and resource as another, undescribed parameter, number without a unit, bare `id`, loose schema, an id with no name in the output, hints that disagree with the category, names that differ only by `.` and `_`, an extension tool without its owner. Also: the listed exemptions pass.
- [ ] **Step 2:** Run; expected: fail. **Step 3:** Implement. **Step 4:** Run. Commit `feat(desktop): add the agent tool registry`.

### Task 5: `kinetic mcp`

**Risk:** High. A new long-lived process, a new dependency and the boundary that confines paths.

**Files:** Create `apps/desktop/src/main/mcp/server.ts`, `apps/desktop/src/main/mcp/projects.ts`. Modify `cli-commands.ts`, `cli.ts`, `apps/desktop/package.json`. Test: `mcp-projects.test.ts` (unit), `mcp-server.test.ts` (integration).

**Interfaces:** Produces `resolveProject(allowed, given?)` and `confine(root, path)`, each giving a path or a `Refusal`; `agentOfClient(name?)`; and `kinetic mcp --config`.

- [ ] **Step 1: Failing unit tests:** links, `..`, another drive and a missing folder are refused; one allowed project needs no argument, several do; odd client names become a valid agent name.
- [ ] **Step 2: Failing integration tests,** over a real child process: a current and an older client both list the same tools; every line on standard output is protocol, also when a component logs or a render fails; closing the input ends the process; it runs while the app has the project open.
- [ ] **Step 3:** Implement with the SDK's stdio server. Register with the SDK only from `listTools()`.
- [ ] **Step 4:** Check the installed app's size before and after the dependency, and report it.
- [ ] **Step 5:** Run the tests; regenerate the CLI doc. Commit `feat(desktop): add the kinetic mcp command`.

### Task 6: `find`, `learn`, `check`, and guards 3 and 5

**Risk:** Medium. It only reads, but every agent relies on these answers.

**Files:** Create `apps/desktop/src/main/mcp/tools/find.ts`, `learn.ts`, `check.ts`, `apps/desktop/src/main/techniques.ts`, and a 500-clip fixture builder in `apps/desktop/test/helpers/`. Modify the CLI for `kinetic learn`. Test: a unit test each; `apps/desktop/test/contract/mcp-tools.contract.test.ts`.

**Interfaces:** Produces `resolveItem(doc, text)`, shared by later tools: one item, or a refusal listing the matches. `find` hands out read ids with what they showed, for Task 7.

- [ ] **Step 1: Failing tests:** two clips with one name are listed with track and time; every page of a long answer together gives every item once; a cut answer says how many are missing and which argument narrows it; `check` without a range says it drew nothing; an unreadable technique folder is skipped with a reason; a link out of a technique folder isn't followed; a script in one is returned as text and never run.
- [ ] **Step 2: Failing contract tests:** every registered tool's default call on 500 clips stays in budget (renders and exports stubbed); every refusal of every tool passes `refusalLint`.
- [ ] **Step 3:** Implement. `learn` reads the registries the generated docs use, not the Markdown files.
- [ ] **Step 4:** Run the full check. Commit `feat(desktop): let agents find, learn and check`.

## Step 3: Writing

### Task 7: What a read covers (D4)

**Risk:** High. It is what stops a partial read from hiding the user's change.

**Files:** Create `packages/project/src/coverage.ts`. Modify `packages/project/src/conflicts.ts`, `apps/desktop/src/main/agent-requests.ts`, `cli-apply.ts`. Test: `packages/project/test/coverage.test.ts`, `agent-requests.test.ts`.

**Interfaces:** Produces `covers(shown, touched): Touched[]` (what wasn't shown), and an optional `shown` on the read passed to `applyCalls`. Without it, everything counts as shown, so the CLI is unchanged.

- [ ] **Step 1: Failing tests:** the sequence in the spec, section 3, is refused `conflict.notRead` with the current value and a new read id, and one retry goes through; a value changed by the user and not shown by the new read stays the user's; adding a clip needs no read of it; a key on an animated value that wasn't shown is refused; values the request wrote itself count as shown; more than 20 unshown values name the `find` to make; a user's change between that refusal and the retry is still refused.
- [ ] **Step 2:** Run; expected: fail. **Step 3:** Implement. **Step 4:** Run, and update `docs/guide/ax.md`. Commit `feat(project): refuse agent writes to values it was not shown`.

### Task 8: `edit`

**Risk:** High. It writes the user's project.

**Files:** Create `apps/desktop/src/main/mcp/tools/edit.ts`, `apps/desktop/src/main/mcp/project-queue.ts`. Test: `mcp-edit.test.ts` (unit and integration).

- [ ] **Step 1: Failing tests:** one request of several calls is one History entry with the app open, and Undo Agent Change takes it all back; two edits sent together land in order; a failed one doesn't block the next; a cancelled one that is waiting writes nothing, one that has started ends whole; closing the input does the same; two servers using the same request id stay apart; the result equals what `kinetic apply` gives for the same calls.
- [ ] **Step 2:** Implement over `applyCalls`. Until Task 9 lands it refuses unless Editing is Allowed.
- [ ] **Step 3:** Test an edit landing while the app saves and quits (spec, section 9): both changes are in the file.
- [ ] **Step 4:** Run. Commit `feat(desktop): let agents edit through mcp`.

### Task 9: The gate and the approval form

**Risk:** High. It is the user's only say over an Ask First action.

**Files:** Create `apps/desktop/src/main/mcp/approval.ts`. Modify the server, and #103's gate if it needs to return a question. Test: `mcp-approval.test.ts` (unit and integration).

**Interfaces:** Consumes #103's gate. Produces a prepared question `{ text, action, expires }` that the in-app card (#23) can show later.

- [ ] **Step 1: Failing tests:** each level for each category; a client that declares no form gets `access.needsApproval`; Allow Once runs exactly once; other arguments, a changed project, a changed signature and an expired approval ask again; decline, cancel, empty and wrong type are a no; a setting changed to Blocked while the form is open refuses; an unreadable stored level is Blocked; agent and project text in the form is quoted and shortened; an older client gets the same form.
- [ ] **Step 2:** Implement with the SDK's signed state, using a key made at start and never stored.
- [ ] **Step 3:** Try it by hand in Claude Code, in a normal and an unattended run. Record what appeared.
- [ ] **Step 4:** Run the full check. Commit `feat(desktop): ask before an agent acts outside its access`.

### Task 10: `list_settings` and `set_setting`

**Risk:** Medium. It writes user settings, through checks #104 already tests.

**Files:** Create `apps/desktop/src/main/mcp/tools/settings.ts`. Test: `mcp-settings.test.ts`.

- [ ] **Step 1: Failing tests:** a blocked setting is neither listed nor readable nor writable, and the answer counts the hidden ones; every `kinetic.agent.access` setting is refused; an ask setting asks; a project setting is one undoable entry; a refused value names what is accepted; the answers match `kinetic settings`.
- [ ] **Step 2:** Implement over #104's functions. **Step 3:** Run. Commit `feat(desktop): give agents the settings tools`.

## Step 4: Seeing and exporting

### Task 11: The safe-zone core (#88), `look`, and T2

**Risk:** Medium. A wrong frame or label misleads every visual decision, but nothing is written.

**Files:** Move the pure parts of `apps/desktop/src/shared/safe-zones/` to `packages/project/src/safe-zones/`. Create `apps/desktop/src/main/mcp/tools/look.ts`, `apps/desktop/src/main/frame-strip.ts`. Test: the moved tests, `frame-strip.test.ts`, `mcp-look.test.ts`, one golden strip.

- [ ] **Step 1:** Move the core in its own commit, with no change in behaviour: `refactor(project): move the safe-zone core`.
- [ ] **Step 2: Run T2 first:** three picture sizes and two strip layouts, with and without structured data, in Claude Code and one other client. Record the result in the spec; it fixes the output.
- [ ] **Step 3: Failing tests:** each cell matches `kinetic render-frame` for its frame; the frames named are the frames drawn; `at: "changes"` gives the frame before, at and after a cut; hiding a clip leaves project.json byte for byte; a failed render gives an error and no picture; a throwing clip is named even when one frame in the strip fails; `before` says that component code is today's; a clip outside the safe zone is a note, never a problem.
- [ ] **Step 4:** Implement over one kept `RenderHost`, and test that it recovers after a component hangs.
- [ ] **Step 5:** Run. Commit `feat(desktop): let agents see frames`.

### Task 12: `export`

**Risk:** High. It writes files, possibly over the user's own and outside the project.

**Files:** Create `apps/desktop/src/main/mcp/tools/export.ts`. Test: `mcp-export.test.ts`.

- [ ] **Step 1: Failing tests:** an existing file is refused without `overwrite`; a path outside the project, by `..` or by link, needs Files Outside the Project too; project.json, a component or an asset can never be the target; cancelling or closing the input leaves no partial file; a clip that fails to draw is reported with the finished file.
- [ ] **Step 2:** Implement over `exportMp4`. **Step 3:** Run the full check. Commit `feat(desktop): let agents export`.

## Step 5: Measuring and shipping

### Task 13: Friction capture (#74)

**Risk:** Medium. It records how people's agents work, so what it must not record matters more than what it does.

**Files:** Create `apps/desktop/src/main/mcp/friction.ts`. Modify the server (`--dev`) and the CLI (`kinetic friction`). Test: `mcp-friction.test.ts`.

- [ ] **Step 1: Failing tests:** without `--dev` no file is written and `report_friction` isn't listed; a project whose names, text and paths are marker words leaves none of them in the log; a retry after a refusal is counted; the log has a size limit.
- [ ] **Step 2:** Implement. **Step 3:** Run. Commit `feat(desktop): record agent friction in development mode`.

### Task 14: Evals and guard 7

**Risk:** Medium. It spends money, and a wrong score would steer later design.

**Files:** Create `evals/mcp/` (tasks, fixtures, scorer, runner), and an `eval:mcp` script in `package.json`. Test: a unit test for the scorer, with no model.

- [ ] **Step 1:** Build the planted-fault task first, with its unchanged control, then the others in the spec, section 12. Keep a fifth held out in its own folder.
- [ ] **Step 2: Failing scorer tests:** a known good and a known bad transcript get the right scores, false alarms and changed control frames included.
- [ ] **Step 3:** The runner prints the expected cost and stops at a cap. **Ask the owner before the first paid run.**
- [ ] **Step 4:** Run one baseline. Report its cost and scores to the owner, who sets the cap (D10).
- [ ] **Step 5:** Run T1 and T5. Change the tools only where the numbers say so, and record both in the spec. Commit `test: add the mcp evals`.

### Task 15: Packaged builds and the guide

**Risk:** High. It is the only proof that a person who installs Kinetic can use any of this.

**Files:** Modify `scripts/package/` and the release smoke tests. Create `docs/guide/mcp.md`, linked in `docs/README.md` and `docs/doc-map.json`. Modify `docs/guide/ax.md`, `CLAUDE.md` (the registry's row in Extension points), `ROADMAP.md`.

- [ ] **Step 1: T4:** on the packaged Windows app, the AppImage and the `.deb`, start the server as a client would, list the tools, make one edit and close the input. If Windows standard output isn't clean, stop and bring the owner the options before shipping there.
- [ ] **Step 2:** Make that exchange part of the release smoke test.
- [ ] **Step 3:** Write the guide: set up a client, what each level does, that access is a guard rail and not a security boundary, that your AI client sends what it reads to its model.
- [ ] **Step 4:** Follow the guide from scratch on one machine. Run the full check. Commit `docs: add the mcp guide`.

### Task 16: The technique folder trial (T3)

**Risk:** Medium. Its result fixes a format that others will write to.

**Files:** One example folder under `examples/`, the trial's record beside the evals. The manifest decision goes in its own ADR.

- [ ] **Step 1:** Write one technique in two formats: Agent Skills, and a plain index with files.
- [ ] **Step 2:** Run the same brief without a folder and with each, then one human revision and one agent revision after it (#351). Same cost rule as Task 14.
- [ ] **Step 3:** Report to the owner with rendered results side by side. They choose the format. Not a blocker for releasing the server.
