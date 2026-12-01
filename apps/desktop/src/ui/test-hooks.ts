/** Test handles on `window`: only the integration driver, or KINETIC_TEST_HOOKS=1, turns them on. */

type HookName = "__kineticLayout" | "__kineticPreview" | "__kineticTest";

/** Puts `value` on the window as `name`, only when the bridge says test hooks are on. */
export function exposeForTests(
  name: HookName,
  value: unknown,
  target: { kinetic?: { app?: { testHooks?: boolean } } } & object = window as never,
): void {
  if (target.kinetic?.app?.testHooks !== true) return;
  Object.assign(target, { [name]: value });
}
