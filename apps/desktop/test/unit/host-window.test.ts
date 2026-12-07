/**
 * host-window.ts: an element asks its own window (ADR 0016). One page draws every window, so the
 * window an element is in is its document's view, not the page's global `window`. Unit tests run
 * without a DOM, so the second window is a stand-in: what `hostWindow` reads is only
 * `ownerDocument.defaultView` (a document's own `defaultView`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hostDocument,
  hostWindow,
  isElement,
  isHTMLElement,
  isNode,
} from "../../src/ui/look/kit/host-window.js";

const DOCUMENT_NODE = 9;
const ELEMENT_NODE = 1;

function fakeWindow(name: string) {
  const win = { name } as unknown as Window & { document: Document };
  const doc = {
    nodeType: DOCUMENT_NODE,
    defaultView: win,
    ownerDocument: null,
  } as unknown as Document;
  win.document = doc;
  return { win, doc };
}

const element = (doc: Document) =>
  ({ nodeType: ELEMENT_NODE, ownerDocument: doc }) as unknown as Element;

describe("hostWindow", () => {
  const main = fakeWindow("main");
  const other = fakeWindow("other");
  afterEach(() => vi.unstubAllGlobals());

  it("is the window of the node's own document", () => {
    vi.stubGlobal("window", main.win);
    expect(hostWindow(element(other.doc))).toBe(other.win);
    expect(hostDocument(element(other.doc))).toBe(other.doc);
    expect(hostWindow(element(main.doc))).toBe(main.win);
  });

  it("of a document is that document's window", () => {
    vi.stubGlobal("window", main.win);
    expect(hostWindow(other.doc)).toBe(other.win);
    expect(hostDocument(other.doc)).toBe(other.doc);
  });

  it("of null, undefined or a node whose document has no window is the main window", () => {
    // in the page, `window` is the global object and its document the global `document`
    vi.stubGlobal("window", main.win);
    vi.stubGlobal("document", main.doc);
    expect(hostWindow(null)).toBe(main.win);
    expect(hostWindow(undefined)).toBe(main.win);
    expect(hostDocument(null)).toBe(main.doc);
    const detached = { nodeType: DOCUMENT_NODE, defaultView: null } as unknown as Document;
    expect(hostWindow(element(detached))).toBe(main.win);
    // a node of a document without a window (made by createHTMLDocument) is still in it
    expect(hostDocument(element(detached))).toBe(detached);
  });
});

describe("isNode, isElement, isHTMLElement: by what a node is, from any window", () => {
  // a node made in another window's document has that window's prototypes, so `instanceof` the
  // main window's classes is false for it; these read the node itself
  const XHTML = "http://www.w3.org/1999/xhtml";
  const div = { nodeType: ELEMENT_NODE, namespaceURI: XHTML, tagName: "DIV" };
  const svg = {
    nodeType: ELEMENT_NODE,
    namespaceURI: "http://www.w3.org/2000/svg",
    tagName: "svg",
  };
  const text = { nodeType: 3 };

  it("tells an HTML element, any element and any node apart", () => {
    expect([isNode(div), isElement(div), isHTMLElement(div)]).toEqual([true, true, true]);
    expect([isNode(svg), isElement(svg), isHTMLElement(svg)]).toEqual([true, true, false]);
    expect([isNode(text), isElement(text), isHTMLElement(text)]).toEqual([true, false, false]);
  });

  it("is false for what is not a node", () => {
    for (const x of [null, undefined, 1, "div", {}, { nodeType: "1" }, window_()])
      expect([isNode(x), isElement(x), isHTMLElement(x)], String(x)).toEqual([false, false, false]);
  });
});

/** A window-like object: it has no nodeType. */
function window_() {
  return { document: {}, addEventListener() {} };
}
