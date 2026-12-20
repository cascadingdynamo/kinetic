# Developing Kinetic

Start with the [shared rules](../../CLAUDE.md) and [roadmap](../../ROADMAP.md). Open the one example closest to the decision you are changing. The links lead to production code and the tests that exercise it.

| I need to… | Start here |
|---|---|
| Change a limit, default, validation rule or message used in several places | [Trace a shared rule](shared-rules/README.md) |
| Add a gesture, command or automation that changes project data | [Follow an edit from intent to disk](project-edits/README.md) |
| Review a change or hand one task to another developer | [Test the next change](review/README.md) |
| Examine the whole app from one user's or workflow's view, when a checkpoint is due | [Perspective Reviews](perspective-reviews.md) |
| Add a setting or change where it lives | [Settings registry](../guide/settings.md) |
| Extend a control or change its geometry | [UI kit and visual checks](../guide/look.md) |
| Change a component, its props or the way a frame draws | [Components](../guide/components.md) and [rendering](../guide/rendering.md) |
| Change the CLI or what an agent can discover | [Agent experience](../guide/ax.md) |

Keep reusable guidance here. Put release progress in the handoff and product decisions in the existing decision records. When a new example earns a folder, give it a short README with the change, a real source link, a failure to try and a check. Link existing tests and generated references so the example follows the implementation. A fresh checkout should be enough to use it.
