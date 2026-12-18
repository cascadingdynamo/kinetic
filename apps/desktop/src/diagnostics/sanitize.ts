const MAX_DEPTH = 8;

/**
 * About how many bytes one sanitized value may hold once written: each member counts 1, each
 * string its length. A worker can post a value built from shared references (#78), a few hundred
 * bytes that stand for billions once walked, so the walk stops here.
 */
export const SANITIZE_BUDGET = 64 * 1024;

/**
 * Makes any value JSON-safe: BigInt/functions/symbols become strings, cycles become "[Circular]",
 * binary data (a typed array, DataView or ArrayBuffer) its kind and size, an Error its name and
 * message (cut to the budget left), and whatever is past the budget (`SANITIZE_BUDGET`, shared by
 * the whole walk) "[Too large]".
 * Never throws.
 */
export function sanitize(value: unknown): unknown {
  return clean(value, [], 0, { left: SANITIZE_BUDGET });
}

/** What is left of `SANITIZE_BUDGET` in one walk. */
interface Budget {
  left: number;
}

function clean(value: unknown, ancestors: object[], depth: number, budget: Budget): unknown {
  try {
    if (budget.left <= 0) return "[Too large]";
    budget.left -= typeof value === "string" ? value.length + 1 : 1;
    if (budget.left < 0) return "[Too large]";
    switch (typeof value) {
      case "bigint":
        return value.toString();
      case "function":
        return `[Function ${value.name || "anonymous"}]`;
      case "symbol":
        return value.toString();
      case "undefined":
        return undefined;
      case "object": {
        if (value === null) return null;
        if (ancestors.includes(value)) return "[Circular]";
        if (depth >= MAX_DEPTH) return "[Too deep]";
        if (value instanceof Error) {
          // its text counts as a string's would, cut to what is left: one Error shared many times
          // over IPC stands for its message as many times (#78)
          const keep = (t: unknown): string => {
            const kept = String(t).slice(0, Math.max(0, budget.left));
            budget.left -= kept.length + 1;
            return kept;
          };
          return { name: keep(value.name), message: keep(value.message) };
        }
        if (value instanceof Date)
          return Number.isNaN(value.getTime()) ? null : value.toISOString();
        if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
          // its kind and size, never its items: a typed array's keys don't exist until enumerated (#78)
          return `[${Object.prototype.toString.call(value).slice(8, -1)}: ${value.byteLength} bytes]`;
        }
        const next = [...ancestors, value];
        if (value instanceof Map) {
          return clean(
            Object.fromEntries([...value].map(([k, v]) => [String(k), v])),
            next,
            depth + 1,
            budget,
          );
        }
        if (value instanceof Set) return clean([...value], next, depth + 1, budget);
        const toJSON = (value as { toJSON?: unknown }).toJSON;
        if (typeof toJSON === "function") {
          const json: unknown = toJSON.call(value);
          return json === value ? "[Circular]" : clean(json, next, depth + 1, budget);
        }
        // past the budget a list or object ends with one "[Too large]", not one per member
        if (Array.isArray(value)) {
          const list: unknown[] = [];
          for (const v of value) {
            const x = clean(v, next, depth + 1, budget) ?? null;
            list.push(x);
            if (budget.left <= 0) break;
          }
          return list;
        }
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(value)) {
          budget.left -= k.length;
          const v = clean((value as Record<string, unknown>)[k], next, depth + 1, budget);
          if (v !== undefined) out[k] = v;
          if (budget.left <= 0) break;
        }
        return out;
      }
      default:
        return value;
    }
  } catch {
    return "[unserializable]";
  }
}

export function sanitizeRecord(
  r: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (r === undefined) return undefined;
  const s = sanitize(r);
  return s !== null && typeof s === "object" && !Array.isArray(s)
    ? (s as Record<string, unknown>)
    : { value: "[unserializable]" };
}
