/** Opaque revision from opening a library file. New sets, imports and copies have no source. */
export interface SafeZoneSource {
  file: string;
  revision: string;
}

/** Keep the draft on failure. A new file may already exist, so check it before retrying. */
export type SafeZoneResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; reason: string; publication?: { file: string; state: "saved" | "unverified" } };
