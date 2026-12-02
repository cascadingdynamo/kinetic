/** Types for is-main.mjs (imported by the TypeScript scripts in scripts/docs). */
export function isMain(
  metaUrl: string,
  o?: {
    argv1?: string | undefined;
    platform?: string;
    realpath?: (p: string) => string;
  },
): boolean;
