/** A setting's value in a component, kept current (`ui/settings/registry.ts`). */
import { useCallback, useSyncExternalStore } from "react";
import { getValue, subscribeSettings } from "./registry.js";

/**
 * The value in use for setting `id`: the stored one if valid, else the default. Re-renders when
 * it changes. Undefined while no setting with that id is registered (an extension turned off).
 */
export function useSetting<T>(id: string): T {
  const read = useCallback(() => getValue(id) as T, [id]);
  return useSyncExternalStore(subscribeSettings, read, read);
}
