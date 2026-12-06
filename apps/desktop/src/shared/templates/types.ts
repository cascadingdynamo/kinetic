/** The shape of a template entry (ADR 0013); the registry checks and holds them. */
import type { OpenCause } from "../project-error.js";
import type { StringKey } from "../strings/index.js";

/**
 * How a template makes its files. `generated`: a minimal project.json at the chosen size.
 * `resource`: a folder that ships with the app, copied and then set to the chosen size; `path` is
 * relative to the resource root, `/`-separated.
 */
export type TemplateSource = { kind: "generated" } | { kind: "resource"; path: string };

/**
 * Words a template shows: a strings key (Kinetic's own and an extension's templates), or the
 * words a person typed (a user-saved or imported template's own name), shown as they are.
 */
export type TemplateText = StringKey | { readonly text: string };

/** One template: its card (title, default size) and how it makes its files. */
export interface TemplateDef {
  /** Bare for a built-in (`blank`), else `<owner>.<name>`. */
  id: string;
  /** The card's name: a strings key, or typed text (`templateText` gives the words). */
  title: TemplateText;
  /** The name the Name field starts with: a strings key ("Untitled"), or typed text. */
  defaultName: TemplateText;
  /** The size chosen when the template is picked, in pixels: whole, even, 16–7680. */
  defaultSize: { width: number; height: number };
  source: TemplateSource;
  /** A picture inside the template's folder for its card (later sources; built-ins draw a frame). */
  thumbnail?: string;
}

export interface NewProjectRequest {
  templateId: string;
  width: number;
  height: number;
  /** The project folder's name (`projectNameProblem` rules). */
  name: string;
  /** The folder the project folder goes in, absolute; made when missing. */
  parent: string;
}

/** What an open that failed says (the shape of the bridge's `OpenFailure`, without its `ok`). */
export interface OpenFailureOf {
  message: string;
  project?: true;
  dir?: string;
  cause?: OpenCause;
}

/**
 * `message` is the raw error text, for Output only; the dialog's words come from `reason`.
 * `openFailed`: the project was made but would not open; `failure` is the open's own failure, said
 * by the same route as any failed open.
 */
export type CreateResult =
  | { ok: true; dir: string }
  | {
      ok: false;
      reason: "taken" | "badName" | "badSize" | "noTemplate" | "io";
      message: string;
    }
  | { ok: false; reason: "openFailed"; message: string; failure: OpenFailureOf };
