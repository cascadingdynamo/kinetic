# Reviewing an agent’s draft ([#401](https://github.com/cascadingdynamo/kinetic/issues/401))

**Decided.** The creator chooses per request whether the same agent edits directly or prepares a draft. Kinetic remembers a user-configurable default. Accepting a draft makes one undoable History entry for the request.

**Built in v0.57.0.** The default in Settings > Agents, an agent's own choice of a draft, staging and replay, the review with one History entry, and since then a count of waiting drafts in the status bar. New installations start with Edit Directly. A project keeps up to 8 drafts of at most 8 MiB each. **Not built yet:** the creator's choice for a single request, and drafts that isolate component code. The [user guide](../../guide/mcp.md) describes what works today.

**Held back after a trim, for now** (owner, 2026-12-21). A draft's change to a clip is held back once that clip was trimmed or split, or when its trim or split is left out. The review must say clearly why, and unrelated changes of the draft can still be accepted. This is a conservative limit of the implementation, not the desired permanent behavior: ideally, independent timing and property changes coexist. Telling a trim from a split is a later refinement, if real use shows needless refusals. No architecture is added for it now.

**Proposal.** Everything below is the design from before the build, so it also describes the parts that are missing. It builds on [overlapping edits](2026-12-15-overlapping-edits-design.md). In all three [baseline rounds](../../../evals/mcp/baseline.json), `keep-the-users-change` passed with one refusal each. That tests a concurrent edit during direct work. It leaves open what happens when the creator edits again during review.

Suppose a draft changes the title and its size. You rewrite the title while the agent works. Review starts with your words and the proposed size. Preview shows that combination. Accepting it and then choosing Undo Agent Change leaves your words intact both times.

## Choosing how a request runs

- Register the default under Settings > Agents at user scope. Agents cannot change it. Offer **Edit directly** and **Prepare draft** for a request. Use the creator’s explicit choice first, then their saved default. Changing the default affects future requests only.
- An external client can request a draft or defer the choice to the creator in Kinetic. Switching from a draft default to direct editing also needs the creator’s selection there. Return a refusal with the next step while the choice is pending. A tool argument or project file cannot grant permission.
- Once work begins, bind the mode to the project and scoped request identity, including the MCP server’s distinction between identical request IDs. Refuse a switch mid-request. A missing or unreadable binding on a draft continuation must never lead to a direct edit.
- Keep [Agent Edits](../../guide/mcp.md) independent. Blocked or unreadable access stops work. Ask First still covers one specific action, with the question naming its destination. A draft approval never approves a live write. Only the creator can accept in the open editor.
- Use one decision in desktop main for MCP `edit` and CLI `apply`. Require a request ID for drafts. Refuse a project setting write that cannot join the draft. A draft contains public project operations only. File edits, exports and app settings stay outside it.

## Staging and replay

Keep the existing edit queue, operation validation and read checks. A draft has its own view. Scope MCP `find`, `read_id`, `look` and `check` to that view when requested. Only `find` adds reads to the chain. CLI `inspect` and `apply` share the draft view but keep their own bases. Refuse a stale or mismatched read with a way to refresh the right view. A staged answer reports `saved: false`, identifies the draft version and tells the agent how to verify it. A dry run stages nothing.

Persist a bounded, versioned record locally for the project and request. Keep the base document, ordered calls, generated IDs and observed intervening changes. Validate on load and replace atomically under the project write lock. Refuse an oversized or unreadable record without overwriting it. Keep pending drafts across restarts, independent of revision pruning. Staging leaves project.json, snapshots and History alone.

Use one pure replay in `packages/project` for the draft view, review and acceptance. On each project change or selection change, replay from the latest project in order. Compare each call’s original inputs and touched fields with that point in the replay. Reuse `touchedValues`, `clashOf` and `followMoves`. A compatible key follows a whole-clip move. A stale trim, changed frame rate affecting timing or replaced component needs review. If the original target or meaning is uncertain, block that change.

## Reviewing and accepting

- A registered command opens review. List clean changes selected. For conflicts, show current and proposed values per field with the current value selected. Allow all, a subset or none. Keep inseparable calls together. Skipping an added clip disables dependent edits. Never unlock a track to make a selection valid.
- (Built inside the review dialog, as the dialog covers the Preview: a Current and Draft switch with Play and a ruler of its own.) Switch Preview between the current project and the selected result at the same integer frame. Reuse the snapshot preview worker pattern. Keep the candidate read-only, cancel obsolete renders and mark unavailable frames. Keep focus on the same change as results arrive. Use kit controls with accessible names, keyboard selection and a conflict count badge. Escape closes review and retains the draft.
- Wait for pending edits and saves. Pass the reviewed draft version, project revision and selection through History’s queue. In `applyProjectBatch` recheck permissions, replay and validate under the write lock on every attempt. If either view or the result changed, refresh review and reset affected choices. Never apply an unseen version.
- Write the selected calls as one batch with its inverse and `agent:<name>` attribution. Record it once on History’s others track. Accepting a subset ends the request and drops the remaining changes. Show what will be dropped before accepting. An empty result or explicit discard makes no entry.
- Record acceptance in progress before replacing the file. A confirmed failure keeps the draft retryable. After a crash with an uncertain outcome, show the difference against disk and require fresh review. Never retry automatically or claim that session History survived.

## Tests and open choices

Exercise both modes with one agent, a changed default, denied access, a partial read and a dry run. Extend the concurrent-title case through Preview, partial acceptance, Undo and Redo. Test a second edit during acceptance, two reviewers, a failed save and an interrupted acceptance. Verify keyboard focus and that only the reviewed selection reaches disk.

Still open is how a pending request appears when the editor is closed. The initial default and the limits on draft count and size are settled (see the top).
