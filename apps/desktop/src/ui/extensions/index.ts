/** The features built in to the app, each an extension behind the public API (an in-tree list, not a plugin format). */
import type { ExtensionModule } from "../extension-api/index.js";
import { checkCount } from "./check-count/index.js";
import { readOnlyStatus } from "./read-only-status/index.js";
import { sandboxStatus } from "./sandbox-status/index.js";
import { unsavedStatus } from "./unsaved/index.js";

export const BUILT_IN_EXTENSIONS: readonly ExtensionModule[] = [
  checkCount,
  sandboxStatus,
  readOnlyStatus,
  unsavedStatus,
];
