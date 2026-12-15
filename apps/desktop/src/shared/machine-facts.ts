/**
 * Machine facts (ADR 0012): what differs between the machines Kinetic runs on, read once at
 * startup by main (`apps/desktop/src/main/machine-facts.ts`) and handed to the UI as values
 * (`window.kinetic.app.facts`, read through `machineFacts()` in `apps/desktop/src/ui/machine-facts.ts`).
 * The UI never checks the platform itself (`scripts/test/no-platform-checks.test.ts`); a thing
 * that only exists on some machines declares `requires: FactName[]` and `meets` decides.
 *
 * A new fact is one more entry in `FACTS` (its values and what each means), a field main reads,
 * and `npm run docs:gen` (`docs/generated/machine-facts.md` lists them).
 */

/** Every fact, its values (the first is the fallback when main passed none) and what they mean. */
export const FACTS = {
  os: {
    about: "The operating system.",
    values: {
      linux: "Linux (Ubuntu-based, Arch-based or any other distribution).",
      windows: "Windows.",
      mac: "macOS (built on the Mac itself; no release carries it yet).",
    },
  },
  install: {
    about: "How this copy of Kinetic was installed.",
    values: {
      dev: "Not packaged: run from the repository (`npm run desktop:dev`, the dev launcher, tests).",
      appimage: "The AppImage (Linux; `APPIMAGE` is set by its runtime).",
      deb: "The .deb package (Linux, packaged and not an AppImage).",
      installer: "The Windows installer (packaged, not portable), or a packaged macOS app.",
      portable: "A portable Windows build (`PORTABLE_EXECUTABLE_DIR` is set; none is built yet).",
    },
  },
  sandbox: {
    about:
      "Chromium's sandbox. Off when the app started with `--no-sandbox`: the AppImage's AppRun adds it where the OS blocks the sandbox (Ubuntu 24.04's AppArmor).",
    values: {
      on: "The sandbox is on.",
      off: "The sandbox is off.",
    },
  },
  windowPlace: {
    about:
      "Who places the app's windows (main/window-place.ts). Wayland gives apps no global positions, so there a saved x/y is never passed or saved, only the size.",
    values: {
      app: "The app places its windows (Windows, X11).",
      system: "The system places windows; only their size is kept (Wayland).",
    },
  },
} as const satisfies Record<string, { about: string; values: Record<string, string> }>;

export type FactKey = keyof typeof FACTS;
export type FactValue<K extends FactKey> = keyof (typeof FACTS)[K]["values"] & string;

/** The facts of this run: one value per fact, fixed until the app quits. */
export type MachineFacts = { readonly [K in FactKey]: FactValue<K> };

export type Os = MachineFacts["os"];
export type InstallKind = MachineFacts["install"];
export type SandboxState = MachineFacts["sandbox"];
export type WindowPlace = MachineFacts["windowPlace"];

/** A fact named with its value, as `requires` lists it: `"os:windows"`, `"sandbox:off"`. */
export type FactName = { [K in FactKey]: `${K}:${FactValue<K>}` }[FactKey];

export const FACT_KEYS = Object.keys(FACTS) as FactKey[];

/** The values of one fact, in declaration order. */
export function factValues<K extends FactKey>(key: K): FactValue<K>[] {
  return Object.keys(FACTS[key].values) as FactValue<K>[];
}

/** Every fact name, in declaration order. */
export const FACT_NAMES: readonly FactName[] = FACT_KEYS.flatMap((k) =>
  factValues(k).map((v) => `${k}:${v}` as FactName),
);

/** The facts as `requires` would name them. */
export function factNames(facts: MachineFacts): FactName[] {
  return FACT_KEYS.map((k) => `${k}:${facts[k]}` as FactName);
}

/**
 * Whether `facts` meet `requires`: every fact it names must hold, and two values of the same fact
 * mean either one (`["install:appimage", "install:deb"]` is any Linux package). Nothing required
 * (undefined or empty) always meets. An unknown name never does, so a typo hides rather than shows.
 */
export function meets(requires: readonly FactName[] | undefined, facts: MachineFacts): boolean {
  if (!requires || requires.length === 0) return true;
  const wanted = new Map<string, Set<string>>();
  for (const name of requires) {
    const at = typeof name === "string" ? name.indexOf(":") : -1;
    const key = at > 0 ? name.slice(0, at) : "";
    if (!(FACT_NAMES as readonly string[]).includes(name)) return false;
    const set = wanted.get(key) ?? new Set<string>();
    set.add(name.slice(at + 1));
    wanted.set(key, set);
  }
  for (const [key, values] of wanted) {
    if (!values.has(facts[key as FactKey])) return false;
  }
  return true;
}

/** The fallback when main passed no facts (a page without the bridge: unit tests, the kit). */
export const FALLBACK_FACTS: MachineFacts = Object.freeze(
  Object.fromEntries(FACT_KEYS.map((k) => [k, factValues(k)[0]])) as unknown as MachineFacts,
);

/**
 * The machines Kinetic is tested as, equal platforms (ADR 0012). Tests that pin what each machine
 * shows (#174's command list) run under every profile; the generated doc lists them.
 */
export const FACT_PROFILES = {
  windows: { os: "windows", install: "installer", sandbox: "on", windowPlace: "app" },
  "ubuntu-based": { os: "linux", install: "appimage", sandbox: "off", windowPlace: "system" },
  "arch-based": { os: "linux", install: "appimage", sandbox: "on", windowPlace: "system" },
} as const satisfies Record<string, MachineFacts>;

export type FactProfile = keyof typeof FACT_PROFILES;

/** What each profile stands for, for the generated doc. */
export const PROFILE_ABOUT: Readonly<Record<FactProfile, string>> = {
  windows: "Windows, installed with the installer.",
  "ubuntu-based":
    "An Ubuntu-based system running the AppImage where the OS blocks the sandbox (Ubuntu 24.04), on its default GNOME Wayland session.",
  "arch-based":
    "An Arch-based system running the AppImage, sandbox on, on a Wayland session (KDE).",
};

/** The command-line argument main passes the UI window (`additionalArguments`). */
export const FACTS_ARG = "--kinetic-facts=";

/** `--kinetic-facts=os:linux,install:appimage,sandbox:off`. */
export function factsArg(facts: MachineFacts): string {
  return `${FACTS_ARG}${factNames(facts).join(",")}`;
}

/**
 * The facts main passed (read by the UI preload). A fact missing or with a value this build
 * doesn't know takes its fallback (the first value), so a bad argument can't break the page.
 */
export function factsFromArgv(argv: readonly string[]): MachineFacts {
  const raw = argv.find((a) => a.startsWith(FACTS_ARG))?.slice(FACTS_ARG.length) ?? "";
  const out: Record<string, string> = { ...FALLBACK_FACTS };
  for (const name of raw.split(",")) {
    if (!(FACT_NAMES as readonly string[]).includes(name)) continue;
    const at = name.indexOf(":");
    out[name.slice(0, at)] = name.slice(at + 1);
  }
  return Object.freeze(out) as unknown as MachineFacts;
}
