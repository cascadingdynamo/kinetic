/**
 * SPIKE (#120), throwaway: one page, many windows. Opens a same-origin child window, mounts a
 * React root into it, moves a live React root (state, input, bitmaprenderer canvas) across, and
 * reports what it saw through `window.__kineticSpike` (test hooks only). Never merged.
 */
import { createElement, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { exposeForTests } from "../ui/test-hooks.js";

let mounts = 0;

function Counter({ id }: { id: string }) {
  const [n, setN] = useState(0);
  const [text, setText] = useState("");
  useEffect(() => {
    mounts++;
  }, []);
  return createElement(
    "div",
    { id: `spike-${id}`, style: { padding: 8, background: "#202020" } },
    createElement(
      "button",
      {
        id: `spike-${id}-btn`,
        type: "button",
        style: { width: 120, height: 40 },
        onClick: () => setN((x) => x + 1),
      },
      "+",
    ),
    createElement("span", { id: `spike-${id}-count` }, String(n)),
    createElement("input", {
      id: `spike-${id}-input`,
      value: text,
      onChange: (e: { target: { value: string } }) => setText(e.target.value),
    }),
    createElement("span", { id: `spike-${id}-text` }, text),
    createElement("canvas", {
      id: `spike-${id}-canvas`,
      width: 64,
      height: 64,
      style: { display: "block", width: 64, height: 64 },
    }),
  );
}

const children = new Map<string, Window>();
let live: { el: HTMLElement; root: Root } | undefined;

const until = async (ok: () => boolean, ms = 10_000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
};

async function paint(canvas: HTMLCanvasElement, rgb: [number, number, number]): Promise<boolean> {
  const ctx = canvas.getContext("bitmaprenderer");
  if (!ctx) return false;
  const data = new ImageData(64, 64);
  for (let i = 0; i < data.data.length; i += 4) {
    data.data[i] = rgb[0];
    data.data[i + 1] = rgb[1];
    data.data[i + 2] = rgb[2];
    data.data[i + 3] = 255;
  }
  ctx.transferFromImageBitmap(await createImageBitmap(data));
  return true;
}

const rectOf = (el: Element | null) => {
  const r = el?.getBoundingClientRect();
  return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
};

const spike = {
  async open(frameName: string) {
    const key = frameName.split(";")[0] ?? frameName;
    let w: Window | null = null;
    let threw: string | null = null;
    try {
      w = window.open(`kinetic-ui://app/window.html#${key}`, frameName);
    } catch (e) {
      threw = String(e);
    }
    if (!w) return { ok: false, threw };
    const loaded = await until(() => {
      try {
        return w.location.href.includes("window.html") && w.document.readyState === "complete";
      } catch {
        return false;
      }
    });
    if (!loaded) return { ok: false, loaded, href: (() => w.location.href)() };
    children.set(key, w);
    const doc = w.document;
    const link = doc.createElement("link");
    link.rel = "stylesheet";
    link.href = "kinetic-ui://app/ui.css";
    doc.head.append(link);
    await until(() => doc.styleSheets.length > 0, 5000);
    const host = doc.createElement("div");
    doc.body.append(host);
    const root = createRoot(host);
    flushSync(() => root.render(createElement(Counter, { id: `${key}-own` })));
    (doc.getElementById(`spike-${key}-own-btn`) as HTMLButtonElement | null)?.click();
    await new Promise((r) => setTimeout(r, 50));
    return {
      ok: true,
      href: w.location.href,
      sameOrigin: w.location.origin === window.location.origin,
      opener: w.opener === window,
      childKinetic: typeof (w as unknown as { kinetic?: unknown }).kinetic,
      childHasSpike: typeof (w as unknown as { __kineticSpike?: unknown }).__kineticSpike,
      styleSheets: doc.styleSheets.length,
      ownCount: doc.getElementById(`spike-${key}-own-count`)?.textContent ?? null,
      ownRendered: host.textContent?.includes("+") ?? false,
      csp: (() => {
        try {
          const s = doc.createElement("script");
          s.textContent = "window.__inline = 1";
          doc.head.append(s);
          return (w as unknown as { __inline?: number }).__inline === 1 ? "inline ran" : "blocked";
        } catch (e) {
          return String(e);
        }
      })(),
    };
  },

  /** Mounts a live root in the main document and gives it state, text and a red canvas. */
  async prepareLive() {
    const el = document.createElement("div");
    el.id = "spike-live-host";
    document.body.append(el);
    const root = createRoot(el);
    flushSync(() => root.render(createElement(Counter, { id: "live" })));
    live = { el, root };
    const btn = document.getElementById("spike-live-btn") as HTMLButtonElement;
    for (let i = 0; i < 3; i++) btn.click();
    const input = document.getElementById("spike-live-input") as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(input, "abc");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const painted = await paint(
      document.getElementById("spike-live-canvas") as HTMLCanvasElement,
      [255, 0, 0],
    );
    await new Promise((r) => setTimeout(r, 50));
    return {
      count: document.getElementById("spike-live-count")?.textContent,
      text: document.getElementById("spike-live-text")?.textContent,
      painted,
      mounts,
    };
  },

  /** Moves the live root's element into the child with adoptNode + append. */
  async moveLive(key: string) {
    const w = children.get(key);
    if (!w || !live) return { ok: false };
    const mountsBefore = mounts;
    live.el.style.cssText = "position:fixed;left:0;top:0;z-index:10";
    const adopted = w.document.adoptNode(live.el);
    w.document.body.prepend(adopted);
    await new Promise((r) => setTimeout(r, 100));
    const doc = w.document;
    const btn = doc.getElementById("spike-live-btn") as HTMLButtonElement | null;
    btn?.click(); // a synthetic click in the child document
    await new Promise((r) => setTimeout(r, 50));
    const input = doc.getElementById("spike-live-input") as HTMLInputElement | null;
    input?.focus();
    return {
      ok: true,
      ownerIsChild: live.el.ownerDocument === doc,
      inMainStill: document.getElementById("spike-live-host") !== null,
      count: doc.getElementById("spike-live-count")?.textContent ?? null,
      text: doc.getElementById("spike-live-text")?.textContent ?? null,
      remounted: mounts !== mountsBefore,
      inputValue: input?.value ?? null,
      focusInChild: doc.activeElement === input,
      mainActive: document.activeElement?.id ?? document.activeElement?.tagName ?? null,
      btnRect: rectOf(btn),
      inputRect: rectOf(input),
      canvasRect: rectOf(doc.getElementById("spike-live-canvas")),
      canvasCtxSame:
        (doc.getElementById("spike-live-canvas") as HTMLCanvasElement | null)?.getContext(
          "bitmaprenderer",
        ) !== null,
    };
  },

  /** State after real (trusted) input sent to the child by main. */
  readLive(key: string) {
    const doc = children.get(key)?.document;
    const input = doc?.getElementById("spike-live-input") as HTMLInputElement | null;
    return {
      count: doc?.getElementById("spike-live-count")?.textContent ?? null,
      text: doc?.getElementById("spike-live-text")?.textContent ?? null,
      inputValue: input?.value ?? null,
      focusInChild: doc?.activeElement === input,
      childHasFocus: doc?.hasFocus() ?? null,
      remounts: mounts,
    };
  },

  focusLiveInput(key: string) {
    const doc = children.get(key)?.document;
    (doc?.getElementById("spike-live-input") as HTMLInputElement | null)?.focus();
    return doc?.activeElement?.id ?? null;
  },

  /** Paints the moved canvas green, after the move. */
  async repaint() {
    if (!live) return false;
    const c = live.el.querySelector("canvas");
    return c ? await paint(c, [0, 255, 0]) : false;
  },

  /** Animation frames in the child and in main over `ms` (timed by the child's clock). */
  async frames(key: string, ms = 1000) {
    const w = children.get(key);
    if (!w) return null;
    let child = 0;
    let main = 0;
    let on = true;
    const tickChild = () => {
      child++;
      if (on) w.requestAnimationFrame(tickChild);
    };
    const tickMain = () => {
      main++;
      if (on) window.requestAnimationFrame(tickMain);
    };
    w.requestAnimationFrame(tickChild);
    window.requestAnimationFrame(tickMain);
    await new Promise((r) => w.setTimeout(r, ms));
    on = false;
    return {
      child,
      main,
      childHidden: w.document.visibilityState,
      mainHidden: document.visibilityState,
    };
  },

  /** Is each child still reachable from this page (after a reload: a new page knows none). */
  known() {
    return [...children.keys()].map((k) => ({ k, closed: children.get(k)?.closed ?? null }));
  },

  close(key: string) {
    children.get(key)?.close();
    children.delete(key);
  },
};

export function installSpikeWindow(): void {
  exposeForTests("__kineticSpike", spike);
}
