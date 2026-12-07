/**
 * The History panel's rows (`ui/panels/history/history-view.ts`, Task 23 Part 2): one timeline of
 * both tracks, newest first; each row's source (icon kind and name, agent names from `agentOf`),
 * its name, its clock time, and the rows held in place while the pointer or the keyboard is in the
 * list (arrivals and removals wait until it leaves).
 */
import { describe, expect, it } from "vitest";
import type { Entry } from "../../src/ui/history.js";
import {
  entryName,
  type HistoryRow,
  heldRows,
  historyRows,
  rowTime,
  sourceName,
  sourceOf,
  timeChars,
} from "../../src/ui/panels/history/history-view.js";

let nextId = 1;
function entry(over: Partial<Entry> & Pick<Entry, "by" | "seq">): Entry {
  return {
    id: nextId++,
    calls: [{ type: "setProp", payload: { clip: "c1", path: ["transform", "opacity"] } }],
    inverse: [],
    track: over.by === "outside" || over.by.startsWith("agent:") ? "others" : "you",
    target: "project",
    touched: [],
    at: Date.UTC(2026, 11, 6, 12, 4),
    pos: [over.seq, 0],
    ...over,
  };
}

describe("entry names say which value (copy round, release 3)", () => {
  const named = (...calls: { type: string; payload: unknown }[]) =>
    entryName(entry({ by: "you", seq: 1, calls }));
  it("names the value a change set, keyed or animated", () => {
    expect(named({ type: "setProp", payload: { path: ["props", "fill"] } })).toBe("Change fill");
    expect(named({ type: "setProp", payload: { path: ["transform", "x"] } })).toBe(
      "Change X Position",
    );
    expect(
      named({ type: "setProp", payload: { path: ["modifiers", "shadow", "props", "blur"] } }),
    ).toBe("Change blur of shadow");
    expect(named({ type: "setKeyframe", payload: { path: ["transform", "opacity"] } })).toBe(
      "Change Opacity Keyframe",
    );
    expect(named({ type: "removeKeyframe", payload: { path: ["props", "size"] } })).toBe(
      "Remove size Keyframe",
    );
    expect(named({ type: "setAnimated", payload: { path: ["transform", "scale"] } })).toBe(
      "Change Scale Animation",
    );
  });

  it("counts the values when one step set several, and says on or off for a modifier", () => {
    expect(
      named(
        { type: "setProp", payload: { path: ["transform", "x"] } },
        { type: "setProp", payload: { path: ["transform", "y"] } },
      ),
    ).toBe("Change 2 Values");
    expect(
      named({ type: "setModifierEnabled", payload: { modifier: "shadow", enabled: false } }),
    ).toBe("Turn shadow Off");
    expect(
      named({ type: "setModifierEnabled", payload: { modifier: "glow", enabled: true } }),
    ).toBe("Turn glow On");
  });
});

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
    expect(entryName(entry({ by: "you", seq: 1 }))).toBe("Change Opacity");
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
    ).toBe("2 Changes");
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

describe("rowTime and timeChars", () => {
  it("writes the hour without a leading zero, and reserves the widest time of the format", () => {
    const nine = new Date(2026, 11, 6, 9, 5).getTime();
    expect(rowTime(nine)).toMatch(/^9:05\sAM$/);
    // "12:59 PM": the widest a time of this format gets
    expect(timeChars()).toBe(8);
  });
});

describe("heldRows", () => {
  const row = (id: number, done = true): HistoryRow => ({
    id,
    track: "you",
    source: "you",
    sourceName: "You" as never,
    name: `Change ${id}` as never,
    at: 0,
    done,
  });
  it("keeps the shown rows in their places: an arrival waits, a removed row stays, not a control", () => {
    const shown = [row(3), row(2, false), row(1)];
    // an agent's change arrived (4) and a new change of yours dropped your undone row (2)
    const live = [row(4), row(3), row(1, false)];
    expect(heldRows(shown, live)).toEqual([row(3), row(2, false), row(1, false)]);
  });
  it("a removed row that was done shows undone: there is nothing to choose any more", () => {
    expect(heldRows([row(2), row(1)], [row(1)])).toEqual([row(2, false), row(1)]);
  });
});
