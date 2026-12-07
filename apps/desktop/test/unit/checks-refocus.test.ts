/**
 * Live Checks moves the keyboard after a Mute or Unmute takes its row out (release prep N1): only
 * while the focus is still the panel's (inside it, on the panel host around it that the shell's
 * fallback focuses, or on the page itself), never from wherever the user went meanwhile.
 */
import { describe, expect, it } from "vitest";
import { focusStillHere } from "../../src/ui/checks/refocus.js";

/** A tiny tree of fake elements: `contains` as the DOM's (itself or a descendant). */
function node(parent?: FakeNode): FakeNode {
  const n: FakeNode = {
    parent,
    contains: (o) => {
      for (let x: FakeNode | undefined = o ?? undefined; x; x = x.parent) if (x === n) return true;
      return false;
    },
  };
  return n;
}
interface FakeNode {
  parent: FakeNode | undefined;
  contains(o: FakeNode | null): boolean;
}

const body = node();
const host = node(body);
const root = node(host);
const row = node(root);
const otherPanel = node(body);
const doc = { body } as unknown as Document;
const here = (active: FakeNode | null) =>
  focusStillHere(root as unknown as Element, active as unknown as Element | null, doc);

describe("focusStillHere", () => {
  it("is true inside the panel, on its host and on the page itself", () => {
    expect(here(row)).toBe(true);
    expect(here(root)).toBe(true);
    expect(here(host)).toBe(true);
    expect(here(body)).toBe(true);
    expect(here(null)).toBe(true);
  });

  it("is false when the user went to another panel meanwhile", () => {
    expect(here(otherPanel)).toBe(false);
    expect(here(node(otherPanel))).toBe(false);
  });
});
