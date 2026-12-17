# MCP Server Implementation Plan (#400, #210)

> **Accepted by the owner, 2026-12-16,** with the qualifications in the spec. Tasks 1, 2 and 14 start at once. Task 3 builds on #103 and #104. Task 5 and later wait for Task 2's result. Tracked in #414. Return to the owner only if building or testing shows a materially different trade-off.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax. Review depth follows each task's risk tier (CLAUDE.md, Plans).

**Goal:** `kinetic mcp` lets an agent find its way in a project, change it, see it and export it, under the same rules as the app and the CLI.

**Architecture:** A new CLI command runs an MCP server over stdio in the existing Electron CLI mode. Its tools come from one registry (ADR 0017), and one wrapper checks input, asks the access gate and shapes refusals. Handlers call the existing code: `applyCalls`, `RenderHost`, the settings functions from #104. A record of what each read showed feeds the existing conflict rule.

**Tech Stack:** TypeScript, zod 4, `@modelcontextprotocol/server` 2.x (new dependency), Electron, vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-mcp-server-design.md`. Decision numbers (D1 to D12) and trials (T1 to T5) are the spec's.

**Decisions and the tasks they change:** D1: 2, 6. D2: 5, 7, 8, 10. D3: 3, 7, 9. D4: 9. D5: 4, 10. D6: 11, 13. D7: 6. D8: 8, 20. D9: 19. D10: 16. D11: 6. D12: 18, 19.

## Global Constraints

- Conventional Commits; never skip the hook. The failing test comes first.
- Standard output carries only the protocol. Nothing under the server may `console.log`.
- A handler holds no conflict, access or validation rule of its own.
- Paths here are proposals until the task starts. Read the current code first, and look up the MCP SDK's current documentation.
- **Each tool's task also writes its eval task** (`evals/mcp/tasks/`): the project, the request and a result a program can check. No model runs before Task 16.
- Full `npm run check` after Tasks 4, 7, 10, 13, 15 and 17.
- Tool descriptions, refusals and the approval form are read by people too: `docs/guide/copy.md`.

- **Say only what Kinetic enforces.** A row or a form decides what Kinetic does for an agent. No UI text, refusal, tool description, log or doc says or suggests that Kinetic controls an agent's own file access, or that a person gave an approval: the AI app sent it.
- **Clients: what the SDK supports, as the SDK supports it.** No code of our own for other clients. If an older client needs a workaround, drop the case and report it.
- **Unsure how something behaves? Test it** and record the result. No abstraction for a case nobody has seen.

## Review Focus

1. The user changes a value; the agent finds something else, then writes the first value: refused, never replaced (Task 9). The same after a restart with an expired id, and with the id left out once an expired one was seen.
2. An approved export is sent again, or with other arguments: never runs twice (Task 11). An approval never reaches `kinetic settings` (Task 13).
3. The client answers the form with nothing, a wrong type, a cancel, or too late: a no (Task 11).
4. Two edits of one request arrive together: both land, in order, as one History entry by that agent (Tasks 4, 10).
5. A path reaches outside through a link, `..` or another drive, or an export names an asset: refused (Tasks 6, 12).
6. The client closes the input during an edit or an export: the file is whole or unchanged, and no partial video is left (Tasks 10, 12).

---

## Step 1: The risk first

### Task 1: Record the approval

**Risk:** Low. Docs and issues only.

**Files:** Modify ADR 0017, `docs/decisions/0007-extension-api.md`, the spec's status line, `ROADMAP.md`.

- [x] **Step 1:** Record the owner's answers in the spec, the confirm list included. Set ADR 0017 to accepted, with any change.
- [x] **Step 2:** Add to ADR 0007, under Next doors: "agent-facing contributions are data or headless code; page code only shows and starts (ADR 0017)".
- [x] **Step 3:** Open an issue that tracks building the server, in the MCP milestone, with this plan's tasks. Put #103, #104 and #233 in relation to it.
- [x] **Step 4:** Open an issue for T3, and one for each point the coverage tables call open that has none. Only then close #210 and #350, linking the tables.
- [x] **Step 5:** Run `npm run docs:check`; expected: passes. Commit `docs: accept the mcp server design`.

### Task 2: Spike: does packaged Windows get its input? (T4)

Depends on no other branch: it may start as soon as the owner approves.

**Risk:** High. If it fails, the server can't work on Windows as designed.

**Files:** Throwaway code on its own branch, never merged. Record: `docs/superpowers/spikes/<date>-mcp-windows-stdin.md`.

- [x] **Step 1:** Make a minimal build: the app's CLI mode answers one request read from standard input and ends when the input closes. No SDK.
- [x] **Step 2:** Package it for Windows and install it. From a separate program, start the installed `.exe` with piped input and output, send one request, read the answer, close the input. Expected for a pass: the answer is the only output, and the process is gone within 5 seconds. Run it 20 times, and once with the app open.
- [x] **Step 3:** Do the same with the AppImage and the `.deb`.
- [x] **Step 4:** If Windows fails, try in this order and record each: reading the input handle directly; Kinetic's own `.exe` in Electron's Node mode as the go-between; a small console program with a named pipe. For the last, prove that another user can't open the pipe and that both processes end together.
- [x] **Step 5:** Report the result. **Task 5 and later don't start before it.** If the plain way passes, go on. If a fallback is needed, report its real cost; D1 already accepts a small extra program, so ask the owner only if it differs from what D1 describes or if nothing works. Commit the record: `docs: record the mcp windows input spike`.

**Result (2026-12-16):** the plain way fails on Windows; `Kinetic.exe` in Node mode as the go-between passed 20 of 20 and every other check; Linux passes the plain way. It costs less than what D1 accepts, so the later tasks may start. [Record](../spikes/2026-12-16-mcp-windows-stdin.md).

## Step 2: Safer writes

### Task 3: Read ids on the command line (#399, #402)

**Risk:** High. It decides which of the user's changes an agent may write over, and changes the stored ledger.

**Files:** Modify `apps/desktop/src/main/revisions.ts`, `agent-requests.ts`, `cli-apply.ts`, `cli.ts`, `cli-commands.ts`, `docs/guide/ax.md`. Test: `revisions.test.ts`, `agent-requests.test.ts`, `cli-apply.test.ts` in `apps/desktop/test/unit/`. Builds on #405.

**Interfaces:** Produces `newReadId(revision): string` (`<revision>-<15 hex>`) and `parseBase(text): { revision, read? } | null`. `known` in `RequestLedger` holds read ids as well as revisions.

- [x] **Step 1: Failing tests:**
  - the exact sequence in #399, with read ids, is refused on its last step; with bare revisions it behaves as today (the known gap, named in the test)
  - the sequence in #402 lands at 60, or is refused: a new id whose step was refused still starts the request over
  - an id already seen goes on with the request, also when its revision equals `refusedAt`, and is refused again; it never follows a clip others moved (one more read, as with a bare revision)
  - `refusedAt` still makes a bare revision a new read
  - a write without a base is still checked from the command's own first read
  - a ledger written before this change still reads; a malformed id is `conflict.baseUnknown`
- [x] **Step 2:** Run them; expected: fail.
- [x] **Step 3:** Implement. Keep the revision file named by its revision, so two reads share one file.
- [x] **Step 4:** Run them, then regenerate the docs. Say in `docs/guide/ax.md` that the gap stays for bare revisions. Commit `fix(desktop): give each agent read its own id`.

### Task 4: Several agent writes in a row (#398)

**Risk:** High. It changes how the app attributes outside changes, under the write lock.

**Files:** Modify `apps/desktop/src/main/agent-write.ts`, `project-session.ts`, `cli-apply.ts`. Test: their unit tests, and one integration test with the app open.

**Interfaces:** Produces a note file holding up to 32 links `{ id, by, label, request, before, after }`, and a function giving the links from a known state to the current one, or null.

- [x] **Step 1: Failing tests:**
  - **every agent write keeps the revision before and after it:** with and without a base, with a request, and when others changed something (today that case keeps none)
  - two writes before the app looks become two changes with their agent and request
  - a missing link or a pruned revision gives one outside edit, as today
  - a person's save in the middle isn't credited to the agent
  - an old single note still reads, and no link is told twice
  - a dry run racing a real step leaves the ledger as the real step wrote it
- [x] **Step 2:** Run them; expected: fail.
- [x] **Step 3:** Implement. The dry run compares project.json under the lock before writing the ledger.
- [x] **Step 4:** Run them and the full check. Commit `fix(desktop): keep every agent write in a run of writes`.

## Step 3: The registry and a reading server

### Task 5: The tool registry and guards 1, 2, 4 and 6

**Risk:** Medium. Every later tool, extensions' included, depends on these checks refusing the right things.

**Files:** Create `apps/desktop/src/main/mcp/registry.ts`, `tool-lint.ts`, and the eval task format in `evals/mcp/`. Test: `apps/desktop/test/unit/mcp-registry.test.ts`.

**Interfaces:** Produces `defineTool({ name, owner, purpose, resource, access, description, input, output, hints, evals, run })`, `registerTool(tool)`, `listTools()` in a fixed order, and `toolProblems(tool): string[]`. `access` is an `AgentAccessCategory`, `"reads"`, or a function of the input (for `set_setting`).

- [x] **Step 1: Failing tests,** one bad tool for each rule: no purpose, unknown category, no eval task or one that doesn't load, same purpose and resource as another, undescribed parameter, number without a unit, bare `id`, loose schema, an id with no name in the output, hints that disagree with the category, names that differ only by `.` and `_`, an extension tool without its owner. Also: the listed exemptions pass.
- [x] **Step 2:** Run; expected: fail. **Step 3:** Implement. **Step 4:** Run. Commit `feat(desktop): add the agent tool registry`.

### Task 6: `kinetic mcp` and the wrapper

**Risk:** High. A new long-lived process, a new dependency and the boundary that confines paths.

**Files:** Create `apps/desktop/src/main/mcp/server.ts`, `run-tool.ts`, `projects.ts`, `powers.ts`, `apps/desktop/src/main/kept-host.ts`, and `apps/desktop/src/main/mcp-bridge.cjs`, the go-between on Windows. Modify `cli-commands.ts`, `cli.ts`, `apps/desktop/package.json`; on Windows, what Task 2 decided. Test: `mcp-projects.test.ts`, `mcp-run-tool.test.ts`, `mcp-powers.test.ts`, `kept-host.test.ts` (unit), `mcp-server.test.ts` and, with the app open, `app-mcp.test.ts` (integration).

**Interfaces:** Produces `fixFor(code, tool)`, the server's advice for a shared refusal; `resolveProject(allowed, given?)` and `confine(root, path, field)`, each giving a path or a `Refusal`; `agentOfClient(name?)`; `runTool(tool, rawInput, context)`; and `kinetic mcp --config <folder>`.

- [ ] **Step 1: Failing unit tests:** links, `..`, another drive and a missing folder are refused; no folder at all is a usage error; one project needs no argument, several do; odd client names become a valid agent name; `--config` prints the project's full path, spaces and quotes included, and on Windows the go-between's command with `ELECTRON_RUN_AS_NODE`; on Linux, started with only the variables the SDK's client passes on plus what `--config` prints, the server starts.
- [ ] **Step 2: Failing wrapper tests:** a missing, unknown and wrong-type argument each give a refusal with code, field and example, never the SDK's text; the whole refusal is in the text and under 8,000 characters with 300 conflicts; a handler that throws gives a refusal with no stack; **an access, settings or write refusal gets the server's own fix and argument names:** over every `agentAccess.*`, `setting.*` and `project.write.*` code, no text names a `kinetic` command, a `--` option or a field the tool doesn't have, and a code without a server fix fails the test. **The category is enforced before the handler:** the access function is called only on the checked input; null counts only for `set_setting`; a throw, a promise, undefined, "reads" from a function or an unknown category is a refusal; tools named `edit` and `export` never reach `run` while their row is Blocked.
- [ ] **Step 3: Failing integration tests,** over a real child process: the published schema is the strict one; a current client and one on the oldest protocol the SDK serves list the same tools; every line on standard output is protocol, also when a component logs or a render fails; closing the input ends the process; it runs while the app has the project open. The go-between, run with the test machine's own Electron: bytes pass unchanged both ways (1 MB, a character cut in two), only a blank start is dropped, the exit code comes through, and killing either process ends the other.
- [ ] **Step 4:** Implement with the SDK's stdio server, registering only from `listTools()`. Give the SDK a schema object that publishes the strict schema and passes the input through.
- [x] **Step 5:** Report the installed app's size before and after the dependency: 3.4 MB more installed (0.8% on Windows, 1.0% on Linux), 0.6 to 0.8 MB more to download. Regenerate the CLI doc. Commit `feat(desktop): add the kinetic mcp command`.

### Task 7: `find`

**Risk:** Medium. It only reads, but every other tool relies on its answers and ids.

**Files:** Create `apps/desktop/src/main/mcp/tools/find.ts`, `items.ts`, `pages.ts` and `budgets.ts` beside its folder, the eval task, and the 500-clip project in `evals/mcp/many-clips.ts`, which the tests use too. Test: `mcp-find.test.ts`; `apps/desktop/test/contract/mcp-tools.contract.test.ts`.

**From the review:** `find` must not ship together with `edit` before Task 9: until then nothing uses what it says was shown, and an agent could overwrite a change it never saw.

**Interfaces:** Produces `resolveItem(items, text, field, narrow?)`: one item, or a refusal listing the matches (`itemsOf(project, components)` gives the items). `findPage` gives each page with its own `read_id` (`rd_<revision>_<hex>`), the read it continues and the list of values it showed in full, for Task 9. `changed_by_others` comes with Task 9's record.

- [ ] **Step 1: Failing tests:** two clips with one name are listed with track and time; **one id per page, one snapshot:** the pages of a long answer together give every item once, each with an id that continues the last page's, also when the project changes between pages; a value too long for the budget is paged on its own for a single item, and its parts together give the whole value; a cut answer says how many are missing and which argument narrows it; a value cut short isn't in the list of values shown; **a tool description over 4,000 characters is refused when the tool registers,** by the tool lint, from the same constant the budgets use; `detailed` gives each key's value and easing, the component's source and its editable props.
- [ ] **Step 2: Failing contract tests (guards 3 and 5),** for every registered tool: the default call on 500 clips stays in budget, and every refusal passes `refusalLint`.
- [ ] **Step 3:** Implement. **Step 4:** Run the full check. Commit `feat(desktop): let agents find things in a project`.

### Task 8: `learn` and `check`

**Risk:** Medium. They only read, but technique folders hold other people's files.

**Files:** Create `apps/desktop/src/main/mcp/tools/learn.ts`, `check.ts`, `apps/desktop/src/main/techniques.ts`, `apps/desktop/src/main/mcp/topics.ts` (the topics' text, which the generated docs now take from it too). Modify the CLI for `kinetic learn`. Test: a unit test each.

- [ ] **Step 1: Failing tests:** every public operation, component and modifier is a topic; a technique without a readable `SKILL.md` is skipped with a reason; a link out of a technique folder isn't followed; a script in one is returned as text and never run; project content is marked as the project's; `kinetic learn` gives the same text; `check` without a range says it drew nothing, and with one names the clip and frame that failed.
- [ ] **Step 2:** Implement. No technique folder ships. `learn` reads the registries the generated docs use, not the Markdown files. The technique format lives in one file, so T3 can change it.
- [ ] **Step 3:** Run. Commit `feat(desktop): let agents learn and check`.

## Step 4: Writing

### Task 9: What the agent has seen (D3, D4)

**Risk:** High. It is what stops a partial read from hiding the user's change.

**Files:** Create `apps/desktop/src/main/mcp/seen.ts`, with its pure part beside the conflict rule in `packages/project/src/`. Modify `conflicts.ts` (the fix text is given by the caller; the limit of 256 is the caller's), `cli-apply.ts` (takes what others changed, in place of a base). Test: `packages/project/test/seen.test.ts`, `mcp-seen.test.ts`, `conflicts.test.ts`.

**Interfaces (as built):** `context.reads(dir)` gives the record of a project (`ProjectReads`): `snapshot(readId, load)` reads the project and opens the chain, `found(chain, bytes, pages)` gives the pages' ids, `edit(readId, calls, context, apply)` runs an edit with its check. A tool edits only through `context.can.editing(dir, calls, operations, { readId, label?, dryRun?, request? })`. Without a `readId` the record itself refuses, with a `find` to call, so Task 10's schema leaves `read_id` optional. `applyCalls` takes the check as `seen` and runs it under the write lock, after `allowed`. An id names the last state in which nothing was unseen for its chain, and the server keeps that revision.

- [x] **Step 1: Failing tests, how reads add up:**
  - finds clip B; the user changes B; finds only clip A, continuing; edits B: refused with B's current value
  - a value never shown and never changed since the first find is written
  - two chained finds that each show one of two changed values together clear both, also across two requests; the same two finds without chaining clear only what each showed
  - an older id: finds made after it don't count
  - **two subagents:** X finds B; the user changes B; Y finds B; X finds A from its own id and edits B with that newest id: refused. The same when X's second find gives no id
  - **a page and an edit sent together:** the user changes B; page 1 doesn't show B; page 2, which does, and an edit of B with page 1's id arrive together: refused
  - **a restart:** the agent finds B; the user changes B; the server restarts; the agent finds only A with its old id and edits B: refused. Also when the old id was itself made while B's change was unseen
  - the same restart with the id left out and no old id ever seen: the edit passes (the known gap, named in the test)
  - **an expired id** (its revision gone, or not readable): the agent finds only A with it and edits B: refused with `read.refresh`, whether B changed or not, naming B and the `find` that shows it; after that `find` the same edit passes
  - **leaving the id out doesn't help:** an edit or a find with an expired id, then a find of A without an id, then an edit of B: refused. The same with a kept revision, for what changed since it, also when the find without an id came before the expired or kept one
  - **a second restart:** an expired id, a find of A, another restart, a find of A with the newest id, an edit of B: refused
  - after an expired id, an edit that only adds a clip passes, and a new key on a value that wasn't shown is refused; one that touches many clips is refused until all of them are shown
  - **a new session isn't slowed down:** a server never given an unknown id gives no `read.refresh`, nor does an empty id, or one this server gave for another project; one project's expired id doesn't affect another project
  - the refusal's own next call works as written: following it once, all its pages included, leads to an edit that passes; for one prop, for 30 clips, for a frame rate change on 500 clips, and for a project setting or an asset nobody changed
  - a change between pages is still unseen
  - a `concise` answer clears timing but not a changed prop; a value cut short isn't cleared, and one paged whole is, with its last part
  - `look`, `check`, `learn`, a dry run and the refusal itself clear nothing: the same edit sent again is refused again
  - an edit with an unknown id, or one from before a restart, is refused with `read.expired` and the `find` to call; one with no id is refused as a missing argument, with a `find` to call, and marks nothing as expired
  - this server's own edits are known, also to another request; another process's with the same agent name aren't
  - a value changed and put back is unseen; so is what Undo took back
  - a save between the server's check and the write lock is compared again under the lock: one that changed the edited value refuses, and an older unseen value still refuses
  - **one check:** an edit through the server never reads or writes a request ledger, so the two can't disagree
- [x] **Step 2: Failing tests, values that aren't simple:**
  - an order is cleared by a find that lists the whole track, or by chained pages that together do, and by nothing less; a place by one that lists the clip
  - `changed_by_others` shows removed clips, tracks, project settings and assets too, and each is cleared once shown
  - a clip moved by the user: a key edit follows it before a find shows the new timing and not after; a move, trim and split are refused
  - 300 changed values: an edit of an untouched clip passes, and seeing one changed clip clears that clip
  - a project that can't be compared refuses every edit until a find; after a find of A only, with the old id or without one, an edit of B is refused with `read.refresh`
  - a changed frame rate refuses an edit with frames and passes a text edit; the next find clears the rate, not the rewritten timings
  - closing a gap and changing the frame rate are refused when one clip they would move has an unseen change, and pass once `changed_by_others` has shown them, all pages included
- [x] **Step 3:** Run; expected: fail. **Step 4:** Implement. `kinetic apply` keeps its rule and its words.
- [x] **Step 5:** Run, and update `docs/guide/ax.md`. Commit `feat(desktop): track what an agent has seen`.

### Task 10: `edit`

**Risk:** High. It writes the user's project.

**Files:** Create `apps/desktop/src/main/mcp/tools/edit.ts`, `project-queue.ts`. Test: `mcp-edit.test.ts` (unit and integration).

- [x] **Step 1: Failing tests:** one request of several calls is one History entry with the app open, and Undo Agent Change takes it all back; two edits sent together land in order; a failed one doesn't block the next; a cancelled one that is waiting writes nothing, one that has started ends whole; closing the input does the same; two servers using the same request id stay apart; the result equals what `kinetic apply` gives; a `find` and an `edit` sent together can't hide a user's change; a save that lands while the edit waits for the write lock is never replaced; a conflict says to call `find`, never "use its revision"; a `setProjectPref` call for a setting whose own level is `ask` or `blocked` is refused as `setSetting` refuses it, here and in `kinetic apply` (`kinetic apply` doesn't check it today). **From the review of Task 6:** edits sent together with no base mostly refuse each other without the queue (3 of 200 landed), so a test sends many at once and all of them land; no refusal's message, as well as its fix, has a `kinetic` command or a `--` option in it.
- [x] **Step 2:** Implement over `applyCalls`. Until Task 11 lands, Ask First refuses.
- [x] **Step 3:** Test an edit landing while the app saves and quits (spec, section 9): both changes are in the file.
- [x] **Step 4:** Run the full check. Commit `feat(desktop): let agents edit through mcp`.

### Task 11: The approval form

**Risk:** High. It is the only check on an Ask First action made through the server.

**Files:** Create `apps/desktop/src/main/mcp/approval.ts`. Modify `run-tool.ts`, the Settings descriptions in `app-settings.ts`, `docs/guide/settings.md`, `docs/guide/ax.md`. Test: `mcp-approval.test.ts` (unit and integration).

**Interfaces:** Consumes `agentAccess`. Produces a prepared question `{ text, action, expires }` that the in-app card (#23) can show later, and `Approval`, an object only this file can make: good for one call and one exact action. Task 13 hands it to `setSetting`.

- [ ] **Step 1: Failing tests, the gate:** each level for each category; a client that declares no form gets `agentAccess.ask`; an unreadable choice gets `agentAccess.unreadable`, and so does one that must be made again after a repair, with no form shown; a row changed to Blocked while the form is open refuses, also between the approval and the write: an approval is kept inside `runTool` and answers only there, in the `allowed` function that the wrapper and each power ask (`Asked`, `tool.ts`), which reads the setting again first. A power gets no other way to a yes. **From the review of Task 6:** the power hands `allowed` the exact action it is about to do, and a yes is used up once, for that action only: an approved export of `a.mp4` exports neither `b.mp4` nor `a.mp4` a second time. The form is answered before the write lock is taken: `applyCalls` asks `allowed` again under it, where it may only read the setting and the yes already given, since every other write waits meanwhile. It asks before each try, so one approved edit may ask several times: those repeats belong to the one use. A failing test first that no form is ever opened under the lock. An export compares its approval with the version of the project it loaded; a dry run under Ask First is refused and gives no counts; an edit that would be refused anyway never asks.
- [ ] **Step 2: Failing tests, one use** ("approved" here means the AI app sent Allow Once): Allow Once runs once; **the same approved export sent again asks again and writes nothing**, also when both copies arrive together, and after the first one failed; other arguments, a changed project, a changed signature, an expired state and one from before a restart ask again, as a refusal or a new form, never a protocol error.
- [ ] **Step 3: Failing tests, answers:** decline, cancel, empty, wrong type and no answer are a no; text from the agent and the project is quoted and shortened; an older client gets the same form if the SDK shows it one, and else `agentAccess.ask`; no text, log or History entry says that a person approved.
- [ ] **Step 4:** Implement. Check the signed state in our own code, not through the SDK's hook. The key is made at start and never stored.
- [ ] **Step 5:** Try it by hand in Claude Code and in one other client that says it can show a form: a normal run, an unattended run, and one left unanswered. Record what appeared and how long it waited.

  It needs a person at the screen, and Claude Code uses the account's own plan. The tools are the test ones until Tasks 10 and 12. Once, in a shell in the repository:

  ```sh
  (cd apps/desktop && node build.mjs --driver test/integration/mcp-driver.ts)
  TRY="$(mktemp -d)"; mkdir "$TRY/profile" && cp -R apps/desktop/test/fixtures/ok "$TRY/Moon Mail"
  echo '{"version":2,"values":{"kinetic.agents.editing":"ask","kinetic.agents.exporting":"ask"}}' > "$TRY/profile/settings.json"
  KINETIC_USER_DATA="$TRY/profile" npx electron apps/desktop/dist/test-mcp-driver.cjs mcp "$TRY/Moon Mail" --config > "$TRY/mcp.json"
  cd "$TRY" && claude --mcp-config "$TRY/mcp.json" --strict-mcp-config
  ```

  1. **Normal:** say "Use the kinetic edit tool to set the size to 222." Let Claude Code run the tool when it asks for itself. Then Kinetic's form must come: `"…" wants to change 1 clip in "Moon Mail".` with Allow Once and Don't Allow. Choose Allow Once: `grep size "Moon Mail/project.json"` gives 222. Ask for 333 and choose Don't Allow, then again and press Esc: it stays 222, and the agent doesn't try another way.
  2. **Left alone:** ask for 444 and don't touch the form. Note when it goes away or the call ends (stop after 12 minutes), what the agent says, and that the size is still 222.
  3. **Unattended:** `claude -p "Use the kinetic edit tool to set the size to 555." --mcp-config "$TRY/mcp.json" --strict-mcp-config --allowedTools mcp__kinetic__edit`. Note the text of the refusal (`agentAccess.ask`, or `approval.declined` when it answers by itself), and that the size is still 222. A 555 means that Claude Code sent Allow Once by itself: write that down.
  4. **The other client:** the same three with the block of `$TRY/mcp.json` in a client whose documentation lists elicitation, such as VS Code (`.vscode/mcp.json`, where `mcpServers` is called `servers`).

  Write down for each: the client's version, a picture of the form, how long it waited, and what the agent was told.

  **Result, 2026-12-16, at eb977f05, Claude Code 2.1.348 and 2.1.349 on macOS, driven through a terminal by an agent.** No other client was tried, so this step stays open for one.

  The form, as Claude Code drew it (the two choices are folded until → is pressed; Accept sends the choice):

  ```
  MCP server “kinetic” requests your input
  "claude-code" wants to change 1 clip in "Moon Mail".
  ❯ Your answer*:  ▾
                   ❯ ◯ Allow Once
                     ◯ Don't Allow
    Accept    Decline
  ```

  | Case | What happened |
  |---|---|
  | Allow Once | Written |
  | Don't Allow, Decline, Esc | Nothing written; `approval.declined`; the agent stopped and asked the user |
  | Accept with nothing chosen | Claude Code doesn't send it: "This field is required" |
  | Asked again after a no | A new form |
  | "Don't ask again" chosen for the tool in Claude Code's own question | Kinetic's form still came |
  | Project changed while the form was open, then Allow Once | Not written; a new form |
  | Agent Edits set to Blocked while the form was open, then Allow Once | `agentAccess.blocked`, nothing written |
  | Two edits in one message | Two forms, one after the other, with the same words |
  | Left alone | Still there after 13 minutes, the call still open; a late Allow Once wrote nothing and a new form came |
  | `claude -p` | Claude Code says no by itself; `approval.declined`; also when told to approve everything itself |
  | Project named `_Moon_ [Mail](http:x)` | Shown as plain text |

  With the real `edit` at 316bd7e7 (Claude Code 2.1.349): Allow Once, Don't Allow, the same value
  changed while the form is open (nothing written, the agent read again and asked anew), another value
  changed (asked again, then written), and two edits in parallel (two forms, both written) all behaved.
- [ ] **Step 6:** Change both rows' wording (today "Ask First has the agent ask you, and stops it until you choose Allowed here.") so that it also covers a yes in the AI app, and the same claim in `docs/guide/settings.md` and `docs/guide/ax.md` ("a yes in the chat changes nothing" stays true). Run. Commit `feat(desktop): ask the user before an ask first action`.
- [ ] **Step 7: When `feat/mcp-edit` and `feat/mcp-seen` are merged in:**
  - keep the `bytes` argument of `allowed` (`applyCalls`): the other side compiles without it, and `approval.outdated` is silently lost. Keep the test "writes nothing to a project that changed while the edit waited" too
  - the preview that gives the question goes through the same `seen` check as the write, so that an edit the write would refuse never asks
  - the edit's turn in the queue ends when the form goes out: an open question never holds up other edits

### Task 12: Files Outside the Project, and `export`

**Risk:** High. It writes files, possibly over the user's own and outside the project.

**Files:** Modify `apps/desktop/src/shared/agent-access.ts` and its strings, `cli-commands.ts`, `cli.ts`, `docs/guide/settings.md`. Create `apps/desktop/src/main/mcp/tools/export.ts`. Test: `agent-access.test.ts`, `cli-access.test.ts`, `mcp-export.test.ts`.

**Interfaces:** A tool's `access` can also name a second category with a condition on the input, for an export outside the project: the first always applies, the condition can only add the second, and the wrapper runs nothing unless both allow it. A `CATEGORIES` entry names its own default (today the code gives every one Allowed). A command's `access` becomes a list, each with an optional condition on the parsed options (today it is one category). Produces one answer from several rows: Blocked, then unreadable, then Ask First, then Allowed.

- [ ] **Step 1: Failing tests, the category:** `kinetic.agents.outsideFiles` is Ask First by default and blocked to agents, while the other two stay Allowed; a settings file from before it existed reads as Ask First, and after a repair it must be chosen again; with two rows the strictest answer wins, in either order; a command that declares two rows can't skip one; a path outside by `..` or by link needs it; `kinetic export --as` needs it too, and an export without `--as` doesn't; one form covers both rows.
- [ ] **Step 2: Failing tests, the target:** a name that doesn't end in `.mp4` is refused with a valid one; **a video the project uses is refused even with `overwrite`**, also by another spelling or a link; another existing file is refused without `overwrite`, and with it too unless this server made it and nobody changed it since, with a free name suggested; after a restart its earlier videos are refused; cancelling or closing the input leaves no partial file; a clip that fails to draw is reported with the finished file.
- [ ] **Step 3:** Implement over `exportMp4`. **From the review of Task 6:** the `.mp4` and used-file checks belong in the exporting power (`powers.ts`), not in the tool: `out_file: "project.json"` was overwritten. There too: on Windows refuse `name:stream`, device names (NUL, COM1) and a name that ends in a dot or a space; a missing export folder is a refusal, not `tool.failed`. Choosing Blocked while a video renders still leaves the finished video: ask again before the final rename, and leave no file on a no, with a failing test first. **From the review of Task 11:** the question says "will be replaced" when the file is there; a file that appears at that place after the question is not replaced on that yes; `project.json` is never a target. **Step 4:** Run. Commit the category and the tool apart: `feat(desktop): let the user decide about files outside the project`, `feat(desktop): let agents export through mcp`.

### Task 13: `list_settings` and `set_setting`

**Risk:** High. It lets a write through a gate that refuses it today, once, on an Allow Once from the AI app.

**Files:** Modify `apps/desktop/src/main/agent-settings.ts`, `cli-settings.ts` (prints the old value), `docs/guide/settings.md`. Create `apps/desktop/src/main/mcp/tools/settings.ts`. Test: `agent-settings.test.ts`, `mcp-settings.test.ts`.

**Interfaces:** Consumes `Approval` (Task 11) and the record of what was seen (Task 9). `setSetting` and `resetSetting` also take `approval?`, `request?` and what `applyCalls` needs to check for unseen changes, and return `before: { value, stored }`. A new `checkSetting` says, without writing, whether the change would be refused, needs a yes, or may go ahead.

- [ ] **Step 1: Failing tests, one approval:**
  - **from the review of Task 6:** `agent-settings.ts` calls `applyCalls` with neither `allowed` nor a signal, so a project setting would miss the second check under the write lock: `setSetting` takes both and passes them on, and a row changed to Blocked while the write waits writes nothing
  - with an approval, a setting whose level is `ask` is written once, and the same approval used again is refused
  - one approval covers both a setting's own `ask` level and Agent Edits at Ask First; one for another setting or value covers neither
  - Blocked and unreadable refuse even with an approval, also when the row changed while the form was open
  - **the command line can't pass one:** `kinetic settings` has no option for it, and a check fails when a file outside `main/mcp/` makes or passes an `Approval`
  - a bad value, an unknown setting and a busy file are refused without asking; without an approval the answers of `kinetic settings` are as before
- [ ] **Step 2: Failing tests, the old value:** a set and a reset return the value they replaced; with another process writing just before, it is that process's value, read under the write lock; with nothing stored it is the default, marked as not stored.
- [ ] **Step 3: Failing tests, project settings,** with a test setting, as no real one is kept in project.json yet: the write joins its request's entry in History; one that would replace a change the agent hasn't seen is refused and says to call `find`; without a `read_id` it is refused; a user setting needs neither id.
- [ ] **Step 4: Failing tests, the tools:** a blocked setting is listed by name and level with no value, and reading it alone is refused; every `kinetic.agents` setting is refused; `query` matches id and name; the pages together give every setting once; the default list stays in budget with 200 settings; values and refusal codes match `kinetic settings`, and the fixes are the server's.
- [ ] **Step 5:** Implement. **From Task 11:** `Approval.use(exact)` is true once, for the call it came with and the `exact` that was asked about, so `setSetting` asks it right before it writes and keeps the answer for its repeats under the lock. `runTool` holds it and gives it to nobody yet: hand it on only for `set_setting`, and give that tool a way to put its question. The query and the pages belong to the tool; the rest to `agent-settings.ts`. The wrapper doesn't ask the gate for `set_setting`.
- [ ] **Step 6:** Run the full check. Commit the functions and the tools apart: `feat(desktop): let one approval write one setting`, `feat(desktop): give agents the settings tools`.

## Step 5: Seeing

### Task 14: Move the safe-zone core (#88)

**Risk:** Low. A move with no change in behaviour, held by its existing tests.

**Files:** Move the pure parts of `apps/desktop/src/shared/safe-zones/` to `packages/project/src/safe-zones/`, with their tests.

- [x] **Step 1:** Move it. The user's own sets stay in desktop. **Step 2:** Run the moved tests and `npm run arch`. Commit `refactor(project): move the safe-zone core`.

### Task 15: T2, then `look`

**Risk:** Medium. A wrong frame or label misleads every visual decision, but nothing is written.

**Files:** Create `apps/desktop/src/main/frame-strip.ts`, `apps/desktop/src/main/mcp/tools/look.ts`. Modify the CLI for `kinetic contact-sheet`. Test: `frame-strip.test.ts`, `mcp-look.test.ts`, one golden strip.

- [ ] **Step 1: Run T2 first:** three picture sizes and two layouts, with and without structured data, in Claude Code and one other client. Record it in the spec; it fixes the output. If it costs money, ask the owner first.
- [ ] **Step 2: Failing tests:** each cell matches `kinetic render-frame`; the frames named are the frames drawn; `at: "changes"` gives the frame before, at and after a cut; a failed render gives an error and no picture; a throwing clip is named even when one frame fails; a clip outside the safe zone is a note, never a problem; `kinetic contact-sheet` gives the same picture.
- [ ] **Step 3:** Implement over one kept `RenderHost`, and test that it recovers after a component hangs.
- [ ] **Step 4:** Run the full check. Commit `feat(desktop): let agents see frames`.

## Step 6: Measuring and shipping

### Task 16: Run the evals, and guard 7

**Risk:** Medium. It spends money, and a wrong score would steer later design.

**Files:** Create the runner and scorer in `evals/mcp/`, and an `eval:mcp` script in `package.json`. Test: a unit test for the scorer, with no model.

- [x] **Step 1:** Add the planted-fault task with its control, and those in the spec, section 12, that no tool's task covers. Hold out a fifth.
- [x] **Step 2: Failing scorer tests:** a known good and a known bad transcript get the right scores, false alarms and changed control frames included.
- [x] **Step 3:** The runner prints the expected cost and stops at a limit. **Measure the cost first:** one small run of a few tasks, then report the cost per task and for a whole baseline to the owner. No recurring budget or threshold before that.
- [x] **Step 4:** With the owner's yes to that cost, run the baseline three times. Report the cost and how much the scores vary, and propose guard 7's threshold from that. The owner sets the limit and the threshold (D10).
- [x] **Step 5:** Run T1 and T5. T5 also measures tokens for Arabic, Chinese and emoji: the budgets count characters, and "four to a token" probably fails there, so an AI app could cut a page that Kinetic counts as shown. Change the tools only where the numbers say so, and record both in the spec. Commit `test: add the mcp evals`.

  **Done without the trials** (owner, 2026-12-17): T1 and T5 were not run, no need shown; [why, and what would change that](../specs/2026-12-15-mcp-server-design.md#t1-and-t5-not-run-no-need-shown). The baseline, the limit and the rule for a regression are in [Measured](../../guide/ax.md#measured).

### Task 17: Packaged builds and the guide

**Risk:** High. It is the only proof that a person who installs Kinetic can use any of this.

**Files:** Modify `scripts/package/`, `.github/workflows/release.yml`. Create `docs/guide/mcp.md`, linked in `docs/README.md` and `docs/doc-map.json`. Modify `docs/guide/ax.md`, `CLAUDE.md` (the registry's row in Extension points), `ROADMAP.md`.

- [ ] **Step 1:** On the packaged Windows app, the AppImage and the `.deb`, start the server as a client would, with exactly what `--config` prints and no other variables, list the tools, make one edit and close the input. On Windows also from a folder with spaces and non-ASCII letters. It fails if the RunAsNode fuse is off or the go-between has moved. Make that part of the release smoke test. On Linux also start it after a new login from a setup block made before it: DISPLAY and XAUTHORITY are written into the block and go stale. Make that work, or have the server say what is wrong, and say it in the guide.

  **Done:** `scripts/package/smoke-mcp.mjs`, run by `smoke.sh` and `smoke-windows.ps1`. After a new login the server says what is wrong (`apps/desktop/src/main/gone-screen.ts`); finding the new screen by itself was left out, as it can't be tried on a runner.
- [ ] **Step 2:** Write the guide: set up a client, what each level does, what the confirm list in the spec says about reading, automatic answers and guiding agents, and that the technique format can change. On Windows there is no `kinetic` command, so it gives the full one: `& "$env:LOCALAPPDATA\Programs\Kinetic\Kinetic.exe" mcp "C:\my project" --config | Set-Clipboard`. In PowerShell `$x = …` and `> file` give nothing, probably because it doesn't wait for a windowed program unless its output goes into a pipe. The block does print in a Windows console, after the prompt has come back. Decide here whether to ship a three-line `kinetic.cmd` beside Kinetic.exe: it worked when tried by hand. **Decided: not shipped.** Its folder isn't on PATH, so it would be typed in full just the same, and the pipe already works.
- [ ] **Step 3:** Follow the guide from scratch on Windows and on Linux. Run the full check. Commit `docs: add the mcp guide`.

## The release after

### Task 18: `look`: before and after, following, isolation

**Risk:** Medium. A comparison that isn't like for like would look like proof.

**Files:** Modify `frame-strip.ts`, `tools/look.ts`. Test: `frame-strip.test.ts`, `mcp-look.test.ts`.

- [ ] **Step 1: Failing tests:** `before` draws the project as that `read_id` saw it and says that component code and assets are today's; a following crop keeps the clip in frame, with the full frame inset; showing or hiding clips leaves project.json byte for byte; an id whose project is no longer kept is refused, never drawn from something else.
- [ ] **Step 2:** Implement. **Step 3:** Run. Commit `feat(desktop): let agents compare frames`.

### Task 19: Friction capture (#74)

**Risk:** Medium. It records how people's agents work, so what it must not record matters more than what it does.

**Files:** Create `apps/desktop/src/main/mcp/friction.ts`. Modify the server (`--dev`) and the CLI (`kinetic friction`). Test: `mcp-friction.test.ts`.

- [ ] **Step 1: Failing tests:** without `--dev` no file is written and `report_friction` isn't listed; a project whose names, text and paths are marker words leaves none of them in the log; a retry after a refusal is counted; the log has a size limit.
- [ ] **Step 2:** Implement. **Step 3:** Run. Commit `feat(desktop): record agent friction in development mode`.

### Task 20: The technique folder trial (T3)

**Risk:** Medium. Its result fixes a format that others will write to.

**Files:** One example folder under `examples/`, the trial's record beside the evals. The format decision goes in its own ADR.

- [ ] **Step 1:** Write one technique as a `SKILL.md` folder and as a plain index with files.
- [ ] **Step 2:** Run the same brief without a folder and with each, then one human revision and one agent revision after it (#351). Ask the owner before paid runs.
- [ ] **Step 3:** Report with the rendered results side by side. The owner chooses the format. If it isn't `SKILL.md`, change `techniques.ts` and the guide. If no folder helped, say so and propose removing the folder reading; nothing more is built on it.
