/**
 * Setting guards (owner's confirm-dangerous rule): a change to a setting that deletes something
 * asks first, through the kit's ConfirmDialog. A guard is registered for one setting id and is
 * asked by every write of it (`setValue`, `resetValue`: the Settings dialog, the palette, an
 * extension or an agent), so no caller can skip it. It answers whether the change goes ahead; a
 * declined change is `SettingDeclined`, which nobody reports as a failure (the value stays).
 */

/** Whether changing the setting to `next` may go ahead (it may ask first). */
export type SettingGuard = (next: unknown) => Promise<boolean>;

const guards = new Map<string, SettingGuard>();

/** The change was declined by its guard (Cancel): nothing was written, nothing failed. */
export class SettingDeclined extends Error {}

/** Registers `guard` for setting `id`; returns the function that removes it. */
export function registerSettingGuard(id: string, guard: SettingGuard): () => void {
  if (guards.has(id)) throw new Error(`A guard for ${id} is already registered`);
  guards.set(id, guard);
  return () => {
    if (guards.get(id) === guard) guards.delete(id);
  };
}

/** `id`'s guard, if it has one (a setting without one is written in the same step it was
    asked: no wait, so the value shows at once). */
export const settingGuard = (id: string): SettingGuard | undefined => guards.get(id);

/** Throws `SettingDeclined` when `id`'s guard declines the change to `next`. */
export async function checkSettingGuard(id: string, next: unknown): Promise<void> {
  const guard = guards.get(id);
  if (guard && !(await guard(next))) throw new SettingDeclined(`${id}: the change was cancelled`);
}
