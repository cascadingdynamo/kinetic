const MAX_DEPTH = 8;

/** Makes any value JSON-safe: BigInt/functions/symbols become strings, cycles become "[Circular]". Never throws. */
export function sanitize(value: unknown, ancestors: object[] = [], depth = 0): unknown {
  try {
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
        if (value instanceof Error) return { name: value.name, message: value.message };
        if (value instanceof Date)
          return Number.isNaN(value.getTime()) ? null : value.toISOString();
        const next = [...ancestors, value];
        if (value instanceof Map) {
          return sanitize(
            Object.fromEntries([...value].map(([k, v]) => [String(k), v])),
            next,
            depth + 1,
          );
        }
        if (value instanceof Set) return sanitize([...value], next, depth + 1);
        const toJSON = (value as { toJSON?: unknown }).toJSON;
        if (typeof toJSON === "function") {
          const json: unknown = toJSON.call(value);
          return json === value ? "[Circular]" : sanitize(json, next, depth + 1);
        }
        if (Array.isArray(value)) return value.map((v) => sanitize(v, next, depth + 1) ?? null);
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(value)) {
          const v = sanitize((value as Record<string, unknown>)[k], next, depth + 1);
          if (v !== undefined) out[k] = v;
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
