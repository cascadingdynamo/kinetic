# 0018: A settings section can offer commands

Status: accepted (owner, 2026-12-17). Issue: [#429](https://github.com/cascadingdynamo/kinetic/issues/429).

## Context
The Settings window is built from the settings registry. It had no place for something a person does rather than chooses. Connecting an AI app needs one: a button in Settings > Agents that copies the setup `kinetic mcp --config` prints.

## Decision
- A section (`SectionDef`) may list `actions`: ids of registered commands. The window shows a button for each, under the section's settings and set apart from them by space alone.
- The command owns everything else: its name, whether it can run and why not, and what it does. The section holds no words and no code. What the command says lands in the window's footer, as any action run there.
- Search finds an action by its name, in the current language and in English. Filters such as `@changed` never do.
- Only Kinetic's own sections have it. The extension API doesn't pass it on.

**Copy AI App Setup is a stopgap.** Once AI apps connect from inside Kinetic (M7), it is expected to go: the command, its call in main and its id in the list. `actions` stays as the way a section offers a command. So the button has no options and no states of its own.

## Consequences
- The setup block has one source, `ownSetupBlock` (`apps/desktop/src/main/mcp/projects.ts`), for the button and the command line.
- Main writes the block to the clipboard itself. The page never gets it, because it holds paths of the computer.

## Alternatives
- **An item in the window's ⋯ menu.** Those act on settings as a whole, and nobody would look there to connect an app.
- **A row drawn by hand in Agents.** The next action would need another one.
- **A setting kind "action".** A setting has a value, a default, a reset and an export; an action has none.
