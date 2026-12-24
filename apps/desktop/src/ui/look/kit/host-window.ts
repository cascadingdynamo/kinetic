/**
 * The window an element is in (ADR 0016). One page draws every window: Settings, a popped-out
 * panel and the clean preview are documents of other windows, rendered by the main window's page.
 * So the page's own `window` and `document` are the main window's, and a helper that uses them
 * for an element shown elsewhere goes wrong there: a tooltip portalled into main's body, a menu
 * that hears clicks in main only, a measurement against main's size, an observer or frame loop
 * serviced by main's frames (which stop while main is minimised). And `x instanceof HTMLElement`
 * is false for a node made in another window's document (its prototypes are that window's), so
 * kinds of node are told by the node itself: `isNode`, `isElement`, `isHTMLElement`.
 *
 * Instead, ask the element: `hostWindow(el)` and `hostDocument(el)`, and in a component with no
 * element at hand `useHostWindow()` / `useHostDocument()` (the window `WindowFrame` provides; the
 * main window elsewhere). A guard (scripts/test/no-main-document.test.ts) finds a bare `document.`,
 * `window.`, `requestAnimationFrame(`, `getComputedStyle(`, `new ResizeObserver(` and their kin
 * in UI code. Observers are made from the element's own window, so its frames service them:
 * `new (hostWindow(el).ResizeObserver)(cb)`.
 */
import { createContext, useContext } from "react";

const ELEMENT_NODE = 1;
const DOCUMENT_NODE = 9;
const XHTML = "http://www.w3.org/1999/xhtml";

/** A window with its own globals (its `ResizeObserver`, its `HTMLElement`): every window is one. */
export type HostWindow = Window & typeof globalThis;

/** The page's own window (the main one), where there is one. */
const pageWindow = (): HostWindow => window;

/**
 * The main window, on purpose: for what is the main window's own and never moves (the dock's drag,
 * the app-wide trackers started at load, the main window's key handler). Everything shown in a
 * window asks its element instead (`hostWindow`).
 */
export function mainWindow(): HostWindow {
  return pageWindow();
}
/** The main window's document, on purpose (see `mainWindow`). */
export function mainDocument(): Document {
  return globalThis.document;
}

/** The document `node` is in (a document is its own); the main window's when there is none. */
export function hostDocument(node: Node | null | undefined): Document {
  if (node) {
    if (node.nodeType === DOCUMENT_NODE) return node as Document;
    if (node.ownerDocument) return node.ownerDocument;
  }
  // the page's own (`globalThis`, not `window`: a test without a DOM stands one in)
  return globalThis.document;
}

/**
 * The window `node` is in: its document's view, else (no node, or a document with no window)
 * the main window. A node of a window that has closed answers the main window (its document has
 * no view any more): capture the window when the work starts and keep it, never ask again at
 * cleanup, or a `hostWindow(el).cancelAnimationFrame(id)` there cancels one of main's frames.
 */
export function hostWindow(node: Node | null | undefined): HostWindow {
  return ((node ? hostDocument(node).defaultView : null) as HostWindow | null) ?? pageWindow();
}

/** The window the components below are drawn in (`WindowFrame` provides an extra window's). */
export const hostWindowContext = createContext<Window | null>(null);

/** The window this component is drawn in: the nearest `hostWindowContext`, else the main one. */
export function useHostWindow(): HostWindow {
  return (useContext(hostWindowContext) as HostWindow | null) ?? pageWindow();
}

/** The document this component is drawn in (see `useHostWindow`). */
export function useHostDocument(): Document {
  return useHostWindow().document;
}

/** Whether `el` has the keyboard in the window it is in. */
export function isFocused(el: Element | null): boolean {
  return el !== null && el.ownerDocument.activeElement === el;
}

/** Whether `x` is a DOM node, of any window. */
export function isNode(x: unknown): x is Node {
  return typeof x === "object" && x !== null && typeof (x as Node).nodeType === "number";
}

/** Whether `x` is an element (HTML, SVG or other), of any window. */
export function isElement(x: unknown): x is Element {
  return isNode(x) && x.nodeType === ELEMENT_NODE;
}

/** Whether `x` is an HTML element, of any window (what `instanceof HTMLElement` means in one). */
export function isHTMLElement(x: unknown): x is HTMLElement {
  return isElement(x) && x.namespaceURI === XHTML;
}
