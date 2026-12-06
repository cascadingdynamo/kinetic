/**
 * Puts a window kind into an opened window (ADR 0016): once its empty page has loaded, the child
 * document gets the main document's stylesheets, its `lang`, `dir` and theme (`data-*`)
 * attributes, kept in step while the window is open, and the window's title; then a React root
 * in it renders the kind inside a `WindowFrame`. Interface Size needs nothing here: zoom is per
 * origin, so every window follows the main one's (ADR 0016, answer 4).
 */

import { createElement } from "react";
import { createRoot } from "react-dom/client";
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
 * unstyled), its `<html>` attributes (kept in step), and `title`. Returns the stop of the keeping.
 */
export async function dressWindow(
  child: Document,
  main: Document,
  title: string,
): Promise<() => void> {
  child.title = title;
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
  const sheets = [...main.head.querySelectorAll('link[rel~="stylesheet"], style')].map((n) =>
    child.importNode(n, true),
  );
  const loading = sheets
    .filter((n): n is HTMLLinkElement => n.nodeName === "LINK")
    .map(
      (link) =>
        new Promise<void>((resolve) => {
          link.addEventListener("load", () => resolve(), { once: true });
          // a sheet that fails is drawn without, as in the main window
          link.addEventListener("error", () => resolve(), { once: true });
        }),
    );
  child.head.append(...sheets);
  await Promise.all(loading);
  return () => keep.disconnect();
}

/** The real mount (index.ts): load, dress, render; resolves with the removal. */
export async function mountWindow(win: Window, m: MountRequest): Promise<() => void> {
  await whenLoaded(win);
  const doc = win.document;
  const stopDress = await dressWindow(doc, document, m.kind.title(m.props));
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
