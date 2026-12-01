export class ImpureCallError extends Error {
  constructor(readonly callName: string) {
    super(`${callName} is not allowed in draw(); use time.random(seed) / time.frame`);
    this.name = "ImpureCallError";
  }
}

type Bag = Record<string, unknown>;
const G = globalThis as unknown as Bag;

const blocked = (name: string) =>
  // A plain function so `new` also reaches the throw.
  function blockedCall(): never {
    throw new ImpureCallError(name);
  };

const OriginalDate = globalThis.Date;
class SandboxDate extends OriginalDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) throw new ImpureCallError("new Date()");
    super(...(args as [number]));
  }
  static override now(): never {
    throw new ImpureCallError("Date.now");
  }
}

interface Patch {
  target: Bag;
  key: string;
  original: PropertyDescriptor | undefined;
  replacement: unknown;
}

// Original descriptors are captured once, at module load.
const specs: Array<[Bag | undefined, string, string, unknown?]> = [
  [Math as unknown as Bag, "random", "Math.random"],
  [G, "Date", "Date", SandboxDate],
  [G.performance as Bag | undefined, "now", "performance.now"],
  [G, "setTimeout", "setTimeout"],
  [G, "setInterval", "setInterval"],
  [G, "requestAnimationFrame", "requestAnimationFrame"],
  [G, "fetch", "fetch"],
  [G, "XMLHttpRequest", "XMLHttpRequest"],
  [G, "WebSocket", "WebSocket"],
  [G, "importScripts", "importScripts"],
];
const patches: Patch[] = [];
for (const [target, key, name, replacement] of specs) {
  if (!target) continue;
  patches.push({
    target,
    key,
    original: Object.getOwnPropertyDescriptor(target, key),
    replacement: replacement ?? blocked(name),
  });
}

let depth = 0;

function install(): void {
  for (const { target, key, original, replacement } of patches) {
    Object.defineProperty(target, key, {
      value: replacement,
      writable: true,
      configurable: true,
      enumerable: original?.enumerable ?? false,
    });
  }
}

function uninstall(): void {
  for (const { target, key, original } of patches) {
    if (original) Object.defineProperty(target, key, original);
    else delete target[key];
  }
}

/** Runs `fn` with nondeterministic/impure globals replaced by throwing stubs. Re-entrant. */
export function withSandbox<T>(fn: () => T): T {
  if (depth === 0) install();
  depth++;
  try {
    return fn();
  } finally {
    depth--;
    if (depth === 0) uninstall();
  }
}
