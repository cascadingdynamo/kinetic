/**
 * The page's start order (main.tsx): the stored settings, then the chosen language, then
 * Kinetic's own commands and the built-in extensions, then the first render. Each step that fails
 * is logged (`failed`) and the next one still runs, so the window always renders: a load that
 * rejects leaves the defaults or English in use. Nothing after the loads runs once the app was
 * unmounted (`disposed`: the test hook `unmountApp` called before the loads finished), so a late
 * render never mounts a second app over a closed one.
 */
export interface PageStart {
  loadSettings: () => Promise<unknown>;
  loadLanguage: () => Promise<unknown>;
  startCore: () => void;
  startExtensions: () => void;
  render: () => void;
  failed: (step: string, error: unknown) => void;
  disposed: () => boolean;
}

export async function startPage(s: PageStart): Promise<void> {
  const steps = [
    ["settings", s.loadSettings],
    ["language", s.loadLanguage],
  ] as const;
  for (const [step, load] of steps) {
    try {
      await load();
    } catch (e) {
      s.failed(step, e);
    }
  }
  if (s.disposed()) return;
  // Separate steps: a failed core still lets the extensions try (and says which step broke); the
  // shell then refuses to mount (start.ts), so the smoke run fails on a broken core.
  try {
    s.startCore();
  } catch (e) {
    s.failed("core", e);
  }
  try {
    s.startExtensions();
  } catch (e) {
    s.failed("extensions", e);
  }
  if (s.disposed()) return;
  s.render();
}
