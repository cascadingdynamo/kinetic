# Restart prompt for settings that apply after a restart

Status: owner-approved 2026-12-03 (small change).

## Why
Settings with `applies: "restart"` (Language, Output runs kept, Output run size cap, and any extension setting marked so) save silently today: no prompt, no automatic restart, no reminder. Owner: "I would prefer a prompted restart, and a later option that makes it clear some changes will not take effect until a restart."

## Design (approved)
1. **One prompt per Settings session.** When the Settings dialog closes and at least one restart setting now differs from the value the app is running with, a small overlay prompt appears: "Some changes apply after Kinetic restarts" with **Restart now** and **Later**. Several such changes give one prompt. A value changed and then set back gives none.
2. **Restart now** saves first, then relaunches Kinetic and reopens the same project and layout. Nothing is lost.
3. **Later** shows a restart badge in the status bar while anything is pending. Its tooltip and accessible name list what is waiting (e.g. "Language applies after a restart"); clicking it offers the same Restart now. It disappears when nothing is pending (value set back, or after the restart).
4. **Never restarts by itself.**

## Constraints
- "Pending" = the stored value differs from the value the running app started with. It is not "differs from default" (owner rule: no changed-from-default markers).
- The prompt overlays (no content shift), follows the kit and look rules (badges for states, no AI styling, universally understood icons get no tooltip, strings via the strings table with slot + note, copy tone: plain cause and effect).
- Restart is a command (`app.restart`) in the command registry, so the palette, the badge and the prompt share it; the badge is a status item.
- Works the same on Windows and Linux (Ubuntu-based, Arch-based); packaged and dev builds.

## Approaches
Prompt on every change (rejected: noisy), automatic restart (rejected by owner), prompt on dialog close + pending badge (chosen).

## Left to the builder
How the relaunch reopens the project (find what start-up already restores), the prompt's exact placement (palette's place or centred like other prompts), and the badge's position among status items.

## Later decisions (owner, 2026-12-03)
- The prompt is the kit's shared confirmation (`confirm`): one place for questions, its busy state (Saving…) keeps every way out closed while the restart saves.
- **Restart toggle on confirms (approved).** A confirmation whose action changes a setting that applies after a restart (Import Settings, Reset All) shows the checkbox "Restart Kinetic Afterwards", unticked. Ticked: the action runs, then the app restarts through the same ending (stop, save, exit). Unticked: the badge only; closing Settings doesn't ask about that change again (the user already chose). A confirmation whose change needs no restart shows no checkbox and keeps no room for one. Unticked by default: restarting is the bigger action (it ends the session and its Undo history), so it is never chosen for the user.
- **One wording (ruling):** the badge, the rows' restart badge and the question all say "applies after a restart" / "apply after a restart".
