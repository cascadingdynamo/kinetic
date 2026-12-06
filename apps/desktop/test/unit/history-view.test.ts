/**
 * The History panel's rows (`ui/panels/history/history-view.ts`, Task 23 Part 2): one timeline of
 * both tracks, newest first; each row's source (icon kind and name, agent names from `agentOf`),
 * its name, and which rows a click on one would undo (its track back to it, as `undoTo` does).
 */
import { describe, expect, it } from "vitest";
import type { Entry } from "../../src/ui/history.js";
import {
  entryName,
  historyRows,
  sourceName,
  sourceOf,
  wouldUndo,
} from "../../src/ui/panels/history/history-view.js";

let nextId = 1;
function entry(over: Partial<Entry> & Pick<Entry, "by" | "seq">): Entry {
  return {
    id: nextId++,
    calls: [{ type: "setProp", payload: {} }],
    inverse: [],
    track: over.by === "outside" || over.by.startsWith("agent:") ? "others" : "you",
    target: "project",
    touched: [],
    at: Date.UTC(2026, 11, 6, 12, 4),
    ...over,
  };
}

describe("sourceOf and sourceName", () => {
  it("tells you, an agent, another program and an extension apart", () => {
    expect(sourceOf("you")).toBe("you");
    expect(sourceOf("agent:Claude")).toBe("agent");
    expect(sourceOf("outside")).toBe("outside");
    expect(sourceOf("extension:align-tools")).toBe("extension");
  });

  it("names the agent and the extension", () => {
    expect(sourceName("you")).toBe("You");
    expect(sourceName("agent:Claude")).toBe("Agent: Claude");
    expect(sourceName("outside")).toBe("Another program");
    expect(sourceName("extension:align-tools")).toBe("Extension: align-tools");
  });
});

describe("entryName", () => {
  it("is an agent's own words first", () => {
    expect(entryName(entry({ by: "agent:Claude", seq: 1, title: "Tidy the intro" }))).toBe(
      "Tidy the intro",
    );
  });

  it("is the entry's label next", () => {
    expect(entryName(entry({ by: "you", seq: 1, label: "command.app.undo" }))).toBe("Undo");
  });

  it("else names what its calls do: one kind by its name, several kinds together", () => {
    expect(entryName(entry({ by: "you", seq: 1 }))).toBe("Change Value");
    expect(
      entryName(
        entry({
          by: "you",
          seq: 1,
          calls: [
            { type: "addClip", payload: {} },
            { type: "addClip", payload: {} },
          ],
        }),
      ),
    ).toBe("Add Clip");
    expect(
      entryName(
        entry({
          by: "you",
          seq: 1,
          calls: [
            { type: "addClip", payload: {} },
            { type: "moveClip", payload: {} },
          ],
        }),
      ),
    ).toBe("Several Changes");
  });

  it("names another program's save, and anything it can't name, plainly", () => {
    expect(entryName(entry({ by: "outside", seq: 1, calls: [] }))).toBe("Saved Outside Kinetic");
    expect(entryName(entry({ by: "agent:Claude", seq: 1, calls: [] }))).toBe("Change");
    expect(
      entryName(entry({ by: "you", seq: 1, calls: [{ type: "restoreValue", payload: {} }] })),
    ).toBe("Change");
  });
});

describe("historyRows", () => {
  it("lists both tracks in one timeline, newest first, undone ones included", () => {
    const a = entry({ by: "you", seq: 1 });
    const b = entry({ by: "agent:Claude", seq: 2 });
    const c = entry({ by: "you", seq: 3, undoneSeq: 4 });
    const rows = historyRows([a, b, c]);
    expect(rows.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect(rows.map((r) => r.done)).toEqual([false, true, true]);
    expect(rows[1]).toMatchObject({
      track: "others",
      source: "agent",
      sourceName: "Agent: Claude",
    });
  });
});

describe("wouldUndo", () => {
  it("is the entry and every later done one on its track, never the other track's", () => {
    const a = entry({ by: "you", seq: 1 });
    const b = entry({ by: "agent:Claude", seq: 2 });
    const c = entry({ by: "you", seq: 3 });
    const d = entry({ by: "you", seq: 5, undoneSeq: 6 });
    const all = [a, b, c, d];
    expect([...wouldUndo(all, a.id)].sort()).toEqual([a.id, c.id].sort());
    expect([...wouldUndo(all, b.id)]).toEqual([b.id]);
  });

  it("is nothing for an undone entry or an unknown id", () => {
    const d = entry({ by: "you", seq: 5, undoneSeq: 6 });
    expect(wouldUndo([d], d.id).size).toBe(0);
    expect(wouldUndo([d], 999).size).toBe(0);
  });
});
