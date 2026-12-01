/** The features built in to the app, each an extension behind the public API (an in-tree list, not a plugin format). */
import type { ExtensionModule } from "../extension-api/index.js";
import { problemCount } from "./problem-count/index.js";

export const BUILT_IN_EXTENSIONS: readonly ExtensionModule[] = [problemCount];
