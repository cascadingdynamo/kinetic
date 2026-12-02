# Settings: the registry

Every option the user can set is one declaration in the settings registry. The dialog rows, search, reset, import/export and the generated doc are made from it. Why: `docs/decisions/0009-settings-registry.md`.

## The files
- `apps/desktop/src/shared/settings/types.ts`: `SettingDef`, `SettingKind`, `SectionDef`, `Scope`, `AgentAccess`, `Tab`.
- `apps/desktop/src/shared/settings/define.ts`: `defineSetting`, `schemaOf`, `resolveValue`, `agentAccessOf`, `ownerOf`.
- `apps/desktop/src/shared/settings/core.ts`: Kinetic's own sections (`CORE_SECTIONS`) and settings (`CORE_SETTINGS`).

All three are in the shared folder: no Node, no Electron, so main, the UI and the CLI read the same declarations.

## Scopes and files
| Scope | Where | Travels with | Use it for |
|---|---|---|---|
| `user` | settings.json in the user data folder | the user (export and import) | taste and workflow: interface size, language, log retention |
| `machine` | machine.json in the user data folder | nothing; never exported | paths and hardware: the editor command |
| `project` | the `prefs` member of project.json | the project folder | what changes the output or travels with the work; written as an undoable operation |
| `project-local` | .kinetic/prefs.json in the project (git-ignored) | nothing | this computer's view of one project |

Each value is read alone. An absent value is the default. A bad value is the default too, `bad` is set, and the stored value stays in the file until the user changes that setting. A setting is never lost.

## Settings or state?
A setting is something the user chooses and might want back: it has a row, a reset and (in user scope) an export. State is what the app remembers on its own: window bounds, recent projects, the dock layout, dismissed hints. State has no row and no reset. If the user never decides it, it is state.

## A declaration
```ts
defineSetting<number>({
  id: "kinetic.appearance.uiScale",   // <owner>.<section>.<name>
  section: "appearance",              // a section id
  scope: "user",
  kind: { type: "number", min: 0.8, max: 2, step: 0.05, unit: "%" },
  default: 1,
  title: "settings.appearance.uiScale.title", // a strings key, never text
  applies: "live",                    // or "restart"
  agent: "allowed",                   // "allowed" | "ask" | "blocked"; omitted means "ask"
  since: "0.7.0",
});
```
- **id:** `<owner>.<section>.<name>`, owner in lower case (`kinetic`, or an extension's owner id). `defineSetting` throws on any other shape.
- **kind:** what it holds, as data: `boolean`, `number` (min, max, step counted from min, optional unit `%` or `MB`; `defineSetting` refuses a step that isn't above 0, min above max and a max that isn't on a step; `resolveValue` snaps a value exactly onto its step; a `%` value is a fraction shown ×100, so `uiScale` 1.25 shows as 125%), `enum` (options, each with a title key), `string` (maxLength) or `json` (needs `schema`; it has no control and shows nowhere in the dialog). The control and the validation come from it.
- **default:** must pass the kind and the check, or `defineSetting` throws.
- **title, description, option titles:** strings keys in `apps/desktop/src/shared/strings/en.ts` (docs/guide/strings.md). A title is a `label` key in Title Case; a description is a `description` key, and often there is none (copy.md: no hint when the control is clear).
- **check:** returns a strings key for the error line when a value is wrong, or `undefined`. It only ever gets a value its kind already accepted: never call `check` directly; use `resolveValue`. Write the key as a `message:` value (`const FILE_MISSING = { message: "…" }`) so the key-usage check sees it.
- **Types:** `AnySettingDef` is a union keyed by kind (`BooleanSetting`, `NumberSetting`, `EnumSetting`, `StringSetting`, `JsonSetting`). `def.kind.type` alone doesn't narrow `def`; `isKind(def, "number")` does, and gives the typed `default` and `check`. A `json` setting has no `check`: it refines in its `schema`, which should be loose (`z.looseObject`) so fields a newer build adds survive a write-back.
- **agent:** declared only for now. Nothing enforces or shows it yet; the generated doc lists it.

## How to add a setting
1. Pick the scope with the table above, and the section (`CORE_SECTIONS`).
2. Add its strings keys: the title (`label` slot), a description only if the control can't carry it, and any check message (`errorFix` slot).
3. Declare it with `defineSetting` in `CORE_SETTINGS`.
4. Test the default, that an invalid value is rejected (`resolveValue` gives the default and `bad`), and the check.

Never add a field to a schema or a section to the dialog by hand.
