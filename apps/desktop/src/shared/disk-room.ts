/** How much room to free on a full disk, as the messages say it (main's own and the page's): rounded
    up, in tenths of a gigabyte from one gigabyte on. */
export const roomToFree = (bytes: number): { gb: number } | { mb: number } =>
  bytes >= 1e9 ? { gb: Math.ceil(bytes / 1e8) / 10 } : { mb: Math.ceil(bytes / 1e6) };
