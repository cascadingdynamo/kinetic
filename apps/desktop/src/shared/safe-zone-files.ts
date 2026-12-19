/** Opaque revision from opening a library file. New sets, imports and copies have no source. */
export interface SafeZoneSource {
  file: string;
  revision: string;
}

/** A file operation's failure is one plain reason suitable for Output. */
export type SafeZoneResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; reason: string };
