/** Importing in the app (`window.kinetic.imports`): what the page and main tell each other. Main
    copies the files (main/app-import.ts); the page adds the assets and clips (ui/import-files.ts). */
import type { Asset, OperationCall } from "@kinetic/project";

/** The file dialog the page last had opened, or the drop under way. Main knows the source paths. */
export type ImportSource = "dialog" | "drop";

/** The asset of the project that the one file chosen is for: it gets the file, and none is added.
    `missing` (Find File…): only while its own file is missing, and other missing files that moved
    along with it are found too. */
export interface Relink extends Pick<Asset, "type" | "path"> {
  /** The id, type and path as shown, for comparison only. Main reads paths from the saved project. */
  asset: string;
  missing: boolean;
}

/** Main's check of the whole set of destination files. Kept with an unsaved choice for Retry Save. */
export interface FileChoice {
  missing: boolean;
  version: string;
  seal: string;
}

export interface RelinkFiles {
  files: readonly Asset[];
  choice: FileChoice;
}

/** A file that is in the project now. `index`: its place among the files given. */
export type ImportedAsset = {
  index: number;
  /** Its name there, without a folder. */
  name: string;
  asset: string;
  /** The project had it as an asset before. */
  already: boolean;
} & (
  | { kind: "image"; width: number; height: number; moving: boolean }
  | { kind: "audio"; seconds: number }
  | { kind: "font" }
);

/** Why a file, or the whole import, didn't come in. `message` is English, for Output, and has no
    folder in it. */
export interface ImportProblem {
  code: string;
  message: string;
}

export type ImportAnswer =
  | { ok: true; files: ImportedAsset[]; refused: ({ name: string } & ImportProblem)[] }
  /** Nothing came in. `short`: the bytes the disk lacks, when that is known. */
  | {
      ok: false;
      problem: ImportProblem;
      short?: number;
      refused: ({ name: string } & ImportProblem)[];
    };

/** The files are copied: the page adds `calls` and its own clips as one change, then answers
    (`imports.written`) with whether it was made. */
export interface ImportWrite {
  id: number;
  /** The number the page gave the import (`imports.run`). */
  run: number;
  sessionId: number;
  calls: OperationCall[];
  files: ImportedAsset[];
  choice?: FileChoice;
}

/** One import under way. `total` is 0 until it is known; both are bytes, but files while it
    converts photos (`step`), which comes before the copying. */
export interface ShownJob {
  id: number;
  done: number;
  total: number;
  step?: "converting";
}
