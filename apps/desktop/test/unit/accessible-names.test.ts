import { describe, expect, it } from "vitest";
import { type AXNode, auditNames } from "../helpers/accessible-names.js";

const node = (nodeId: string, role: string, name: string, parentId = "root"): AXNode => ({
  nodeId,
  parentId,
  role: { value: role },
  name: { value: name },
  properties: [{ name: "focusable", value: { value: true } }],
});

describe("Chromium's accessible names", () => {
  it("reports missing names and repeated descriptions, including a shortcut or partial repeat", () => {
    const result = auditNames([
      node("a", "button", " "),
      { ...node("b", "button", "Play"), description: { value: "Play (Space)" } },
      { ...node("c", "radio", "HD"), description: { value: "HD" } },
      { ...node("d", "button", "Zoom: Fit"), description: { value: "Zoom" } },
      { ...node("e", "switch", "Shadow"), description: { value: "Shadow on: enabled" } },
      { ...node("f", "link", "Go"), description: { value: "Goes to the website" } },
    ]);
    expect(result.problems).toEqual([
      expect.stringContaining("unnamed button"),
      expect.stringContaining("Play (Space)"),
      expect.stringContaining("HD"),
      expect.stringContaining("Zoom: Fit"),
      expect.stringContaining("Shadow on: enabled"),
    ]);
  });

  it("uses the nearest group across wrappers, regardless of node order or control role", () => {
    const result = auditNames([
      node("a", "button", "New   Project", "wrap"),
      node("b", "menuitem", "New Project", "same"),
      node("c", "button", "New Project", "nested"),
      node("d", "button", "New Project", "other"),
      { ...node("wrap", "generic", "", "same"), ignored: true },
      { ...node("same", "group", "File"), properties: [] },
      { ...node("nested", "toolbar", "Commands", "same"), properties: [] },
      { ...node("other", "group", "File"), properties: [] },
    ]);
    expect(result.problems).toEqual([expect.stringContaining("New Project")]);
    expect(result.problems[0]).toContain("File");
  });

  it("ignores hidden nodes, the document and static text while keeping keyboard controls", () => {
    const result = auditNames([
      node("root", "RootWebArea", "", ""),
      { ...node("a", "button", ""), ignored: true },
      { ...node("b", "StaticText", "2"), properties: [] },
      { ...node("c", "button", ""), properties: [{ name: "focusable", value: { value: false } }] },
      { ...node("d", "button", "2 errors"), description: { value: "Open Live Checks" } },
    ]);
    expect(result).toEqual({ names: ["2 errors"], problems: [] });
  });
});
