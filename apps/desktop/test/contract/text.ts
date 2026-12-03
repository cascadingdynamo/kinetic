import type { ApiText } from "../../src/ui/extension-api/index.js";

/**
 * Test words as `ApiText`, for a title or toast in a contract test that is not about strings. A
 * real extension gets its text from `api.t` (strings.contract.test.ts).
 */
export const text = (s: string): ApiText => s as ApiText;
