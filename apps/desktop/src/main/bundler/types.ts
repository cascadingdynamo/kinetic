import type { Sentence } from "@kinetic/engine";
import type { Refusal } from "./components-plugin.js";

/** What Kinetic asks of a bundler, and what it gets back (index.ts). */
export interface ComponentBuild {
  /** The folder the bundler may read, a real path: the project's (a snapshot's live project). */
  root: string;
  /** The folder whose components are built, a real path inside `root`. */
  projectDir: string;
  /** The entry module, as code resolved from `projectDir`. */
  entry: string;
  /** During an open: give back the bytes of each of the project's own files read, up to this size. */
  openingMaxBytes?: number;
  /** Also say every path the disk was asked about (tests). */
  trace?: boolean;
}

/** One build message. `kinetic`: why Kinetic's plugin refused, when it did. */
export interface BuildMessage {
  text: string;
  pluginName: string;
  location: { file: string; line: number; column: number; lineText: string } | null;
  kinetic?: Refusal;
}

export interface BuildOutcome {
  code: string | null;
  /** The build's inputs, from `projectDir`. */
  inputs: string[];
  errors: BuildMessage[];
  /** During an open: each own file read (from `projectDir`), with its bytes or null when too big. */
  reads: [file: string, bytes: Uint8Array | null][];
  /** Paths the boundary refused during the build. */
  refused: string[];
  /** Those refused for a name that Electron takes for an archive, with the item so named. */
  asar: [path: string, item: string][];
  /** Those refused because the disk couldn't say where a link on the way leads, with the reason. */
  unsure: [path: string, why: Sentence][];
  /** With `trace`: every path the disk was asked about. */
  touched?: string[];
}

/** A build that ran past the bundler's limit: it was ended. */
export class BundlerTimeout extends Error {
  constructor() {
    super("the build took too long and was stopped");
  }
}

export interface Bundler {
  build(request: ComponentBuild): Promise<BuildOutcome>;
}
