/**
 * The name of the hidden folder a create builds in, `.<name>.creating-<random>`. Shared so the
 * name check (`name.ts`) measures the longest name the create really makes; main's
 * `build-folder.ts` makes the random part and recognises left-over folders.
 */

/** The marker between the name and the random part. */
export const BUILD_MARK = ".creating-";
/** The random part's length: lower-case hex digits. */
export const BUILD_RANDOM_LENGTH = 12;

export const buildFolderName = (name: string, random: string): string =>
  `.${name}${BUILD_MARK}${random}`;
