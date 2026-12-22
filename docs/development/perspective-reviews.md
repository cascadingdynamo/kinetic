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

The owner can also schedule a dedicated review on one question; it is listed in Status and doesn't replace a checkpoint.

At a checkpoint, either run a review that fits, or record a deferral below with the reason and when to reconsider. A deferral doesn't reset the count; only a completed review moves the commit. Findings never block a milestone by themselves.

## Findings

Short and actionable. For each material finding: the problem; who or which workflow it affects; whether it was confirmed by code, by hands-on use or is inferred; its practical consequence; the existing issue that covers it, if any; and where it belongs on the roadmap, if anywhere. Mark each as a blocker, meaningful friction or a minor imperfection. Comment on an existing issue rather than open a duplicate. Concluding that existing or planned work is enough is a valid result; don't manufacture findings. No finding authorizes implementation, changes a milestone or becomes a release requirement by itself; the owner decides.

Not part of this practice: a milestone of its own, a review on every PR or release, CI gates, automatically launched audits or paid evaluations, a tracking tool, or a minimum number of findings. If checkpoints are repeatedly missed anyway, a light automated reminder can be proposed then.

## Status

The record a fresh session reads. After a review, replace the last-review lines (keep the commit line's form: `docs:size` reads it) and move the old entry to History in one line.

- **Last review:** 2026-12-21, the closing review of Pre-M4, on v0.61.0. Four perspectives, one pass each, all by AI: a first-time user (two sessions controlling the installed app on a Mac), a returning user last seen at v0.56.0 (hands-on in the test harness on a Mac), an unfamiliar agent (the real tools in unit tests, with drawing stubbed), and a new contributor on a Mac (docs, the fast check, two recipes tried).
- Last review commit: `7becd0b2145049a26b9623bd0142e33f47c57bbf`
- **Conclusion:** one finding was taken up before M4, the typed text; its fix is in [PR 721](https://github.com/cascadingdynamo/kinetic/pull/721), open when this was written. No other finding held M4 up, and I started it on 2026-12-21.
- **Findings.** "Observed" was seen in use; "read" was only found in code or docs.
  - **First-time user:**
    - Blocker for the task: no way to export a video in the app (observed; #440), and none to add a first element to a Blank project (observed; #438). Both are M4's own work.
    - Meaningful friction: text typed in the Inspector stayed uncommitted when the Timeline ruler was pressed. Following it up confirmed that pressing another clip wrote the text to that clip (observed; PR 721).
    - Minor: a longer title ran off the Example template at 100% scale (observed; #146). Some hover states and tooltips felt subdued (preference).
  - **Drafts (#401),** from the agent and the returning user:
    - Meaningful friction: a draft accepts an edit that a direct edit refuses, such as a new track whose clip has no id. The agent isn't told, and can't read the draft afterwards. Accept refuses it, Discard works, and the project is never damaged (observed).
    - Meaningful friction: leaving out one change, or making one edit of your own while a draft waits, blocks most of its other changes, with a reason that is wrong or unclear (observed).
    - Meaningful friction: the answer to a draft edit leaves out what a direct one gives: new track ids, warnings, which call was wrong, frames to check, the size limit (observed; the command line only read).
    - Meaningful friction: nothing tells an agent that component code isn't part of a draft and is live at once (the missing words observed, the consequence inferred).
    - Meaningful friction: the review's rows don't name the clip or the value, and nothing in the window says a draft is waiting (observed; near #484).
    - Minor: comparing a draft with `look` gives misleading advice, and reads of a draft don't say that the code or the project moved on (observed). No eval task uses a draft or `look` at "motion" (read).
  - **Returning user, all minor:** after a trim, Next Keyframe goes to keys the Timeline no longer shows; one value has different names in the Inspector and in History; History cuts long names mid-letter; the safe zone editor's question on Escape doesn't match its button (observed).
  - **Agent, outside drafts, minor:** an import alias from a settings file outside the project gets the advice to install a package that doesn't exist (observed).
  - **New contributor:**
    - Meaningful friction: the README calls the app not yet usable, and the handoff to read first is about 30 releases old and wrong about the Mac (read).
    - Meaningful friction: no path from a fork to a merged PR, and the Node version isn't in the README or guides (read). The release preview check probably fails on every PR from a fork (inferred from the workflow).
    - Meaningful friction: the setting recipe leaves out edits that four unit tests demand (observed).
    - Meaningful friction: the golden-frame step can't be done as written on a Mac, and neither a Mac nor CI has reference pictures to compare with, so a green run doesn't show that a new picture is right (read).
    - Meaningful friction, partly a preference: the app shell guide is too dense to find things in.
    - Minor: two extension points, `AgentBackend` and an encoder registry, are listed as if they exist, and the hubs and the roadmap have small mismatches (read). Lint on a clean checkout prints 66 warnings (observed).
  - **From follow-up work,** the first two by the independent reviewer of PR 721, in hidden test windows with throwaway projects:
    - Split while still typing puts the text only in the left half (observed by running the command; reaching it from the Mac menu while typing is inferred).
    - The first Preview handle drag after typing Opacity saves the value but moves nothing (observed on the fix's branch, and the same on main).
    - Agents can't see which Kinetic version they are connected to; the server tells only the AI app (read).
- **Suggested homes, not commitments:** the draft findings with #401 in M4; reference pictures in CI early in M4; the agent version with the draft work; the contributor docs as a small docs change; the rest in Polish.
- **Worked well, keep:** splitting, dragging, trimming, selection, keyframe rows, palette search, Undo and Redo. An old project opened, was edited, undone and reopened without loss. An export matched the Preview at the frame compared. Direct refusals lead an agent to the right next step. Setup and the fast check passed the first time.
- **Limitations:** one pass per perspective, on Macs only. The first-time user didn't test reopening saved safe zones or playing an exported file. No model was run for the agent part, so what an agent would do is inferred. The contributor's machine already had Node and a warm npm cache. Not covered: sound, screen readers, smoothness of playback, Windows and Linux.
- **Next checkpoint:** about 20 substantive merged PRs after that commit; and the milestone checkpoint at the end of M4 (its question: can a person complete a production from creation to export?).
- **Scheduled review, in addition to M4's milestone checkpoint:** Settings and User Preferences ([#710](https://github.com/cascadingdynamo/kinetic/issues/710)), toward the end of M4, once its major media, audio and export workflows are in place. Not during Pre-M4. I committed to the review, not to building what it finds; the findings come to me before substantial additions. Neither this review nor the M4 checkpoint stands in for the other.
- **Deferrals:** none.

### History

- 2026-12-20: a newcomer making a first edit, then ordinary editing; hands-on in v0.56.0 on a Mac by an independent AI agent, at `24eab280`. New issues #683, #684, #685 and #686; also referenced: #438. Its conclusion: no visual redesign.
- 2026-12-20: human experience compared with agent experience, direct manipulation and feedback; a read-only code review by a fresh agent at `b27279db`. New issues #663, #664, #665, #666, #667, #668 (related to #514), #669 and #670; comments on #323, #438, #484, #577 and #578; also referenced: #440 and #576 to #583.
