# 0017: One registry for agent tools, with its guards

Status: **Accepted** (2026-12-16) with the MCP design, `docs/superpowers/specs/2026-12-15-mcp-server-design.md` (#400).

## Context
The MCP server gives agents a small set of tools. Later ones will come from new features and from extensions. The owner asked on #210 that the checklist for a good agent tool be enforced rather than remembered, and that extensions reach agents through one door.

Kinetic already works this way elsewhere: operations, settings and commands each have one registry that refuses an incomplete entry.

## Decision
- **One tool registry** in the desktop main process. The MCP server lists only what is in it. Nothing else registers a tool with the MCP library.
- **An entry holds** its name, owner, purpose, the resource it works on, access category (or that it only reads), description, strict input and output schemas, read-only and destructive hints, its eval tasks, and its handler.
- **Names:** Kinetic's own tools have bare names (`find`). An extension's are `<owner>.<name>`. Two names that differ only in characters a client may replace (`.` and `_`) are refused.
- **The access category comes from Kinetic's fixed list.** A tool can't define one. The gate (`agentAccess`) runs before the handler, so a handler never checks access itself. Settings are the one exception, so only `set_setting` may work its category out from its input: the setting decides whether the project changes, so the shared settings functions ask the same gate. The list starts with editing and exporting, and grows with the first action that needs a new one.
- **What an extension offers agents is manifest data or headless code,** and behaves the same with the app open or closed. Its page code only shows and starts things. Its edits are ordinary operations, named `extension:<owner>` or `agent:<name>`.
- **One wrapper runs every tool:** it checks the input, asks the gate, runs the handler and writes the refusal. The MCP library publishes the strict schema but doesn't judge the input, because its own error has no code, fix or example.
- **Handlers add no rules of their own.** They call the code the app and the `kinetic` commands use, and answer with the shared `Refusal` and `ChangeResult`.

The guards. The first six run in `npm run check:fast`:

| Guard | Where it runs |
|---|---|
| 1. Coverage: purpose, category and an eval task for every tool, written with the tool; no two with the same purpose and resource | Registration, and a unit test over the registry |
| 2. Schema lint: every input parameter described and typed; frames in the name, any other unit in the name or the description; no bare `id`, `user` or `from`; strict schemas | Registration |
| 3. Response budget: each default call on a 500-clip project | Contract test |
| 4. A name beside every id in an output | Registration |
| 5. Every refusal, bad input included, has a code, cause and fix or example, and fits the text limit | Contract test, using the existing `refusalLint` |
| 6. Hints agree with the category | Registration |
| 7. Evals don't get worse | On demand, and before a release that changes a tool. The owner sets the spending limit and the threshold; both are open until a baseline is measured |

## Consequences
- A new tool that skips a rule fails when it is registered, not in review.
- Guard 1 can only compare what an entry declares. Whether two tools really overlap is still a reviewer's question.
- The payload of an `edit` call is exempt from guard 2: operations have their own check. So are the type and unit of `set_setting`'s `value`: the setting decides them.
- Descriptions and units are checked on inputs only. Outputs should name frames too, which review checks: `ChangeResult`'s `ranges: { from, to }` and the seconds that `find`, `look` and `export` show are the exceptions.
- There is no door for outside tools until the plugin format exists (ADR 0007). Entries carry an owner now so that door needs no redesign.

## Alternatives
- **Register tools straight with the MCP library.** Less code, but nothing would hold the checklist, and the in-app agent would need a second list.
- **Generate one tool per operation.** No upkeep, but 27 tools and growing, each carried in every conversation.
