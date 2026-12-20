# Perspective Reviews

Ordinary reviews check one change against its plan, its risk tier and the architecture. A Perspective Review asks whether those individually correct pieces add up to a good application, seen from one user, workflow or product question. It is discovery, not an implementation assignment. Read this page when a checkpoint below is due; nobody needs it otherwise.

## What a review looks for

Missing connections between existing capabilities, workflows that are hard or impossible, differences between what a person and an agent can do, architecture that causes practical friction, and chances to improve the creative experience without new features: what implementation reviews rarely surface.

**Pick one perspective and rotate.** Examples, not a required rotation: a newcomer finding their way; an experienced editor's speed; direct manipulation and consistency; a person and an agent working together; an agent authoring and revising; creative range and artistic direction; reusing a project for the next episode; returning to an old or unfamiliar project; failure and recovery; accessibility and other input methods; responsiveness under real workloads; architectural coherence; working with outside creative tools. A reviewer may report a problem outside the perspective when it materially affects the workflow examined.

**Prefer a concrete scenario** to a broad audit, traced through the app as it exists today. For example: a beginner revises the text and pacing of an agent-made video; an editor shortens a production without breaking its timing; a person keeps editing while an agent works on another scene; an unfamiliar agent inherits a complex production; a creator makes another episode from existing artwork; a user recovers from a failed component build; a creator changes the artistic direction but keeps the animation. Separate demonstrated problems from hypothetical ones and from missing features the [roadmap](../../ROADMAP.md) already plans.

## Three kinds, chosen for the question

- **Read-only review:** source, docs and supported workflows. Cheap, and the most frequent.
- **Hands-on review:** the real app with representative projects: interactions, discoverability, visual communication, responsiveness, whether a workflow can be finished.
- **Creative production experiment:** make or revise a realistic production to expose limits in creative capability, agent judgement and authoring.

Not all three at every checkpoint. Use a fresh, independent reviewer where practical. Every review keeps the existing permissions: read-only stays read-only, and app use or paid model runs need an environment and approval that allow them.

## Two checkpoints

- **Periodic:** after about 20 substantive merged PRs since the last review, consider another. Docs-only, release housekeeping and routine dependency updates count for less; it is a reminder, not a quota. `npm run docs:size` (also in each PR's release preview comment) prints the count of merges since the commit in [Status](#status).
- **Milestone:** when a product milestone nears completion, consider a broader experience review of what it was meant to enable, with the real app where practical. M4: can a person complete a production from creation to export? Agents, round 2: can agents create, inspect and revise sophisticated productions? M5: can users discover, install, configure and reuse creative capabilities? M6: does Kinetic stay responsive in demanding real work? M7: does native human-agent collaboration feel like one experience?

At a checkpoint, either run a review that fits, or record a deferral below with the reason and when to reconsider. A deferral doesn't reset the count; only a completed review moves the commit. Findings never block a milestone by themselves.

## Findings

Short and actionable. For each material finding: the problem; who or which workflow it affects; whether it was confirmed by code, by hands-on use or is inferred; its practical consequence; the existing issue that covers it, if any; and where it belongs on the roadmap, if anywhere. Mark each as a blocker, meaningful friction or a minor imperfection. Comment on an existing issue rather than open a duplicate. Concluding that existing or planned work is enough is a valid result; don't manufacture findings. No finding authorizes implementation, changes a milestone or becomes a release requirement by itself; the owner decides.

Not part of this practice: a milestone of its own, a review on every PR or release, CI gates, automatically launched audits or paid evaluations, a tracking tool, or a minimum number of findings. If checkpoints are repeatedly missed anyway, a light automated reminder can be proposed then.

## Status

The record a fresh session reads. After a review, replace the last-review lines (keep the commit line's form: `docs:size` reads it) and move the old entry to History in one line.

- **Last review:** 2026-12-20. Perspective: human experience compared with agent experience; direct manipulation; feedback. Method: read-only code review by a fresh agent.
- Last review commit: `b27279dba31ab2e9b6022148ede7ab242c44fcf4`
- **Findings:** new issues #663 (a typed Inspector value silently replaces a change made while typing; Pre-M4), #664 (a drag that another change ends says so; Polish, first), #665 (click a shape in the Preview to select its clip), #666 (tell a person about drawing errors outside the current frame; an investigation), #667 (Undo and Redo name and show what they take back), #668 (show that a project is opening and that component code is rebuilding; related to #514), #669 (find a clip by name), #670 (Ctrl+S / Cmd+S does nothing). Comments on #323, #438, #484, #577 and #578. Also referenced: #440 and the earlier right-click research, #576 to #583.
- **Relevant changes since:** none yet.
- **Next checkpoint:** about 20 substantive merged PRs after that commit; and the milestone checkpoints at the end of Pre-M4 and of M4 (M4's question: can a person complete a production from creation to export?).
- **Deferrals:** none.

### History

- 2026-12-20: the first review, above.
