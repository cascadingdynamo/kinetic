# 0005: Commands are an extension point

Status: accepted (2026-12-01).

## Context
Menus, shortcuts, the palette, drag alternatives and later the AI all need to trigger the same actions. Duplicated handlers drift apart.

## Decision
- Every action is a named command in the **command registry**: `{ id, title, category, shortcut?, when?, repeat?, run }`.
- Shortcuts are written only in command definitions. Binding the same key twice throws.
- Reserved for milestone 3 editing, unbindable now: Ctrl+Z, Ctrl+Shift+Z, S, Delete.
- Every drag-only result has a non-drag twin command (tab menu, "Move panel...", Ctrl+K), so layout is reachable by keyboard and by an agent.

## Consequences
- A new feature adds a command and shows up in the palette, menus and shortcut list automatically.
- Later AI tools can call commands by id.
- Components must not listen for keys themselves.
