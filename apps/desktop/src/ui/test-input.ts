/**
 * Installs the integration harness's input hooks (test hooks only). Imported first by main.tsx,
 * so its window capture listeners are added before any app module's.
 */
import { installTestInput } from "./test-hooks.js";

export const testInput = installTestInput();
