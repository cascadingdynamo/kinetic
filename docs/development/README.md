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

## How work is planned

Decided by the owner on 2026-12-23. None of it weakens a review or a check.

- **Small pull requests.** Each can be merged on its own and leaves `main` working. A large capability is several of them.
- **Try it in the app early.** Use a feature in the real app as soon as there is something to use, not only when it is finished.
- **Try the uncertain parts first, on every system.** When it isn't known whether something works on macOS, Windows and Linux, a small trial there comes before its design is fixed.
- **One list of what needs a person.** Ears, devices and first-time users go in the milestone's one list, and other work goes on meanwhile. For M4 it is in the [scope](../superpowers/specs/2026-12-16-m4-scope.md#what-needs-a-person).
- **Decide ordinary engineering questions yourself.** Implementation, test corrections, measurement improvements and routine bug fixes need no question; write consequential decisions down. These go to the owner: product behaviour and meaningful UX, architectural guarantees, security and permissions, material scope changes, significant quality compromises, exceptions to review or evaluation requirements, and, as before, new dependencies, licence duties and costs.

Keep reusable guidance here. Put release progress in the handoff and product decisions in the existing decision records. When a new example earns a folder, give it a short README with the change, a real source link, a failure to try and a check. Link existing tests and generated references so the example follows the implementation. A fresh checkout should be enough to use it.
