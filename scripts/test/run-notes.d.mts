/** Types for run-notes.mjs (imported by the TypeScript test scripts). */
export const RUN_NOTES_VAR: "KINETIC_RUN_NOTES";
export function noteRun(note: object, env?: NodeJS.ProcessEnv): void;
export function failTeardown(message: string): void;
export function throwTeardownFailures(): void;
