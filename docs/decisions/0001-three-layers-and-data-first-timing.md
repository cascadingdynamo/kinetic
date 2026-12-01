# 0001: Three layers, and data-first timing

Status: accepted (2026-11-30). Use this file as the template for later decisions.

## Context
The app must stay changeable as requirements shift, and AI agents will write much of the code. Agents (and people) forget unwritten rules. We considered a single app package, and a layered split with the engine and project format built before any UI (approach B).

## Decision
- Three layers: `packages/engine` (pure rendering and timing), `packages/project` (project files, schema, edit operations), `apps/desktop` (Electron UI). Dependencies point down only.
- Build data first: engine and project format with a CLI come before the UI, so an agent can make a real MP4 from a project folder before any window exists.
- Time is integer frames.
- The rules are enforced by tools (dependency-cruiser, package `exports`, a pre-commit hook), not by memory.

## Consequences
- Engine and project run in Node, a browser or a worker; they cannot use Node or Electron APIs.
- Adding a feature means finding its extension point (see CLAUDE.md); if there is none, we decide first and record it here.
- A little more setup up front, in exchange for a UI that can change without touching the engine.
