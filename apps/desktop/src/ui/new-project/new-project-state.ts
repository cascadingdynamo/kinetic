/**
 * The New Project dialog's form, as data: which template is chosen, the size (a preset or a Custom
 * one), the name (and whether the user typed it), the folder and the names already in it, and the
 * search query. Every change is a function from one form to the next, so the dialog only shows the
 * form and hands each event here. Searching never changes the choice: the chosen template stays
 * chosen while the query hides its card, and Create still makes it. A name error never disables
 * Create: pressing it goes to the name field instead (`pressCreate`).
 */
import { t, type UiText } from "../../shared/strings/index.js";
import {
  type CreateResult,
  evenSize,
  freeName,
  type NameProblem,
  type NewProjectRequest,
  projectNameProblem,
  SIZE_PRESETS,
  type TemplateDef,
  templateText,
} from "../../shared/templates/index.js";

/** An error line's words: what is wrong. */
export type ErrorWords = UiText<"errorWhat">;

/** A preset by its place in `SIZE_PRESETS`, or a Custom size (whole, even, in bounds). */
export type FormSize = { preset: number } | { custom: { width: number; height: number } };

export interface NewProjectForm {
  templateId: string;
  size: FormSize;
  name: string;
  /** The user typed the name: choosing another template no longer replaces it. */
  nameTyped: boolean;
  /** The folder the project's folder goes in. */
  parent: string;
  /** The names already in `parent` (files and folders). */
  taken: ReadonlySet<string>;
  query: string;
}

/** The size of a template, a preset when one matches, else Custom at that size. */
function sizeFor(size: { width: number; height: number }): FormSize {
  const preset = SIZE_PRESETS.findIndex((p) => p.width === size.width && p.height === size.height);
  return preset >= 0 ? { preset } : { custom: { width: size.width, height: size.height } };
}

/** The width and height the form says, in pixels. */
export function sizeOf(f: NewProjectForm): { width: number; height: number } {
  if ("custom" in f.size) return f.size.custom;
  const p = SIZE_PRESETS[f.size.preset] ?? SIZE_PRESETS[0];
  return { width: p?.width ?? 1920, height: p?.height ?? 1080 };
}

/** A free name for `def` in a folder holding `taken`. */
function defaultNameOf(def: TemplateDef, taken: ReadonlySet<string>): string {
  return freeName(templateText(def.defaultName), taken);
}

/** The form at open: the first template chosen, at its size and with its free name, in `parent`. */
export function initialForm(
  templates: readonly TemplateDef[],
  defaults: { parent: string; taken: string[] },
): NewProjectForm {
  const taken = new Set(defaults.taken);
  const first = templates[0];
  const empty: NewProjectForm = {
    templateId: "",
    size: { preset: 0 },
    name: "",
    nameTyped: false,
    parent: defaults.parent,
    taken,
    query: "",
  };
  return first ? chooseTemplate(empty, first) : empty;
}

/** Chooses `def`: its size, and its free name unless the user typed one. */
export function chooseTemplate(f: NewProjectForm, def: TemplateDef): NewProjectForm {
  return {
    ...f,
    templateId: def.id,
    size: sizeFor(def.defaultSize),
    name: f.nameTyped ? f.name : defaultNameOf(def, f.taken),
  };
}

/** The words for each problem the name check finds. */
const NAME_ERRORS: Record<NameProblem, (name: string) => ErrorWords> = {
  empty: () => t("newProject.error.empty"),
  badChars: () => t("newProject.error.badChars"),
  trailing: () => t("newProject.error.trailing"),
  reserved: (name) => t("newProject.error.reserved", { name: name.trim() }),
  tooLong: () => t("newProject.error.tooLong"),
};

/** Whether a folder of this name is already in the parent (any case, as on Windows). */
function isTaken(f: NewProjectForm): boolean {
  return freeName(f.name, f.taken) !== f.name;
}

