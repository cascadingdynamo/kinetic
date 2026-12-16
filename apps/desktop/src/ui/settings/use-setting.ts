/** A setting's value in a component, kept current (`ui/settings/registry.ts`). */
import { useCallback, useSyncExternalStore } from "react";
import { getValue, isBad, subscribeSettings } from "./registry.js";

/**
 * The value in use for setting `id`: the stored one if valid, else the default. Re-renders when
 * it changes. Undefined while no setting with that id is registered (an extension turned off).
 */
export function useSetting<T>(id: string): T {
  const read = useCallback(() => getValue(id) as T, [id]);
  return useSyncExternalStore(subscribeSettings, read, read);
}

/** Whether setting `id` has a stored value it can't use (its default is in use), kept current. */
export function useBad(id: string): boolean {
  const read = useCallback(() => isBad(id), [id]);
  return useSyncExternalStore(subscribeSettings, read, read);
}
