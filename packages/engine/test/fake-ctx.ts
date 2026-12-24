export interface Call {
  op: string;
  args: unknown[];
  /** fillStyle at the time of the call */
  fillStyle: unknown;
}

/** Recording stand-in for OffscreenCanvasRenderingContext2D. Property writes are recorded as `set:<name>`. */
export function fakeCtx(): {
  ctx: OffscreenCanvasRenderingContext2D;
  calls: Call[];
  depth(): number;
  state: Record<string, unknown>;
} {
  const calls: Call[] = [];
  const state: Record<string, unknown> = {
    fillStyle: "#000000",
    globalAlpha: 1,
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    globalCompositeOperation: "source-over",
    filter: "none",
    isContextLost: () => false,
  };
  const stack: Record<string, unknown>[] = [];
  const rec = (op: string, args: unknown[]): void => {
    calls.push({ op, args, fillStyle: state.fillStyle });
  };
  const target: Record<string, unknown> = {
    save: () => {
      stack.push({ ...state });
      rec("save", []);
    },
    restore: () => {
      Object.assign(state, stack.pop());
      rec("restore", []);
    },
    measureText: (t: string) => ({ width: t.length * 10 }),
    createLinearGradient: (...a: number[]) => {
      const g = { stops: [] as unknown[], addColorStop: (...s: unknown[]) => g.stops.push(s) };
      rec("createLinearGradient", a);
      return g;
    },
  };
  for (const op of [
    "translate",
    "rotate",
    "scale",
    "transform",
    "setTransform",
    "fillRect",
    "clearRect",
    "fillText",
    "drawImage",
    "beginPath",
    "roundRect",
    "fill",
  ]) {
    target[op] = (...args: unknown[]) => rec(op, args);
  }
  const ctx = new Proxy(target, {
    get: (t, k: string) => (k in t ? t[k] : state[k]),
    set: (_t, k: string, v) => {
      state[k] = v;
      rec(`set:${k}`, [v]);
      return true;
    },
  });
  return {
    ctx: ctx as unknown as OffscreenCanvasRenderingContext2D,
    calls,
    depth: () => stack.length,
    state,
  };
}
