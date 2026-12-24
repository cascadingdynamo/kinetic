/** Exporting from the app (`window.kinetic.exports`): what the page and main tell each other.
    Main alone knows and picks the paths (main/app-export.ts). */

/** Where the next export goes, for the dialog to show. `name` is without `.mp4`. */
export interface ExportPlace {
  folder: string;
  name: string;
}

/** How the room on the folder's disk falls short of what the video may take; null when it doesn't. */
export interface ExportRoom {
  /** Bytes to free before there is surely enough. */
  missing: number;
  /** True when an export can't start. False: it may still fit, since simple videos are small. */
  refused: boolean;
}

export interface ExportAsk {
  sessionId: number;
  /** The file's name, with or without `.mp4`; never a path. The folder is the one last shown
      (`place`, `chooseFolder`). */
  name: string;
  /** The frames to export, both included. Left out: the whole project. */
  range?: { first: number; last: number };
  /** The user's yes to replacing the file that the last answer said is there (`exists`). It holds
      for that very file only: one that changed since is asked about again. */
  replace?: boolean;
}

/** Why an export didn't start or has failed. `message` is English, for Output; it can hold words
    meant for agents, so what the user sees goes by `code`. */
export interface ExportProblem {
  code: string;
  message: string;
}

export type ExportStart =
  | { ok: true; id: number }
  /** A file of that name is there: ask, then start again with `replace`. */
  | { ok: false; exists: true; name: string }
  | { ok: false; exists?: undefined; problem: ExportProblem };

/** The export that runs, or the last one; null before the first. `name` is the video's file name
    and `project` the project's, which may not be the open one any more. */
export type ExportState = { id: number; name: string; project: string } & (
  | {
      state: "running";
      /** "starting": the render host starts and the encoder is tried. "checking": every frame is
          written, and the file is being verified. */
      step: "starting" | "drawing" | "checking";
      /** Frames. */
      done: number;
      total: number;
    }
  | {
      state: "done";
      /** Set when the name asked for was taken meanwhile: `name` is the one it has instead. */
      asked?: string;
      frames: number;
      fps: number;
      width: number;
      height: number;
      bytes: number;
      /** What is wrong with the video's sound: English, for Output. The numbers below say
          it to the user (`problemLines`). */
      warnings: string[];
      /** How it was made, such as without the graphics hardware, and that its sound wasn't
          checked: also for Output. Nothing known is wrong with the video. */
      notes: string[];
      /** Clips with a red box in their place, at least in some frames: their code failed, or an
          image or font isn't set or can't be used. */
      failedClips: number;
      /** Frames of the file unlike the drawn ones; null: not compared. */
      unlikeFrames: number | null;
      /** Its sound track; null: none, as nothing is heard in the frames exported. */
      sound: {
        /** Samples, of both sides, that were too loud and cut off at full level. */
        cut: number;
        /** Audio clips that are silent from some frame on, as their file couldn't be read there. */
        broken: number;
        /** Nothing in it can be heard. */
        silent: boolean;
        /** And something in the project's own sound can. */
        wronglySilent: boolean;
        /** Places where the file's sound isn't what was mixed; null: not compared. */
        unlike: number | null;
      } | null;
    }
  | { state: "failed"; problem: ExportProblem }
  /** By the user, or because the app was ending: when it runs on after all, it says so. */
  | { state: "cancelled"; by: "user" | "ending" }
);

/** What asking for the finished video came to. "gone": it was moved, replaced or deleted since, so
    nothing was opened. "noApp": the system has no app that plays it. */
export type ExportOpened = "ok" | "gone" | "noApp";
