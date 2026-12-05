/**
 * The page's one door to the machine facts (ADR 0012): what main read at startup, passed by the
 * preload as `window.kinetic.app.facts`. UI code reads the machine only here, never
 * `process.platform`, `navigator.platform` or the user agent (`scripts/test/no-platform-checks.test.ts`);
 * a thing that only exists on some machines declares `requires` and `meets` decides.
 */
import {
  FACT_KEYS,
  FALLBACK_FACTS,
  type FactName,
  factValues,
  type MachineFacts,
  meets,
} from "../shared/machine-facts.js";

/** The bridge's object to the frozen copy made of it: read once per bridge (once per run in the
    app; unit tests stub a bridge each). */
const seen = new WeakMap<object, MachineFacts>();

function checked(raw: Record<string, unknown>): MachineFacts {
  const out: Record<string, string> = { ...FALLBACK_FACTS };
  for (const k of FACT_KEYS) {
    const v = raw[k];
    if (typeof v === "string" && (factValues(k) as string[]).includes(v)) out[k] = v;
  }
  return Object.freeze(out) as unknown as MachineFacts;
}

/** This run's facts, frozen; the fallback (`FALLBACK_FACTS`) on a page without the bridge. */
export function machineFacts(): MachineFacts {
  const raw: unknown = typeof window === "undefined" ? undefined : window.kinetic?.app?.facts;
  if (raw === null || typeof raw !== "object") return FALLBACK_FACTS;
  let facts = seen.get(raw);
  if (!facts) {
    facts = checked(raw as Record<string, unknown>);
    seen.set(raw, facts);
  }
  return facts;
}

/** Whether this machine meets `requires` (`meets` on `machineFacts()`). */
export function applies(requires: readonly FactName[] | undefined): boolean {
  return meets(requires, machineFacts());
}
