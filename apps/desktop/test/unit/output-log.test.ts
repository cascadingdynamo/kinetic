import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendOutput,
  clearOutput,
  formatOutput,
  listOutput,
  markOutputSeen,
  OUTPUT_MAX,
  subscribeOutput,
  unseenErrors,
} from "../../src/ui/output/log.js";

const entry = (text: string, level: "info" | "warn" | "error" = "info") => ({
  level,
  source: "Test",
  text,
});

beforeEach(() => clearOutput());

describe("output log", () => {
  it("keeps the newest 1000 entries", () => {
    for (let i = 0; i < OUTPUT_MAX + 5; i++) appendOutput(entry(`line ${i}`));
    const list = listOutput();
    expect(list).toHaveLength(OUTPUT_MAX);
    expect(list[0]?.text).toBe("line 5");
    expect(list.at(-1)?.text).toBe(`line ${OUTPUT_MAX + 4}`);
  });

  it("gives each entry a rising id and a time", () => {
    const a = appendOutput(entry("a"));
    const b = appendOutput(entry("b"));
    expect(b.id).toBeGreaterThan(a.id);
    expect(typeof a.time).toBe("number");
  });

  it("counts unseen errors and markOutputSeen resets them", () => {
    appendOutput(entry("fine"));
    appendOutput(entry("warned", "warn"));
    expect(unseenErrors()).toBe(0);
    appendOutput(entry("bad", "error"));
    appendOutput(entry("worse", "error"));
    expect(unseenErrors()).toBe(2);
    markOutputSeen();
    expect(unseenErrors()).toBe(0);
  });

  it("listOutput returns the same array while nothing changed", () => {
    appendOutput(entry("a"));
    const a = listOutput();
    expect(listOutput()).toBe(a);
    appendOutput(entry("b"));
    expect(listOutput()).not.toBe(a);
  });

  it("clearOutput empties the list and the unseen count, and tells subscribers", () => {
    appendOutput(entry("bad", "error"));
    const l = vi.fn();
    const off = subscribeOutput(l);
    clearOutput();
    off();
    expect(listOutput()).toHaveLength(0);
    expect(unseenErrors()).toBe(0);
    expect(l).toHaveBeenCalled();
  });

  it("formatOutput gives plain text lines with detail indented", () => {
    const e = appendOutput({ ...entry("it broke", "error"), detail: "line1\nline2" });
    const text = formatOutput([e]);
    expect(text).toMatch(/^\d\d:\d\d:\d\d error Test it broke\n {2}line1\n {2}line2$/);
  });
});
