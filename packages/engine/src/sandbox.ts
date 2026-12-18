/*
 * The sandbox guards against ACCIDENTAL impurity in AI-written draw() code; the worker is the real
 * isolation boundary. Known limits: references stashed at module top level before the sandbox starts
 * (e.g. `const now = Date.now`), Intl/toLocale* date formatting of the current time, and any host API
 * not on the banned list.
 */
import { type Sentence, say } from "./quote.js";

let hits = 0;
let lastHit: ImpureCallError | undefined;

/** Number of impure stand-ins invoked so far (lets the renderer see calls the draw swallowed). */
export function impureHits(): number {
  return hits;
}
export function lastImpureError(): ImpureCallError | undefined {
  return lastHit;
}

/** What a clip is told whose draw calls `callName`, which isn't allowed there. */
export const impureCallText = (callName: Sentence): Sentence =>
  say`${callName} is not allowed in draw(); use time.random(seed) / time.frame`;

export class ImpureCallError extends Error {
  constructor(readonly callName: Sentence) {
    super(impureCallText(callName));
    this.name = "ImpureCallError";
    hits++;
    lastHit = this;
  }
}

type Bag = Record<string, unknown>;
const G = globalThis as unknown as Bag;

const blocked = (name: Sentence) =>
  // A plain function so `new` also reaches the throw.
  function blockedCall(): never {
    throw new ImpureCallError(name);
  };

const OriginalDate = globalThis.Date;
// Own prototype object so `new Date(0).constructor` is the stand-in, not the real Date.
const sandboxProto = Object.create(OriginalDate.prototype, {});
const SandboxDate = function SandboxDate(this: unknown, ...args: unknown[]): unknown {
  if (!new.target) throw new ImpureCallError(say`Date()`);
  if (args.length === 0) throw new ImpureCallError(say`new Date()`);
  return Reflect.construct(OriginalDate, args, new.target);
} as unknown as DateConstructor;
Object.defineProperty(sandboxProto, "constructor", {
  value: SandboxDate,
  writable: true,
  configurable: true,
});
Object.defineProperty(SandboxDate, "prototype", { value: sandboxProto });
Object.defineProperty(SandboxDate, "UTC", { value: OriginalDate.UTC.bind(OriginalDate) });
Object.defineProperty(SandboxDate, "parse", { value: OriginalDate.parse.bind(OriginalDate) });
Object.defineProperty(SandboxDate, "now", { value: blocked(say`Date.now`) });
Object.defineProperty(SandboxDate, Symbol.hasInstance, {
  value: (v: unknown) => v instanceof OriginalDate,
});

interface Patch {
  target: Bag;
  key: string;
  original: PropertyDescriptor | undefined;
  replacement: unknown;
}

// Original descriptors are captured once, at module load.
const specs: Array<[Bag | undefined, string, Sentence, unknown?]> = [
  [Math as unknown as Bag, "random", say`Math.random`],
  [G, "Date", say`Date`, SandboxDate],
  [G.performance as Bag | undefined, "now", say`performance.now`],
  [G, "setTimeout", say`setTimeout`],
  [G, "setInterval", say`setInterval`],
  [G, "requestAnimationFrame", say`requestAnimationFrame`],
  [G, "fetch", say`fetch`],
  [G, "XMLHttpRequest", say`XMLHttpRequest`],
  [G, "WebSocket", say`WebSocket`],
  [G, "importScripts", say`importScripts`],
  [G.crypto as Bag | undefined, "getRandomValues", say`crypto.getRandomValues`],
  [G.crypto as Bag | undefined, "randomUUID", say`crypto.randomUUID`],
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
