/** The Inspector's folds, one per kind of section or modifier, for the session (app state, never
    the project's): one memory the panel and the Modifiers blocks share. */
import { createFoldMemory } from "./inspector-model.js";

export const inspectorFolds = createFoldMemory();