/** What is wrong with the name, in words; null when it can be used. */
export function nameError(f: NewProjectForm): ErrorWords | null {
  const problem = projectNameProblem(f.name);
  if (problem) return NAME_ERRORS[problem](f.name);
  return isTaken(f) ? t("newProject.error.taken") : null;
}

/** The search query; nothing else changes (the choice stays, shown or not). */
export function setQuery(f: NewProjectForm, query: string): NewProjectForm {
  return { ...f, query };
}

/** A name the user typed. */
export function setName(f: NewProjectForm, name: string): NewProjectForm {
  return { ...f, name, nameTyped: true };
}

/** A preset by its place in the size list, or Custom (starting at the size shown now). */
export function setSizeChoice(f: NewProjectForm, choice: number | "custom"): NewProjectForm {
  if (choice === "custom") return { ...f, size: { custom: sizeOf(f) } };
  return { ...f, size: { preset: choice } };
}

/** A Custom size, committed: each side rounded up to even and kept within bounds. */
export function setCustomSize(f: NewProjectForm, width: number, height: number): NewProjectForm {
  return { ...f, size: { custom: { width: evenSize(width), height: evenSize(height) } } };
}

/** Another folder and the names in it. A name the user did not type becomes `def`'s free name
    there. */
export function setParent(
  f: NewProjectForm,
  parent: string,
  taken: string[],
  def?: TemplateDef,
): NewProjectForm {
  const set = new Set(taken);
  const name = def && !f.nameTyped ? defaultNameOf(def, set) : f.name;
  return { ...f, parent, taken: set, name };
}

/** Text for matching: no accents, lower case, trimmed. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** The templates whose title holds `query` (any case, any accents); all for an empty query. */
export function shownTemplates(all: readonly TemplateDef[], query: string): readonly TemplateDef[] {
  const q = fold(query);
  if (q === "") return all;
  return all.filter((d) => fold(templateText(d.title)).includes(q));
}

/** What Create asks main to make: the chosen template, even when the query hides its card. */
export function requestOf(f: NewProjectForm): NewProjectRequest {
  const { width, height } = sizeOf(f);
  return { templateId: f.templateId, width, height, name: f.name, parent: f.parent };
}

/** What pressing Create does: send the request, or (a name error showing) go to the name field. */
export function pressCreate(
  f: NewProjectForm,
): { send: NewProjectRequest } | { fixName: ErrorWords } {
  const error = nameError(f);
  return error ? { fixName: error } : { send: requestOf(f) };
}

/**
 * Main found `name` taken after all (it appeared since the folder was read): it joins the names
 * the form knows, and a name the user did not type moves on to the next free one.
 */
export function afterTaken(f: NewProjectForm, name: string): NewProjectForm {
  const taken = new Set([...f.taken, name]);
  return { ...f, taken, name: f.nameTyped ? f.name : freeName(f.name, taken) };
}

type FailReason = Extract<CreateResult, { ok: false }>["reason"];

/** Why a create failed, but a taken name (that one goes under the name field) and a project that
    made but would not open (the open's own failure speaks). */
export type OtherReason = Exclude<FailReason, "taken" | "openFailed">;

/** The words for each reason a create failed, but a taken name. */
const REASONS: Record<OtherReason, (folder: string) => ErrorWords> = {
  io: (folder) => t("newProject.error.io", { folder }),
  badName: (folder) => t("newProject.error.badName", { folder }),
  badSize: () => t("newProject.error.badSize"),
  noTemplate: () => t("newProject.error.noTemplate"),
};

/** The dialog's words for a create that failed for any reason but a taken name (that one goes
    under the name field), naming the project's `folder`. Never main's `message`: that is for
    Output. */
export function reasonMessage(reason: OtherReason, folder: string): ErrorWords {
  // no name to give: the folder, unnamed, never "the folder ."
  if (folder === "" && (reason === "io" || reason === "badName"))
    return t("newProject.error.ioNoName");
  return REASONS[reason](folder);
}
