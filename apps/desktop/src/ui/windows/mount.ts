/**
 * Puts a window kind into an opened window (ADR 0016): once its empty page has loaded, the child
 * document gets the main document's stylesheets, its `lang`, `dir` and theme (`data-*`)
 * attributes, all kept in step while the window is open, and the window's title (in the current
 * language); then a React root
 * in it renders the kind inside a `WindowFrame`. Interface Size needs nothing here: zoom is per
 * origin, so every window follows the main one's (ADR 0016, answer 4).
 */

import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { subscribeLocale } from "../../shared/strings/index.js";
import { settleIn } from "../settled.js";
import type { MountRequest } from "./open.js";
import { WindowFrame } from "./WindowFrame.js";

/** How long a window's page may take to load before its open fails. */
export const WINDOW_LOAD_MS = 15_000;
/** How often a loading window is checked for having closed (it then sends no load event). */
const CLOSED_CHECK_MS = 100;

/** The main document's `<html>` attributes every window carries: language, direction, theme. */
const mirrored = (name: string) => name === "lang" || name === "dir" || name.startsWith("data-");

/** Resolves once `win` shows the window page, loaded; rejects if it closes or takes too long. */
export function whenLoaded(win: Window, ms = WINDOW_LOAD_MS): Promise<void> {
  const loaded = () => {
    try {
      return win.location.pathname === "/window.html" && win.document.readyState === "complete";
    } catch {
      return false;
    }
  };
  if (loaded()) return Promise.resolve();
  const host = window;
  return new Promise<void>((resolve, reject) => {
    const done = (error?: Error) => {
      host.clearInterval(check);
      host.clearTimeout(bound);
      win.removeEventListener("load", onLoad);
      if (error) reject(error);
      else resolve();
    };
    const onLoad = () => {
      if (loaded()) done();
    };
    const poll = () => {
      if (win.closed) done(new Error(`${win.name}: the window closed before its page loaded`));
      else if (loaded()) done();
    };
    const check = host.setInterval(poll, CLOSED_CHECK_MS);
    const bound = host.setTimeout(
      () => done(new Error(`${win.name}: its page did not load in ${ms} ms`)),
      ms,
    );
    win.addEventListener("load", onLoad);
  });
}

/**
 * Dresses `child` as `main`: its stylesheets (resolved once they have loaded, so nothing is drawn
 * unstyled; kept in step), its `<html>` attributes (kept in step), and its title (`title()`, read
 * again on each language change). Returns the stop of the keeping.
 */
export async function dressWindow(
  child: Document,
  main: Document,
  title: () => string,
): Promise<() => void> {
  // the title follows the language (R7): read again on every language change
  child.title = title();
  const offTitle = subscribeLocale(() => {
    child.title = title();
  });
  const html = child.documentElement;
  const copy = (name: string) => {
    const v = main.documentElement.getAttribute(name);
    if (v === null) html.removeAttribute(name);
    else html.setAttribute(name, v);
  };
  for (const a of [...html.attributes]) if (mirrored(a.name)) copy(a.name);
  for (const a of [...main.documentElement.attributes]) if (mirrored(a.name)) copy(a.name);
  const keep = new MutationObserver((records) => {
    for (const r of records)
      if (r.attributeName && mirrored(r.attributeName)) copy(r.attributeName);
  });
  keep.observe(main.documentElement, { attributes: true });
  // The stylesheets, kept in step with main's (R6): a sheet main adds later (a lazily loaded
  // part, a hot reload) is added here, one it drops goes, and a sheet whose text or address
  // changes is copied again.
  const SHEETS = 'link[rel~="stylesheet"], style';
  const copies = new Map<Node, Element>();
  const sync = (): HTMLLinkElement[] => {
    const now = [...main.head.querySelectorAll(SHEETS)];
    const added: HTMLLinkElement[] = [];
    for (const [orig, clone] of copies)
      if (!now.includes(orig as Element)) {
        clone.remove();
        copies.delete(orig);
      }
    for (const [i, orig] of now.entries()) {
      const had = copies.get(orig);
      if (had && had.outerHTML === orig.outerHTML) continue;
      const clone = child.importNode(orig, true) as Element;
      if (had) had.replaceWith(clone);
      else {
        // at its place in main's order (review M4): before the copy of the next sheet main has
        // after it, so the cascade is the same; else last
        const next = now
          .slice(i + 1)
          .map((o) => copies.get(o))
          .find((c) => c !== undefined);
        if (next) next.before(clone);
        else child.head.append(clone);
      }
      copies.set(orig, clone);
      if (clone.nodeName === "LINK") added.push(clone as HTMLLinkElement);
    }
    return added;
  };
  const loading = sync().map(
    (link) =>
      new Promise<void>((resolve) => {
        link.addEventListener("load", () => resolve(), { once: true });
        // a sheet that fails is drawn without, as in the main window
        link.addEventListener("error", () => resolve(), { once: true });
      }),
  );
  const keepSheets = new MutationObserver(() => void sync());
  keepSheets.observe(main.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  await Promise.all(loading);
  return () => {
    offTitle();
    keep.disconnect();
    keepSheets.disconnect();
  };
}

export async function mountWindow(win: Window, m: MountRequest): Promise<() => void> {
  await whenLoaded(win);
  const doc = win.document;
  const stopDress = await dressWindow(doc, document, () => m.kind.title(m.props));
  const container = doc.createElement("div");
  container.className = "k-window-root";
  doc.body.append(container);
  const root = createRoot(container);
  // the harness's whenSettled waits for this window's animations too
  const unsettle = settleIn(doc);
  root.render(createElement(WindowFrame, { kind: m.kind, windowKey: m.key, props: m.props, win }));
  return () => {
    unsettle();
    stopDress();
    root.unmount();
    container.remove();
  };
}
