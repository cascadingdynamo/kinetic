# Test the next change

Ask what a maintainer would edit if the owner reversed one decision tomorrow. Trace a real example before proposing a shared abstraction.

- **One decision, multiple consumers.** Change a test input at the owner. Check a second path. A smaller [recent-project list](../shared-rules/README.md) should agree on disk and in commands.
- **One interaction, several entry points.** Compare keyboard, pointer and automation on the same [project edit](../project-edits/README.md). Inspect the refusal and the result after Undo and reopen.
- **Two representations.** Check what the user can interact with. If a row grows, click just inside its new edge. If a limit changes, compare the explanation with the actual boundary.
- **Independent decisions.** Ask whether either could change without the other. Two equal numbers or two similar-looking controls can serve different purposes.

## Hand off one task

Give an implementer the intended outcome, the branch and owned files, the relevant example and the check that would demonstrate success. Leave the next task to a fresh context. For independent review, give the reviewer the requirement and diff and ask for a reproducible failure or a clean assessment. Follow the risk tier in the [shared rules](../../../CLAUDE.md).

A useful handoff says what changed, which source owns it, what failed before the fix, what passed afterward and which checks remain. A reviewer should be able to repeat it without chat history. Coordinate resource-intensive checks through the [shared test queue](../../guide/parallel-work.md).
