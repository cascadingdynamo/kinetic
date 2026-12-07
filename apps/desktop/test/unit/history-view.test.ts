/**
 * The History panel's rows (`ui/panels/history/history-view.ts`, Task 23 Part 2): one timeline of
 * both tracks, newest first; each row's source (icon kind and name, agent names from `agentOf`),
 * its name, its clock time, and the rows held in place while the pointer or the keyboard is in the
 * list (arrivals and removals wait until it leaves).
 */
import { describe, expect, it } from "vitest";
import type { Entry } from "../../src/ui/history.js";
import { touchedName } from "../../src/ui/history-names.js";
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
    expect(
      named({ type: "setAnimated", payload: { path: ["transform", "scale"], animated: true } }),
    ).toBe("Animate Scale");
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

/** A project with a Caption "Title" carrying a Shadow (s1) and a Blur (b1), and an unnamed Rect. */
const NAMED_DOC = {
  settings: { width: 1920, height: 1080 },
  tracks: [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        {
          id: "c1",
          name: "Title",
          component: "Caption",
          props: {},
          modifiers: [
            { id: "s1", type: "Shadow", props: {} },
            { id: "b1", type: "Blur", props: {} },
          ],
        },
        { id: "c2", component: "Rect", props: {} },
        { id: "c3", component: "Mystery", props: {} },
      ],
    },
  ],
};

describe("entry names use titles, never keys or ids (copy round, fix 1: I1, M1, M2)", () => {
  const names = { doc: NAMED_DOC };
  const named = (...calls: { type: string; payload: unknown }[]) =>
    entryName(entry({ by: "you", seq: 1, calls }), names);
  it("names a component prop by the title its component declares", () => {
    expect(named({ type: "setProp", payload: { clip: "c1", path: ["props", "y"] } })).toBe(
      "Change Offset Y",
    );
    expect(named({ type: "setProp", payload: { clip: "c1", path: ["props", "boxColor"] } })).toBe(
      "Change Box Color",
    );
    expect(named({ type: "setProp", payload: { clip: "c2", path: ["props", "w"] } })).toBe(
      "Change Width",
    );
    // a component Kinetic doesn't know: its key is all there is
    expect(named({ type: "setProp", payload: { clip: "c3", path: ["props", "glow"] } })).toBe(
      "Change glow",
    );
  });

  it("names a modifier by its type, and its prop by the prop's title", () => {
    expect(
      named({
        type: "setProp",
        payload: { clip: "c1", path: ["modifiers", "s1", "props", "blur"] },
      }),
    ).toBe("Change Blur of Shadow");
    expect(
      named({
        type: "setProp",
        payload: { clip: "c1", path: ["modifiers", "b1", "props", "radius"] },
      }),
    ).toBe("Change Radius of Blur");
    expect(
      named({
        type: "setModifierEnabled",
        payload: { clip: "c1", modifier: "s1", enabled: false },
      }),
    ).toBe("Turn Shadow Off");
    expect(
      named({ type: "setModifierEnabled", payload: { clip: "c1", modifier: "b1", enabled: true } }),
    ).toBe("Turn Blur On");
  });

  it("says which way an animation went, and counts merged keyframes", () => {
    const scale = { clip: "c1", path: ["transform", "scale"] };
    expect(named({ type: "setAnimated", payload: { ...scale, animated: true } })).toBe(
      "Animate Scale",
    );
    expect(named({ type: "setAnimated", payload: { ...scale, animated: false } })).toBe(
      "Stop Animating Scale",
    );
    const key = (k: string) => ({ type: "removeKeyframe", payload: { ...scale, key: k } });
    expect(named(key("a"), key("b"), key("c"))).toBe("Remove 3 Scale Keyframes");
    const set = (k: string) => ({ type: "setKeyframe", payload: { ...scale, key: k } });
    expect(named(set("a"), set("b"))).toBe("Change 2 Scale Keyframes");
  });

  it("touched values name the clip, the modifier by type and a setting by its title", () => {
    const settingTitle = (id: string) =>
      id === "kinetic.preview.safeZones" ? "Safe Zones" : undefined;
    const src = { doc: NAMED_DOC, settingTitle };
    expect(touchedName({ clip: "c1", path: ["modifiers", "s1"] }, src)).toBe("Shadow of “Title”");
    expect(touchedName({ path: ["prefs", "kinetic.preview.safeZones"] }, src)).toBe(
      "Project Setting “Safe Zones”",
    );
    // an id no installed extension declares: the id is all there is
    expect(touchedName({ path: ["prefs", "gone.thing"] }, src)).toBe(
      "Project Setting “gone.thing”",
    );
  });
});

describe("an agent's change from kinetic apply (no calls) is named by what it touched (fix 1: C1)", () => {
  const saved = (touched: Entry["touched"], by: Entry["by"] = "agent:Claude") =>
    entryName(entry({ by, seq: 1, calls: [], saved: true, touched }), { doc: NAMED_DOC });
  it("one value: Change and the value", () => {
    expect(saved([{ clip: "c1", path: ["transform", "opacity"] }])).toBe("Change Opacity");
    expect(saved([{ clip: "c1", path: ["props", "y"] }], "agent:kinetic apply")).toBe(
      "Change Offset Y",
    );
    expect(saved([{ clip: "c1", path: ["from"] }])).toBe("Change Timing of Title");
    expect(saved([{ path: ["settings", "fps"] }])).toBe("Change Video Settings");
  });

  it("several values of one clip: the clip; else how many", () => {
    expect(
      saved([
        { clip: "c1", path: ["transform", "opacity"] },
        { clip: "c1", path: ["transform", "scale"] },
      ]),
    ).toBe("Change Clip Title");
    expect(
      saved([
        { clip: "c1", path: ["transform", "opacity"] },
        { clip: "c2", path: ["transform", "opacity"] },
      ]),
    ).toBe("2 Changes");
  });

  it("the agent's own words still come first", () => {
    expect(
      entryName(
        entry({
          by: "agent:Claude",
          seq: 1,
          calls: [],
          title: "Fade the title",
          touched: [{ clip: "c1", path: ["transform", "opacity"] }],
        }),
        { doc: NAMED_DOC },
      ),
    ).toBe("Fade the title");
  });
});

/** NAMED_DOC after the Title clip (c1) was removed. */
const WITHOUT_TITLE = {
  ...NAMED_DOC,
  tracks: [{ ...NAMED_DOC.tracks[0], clips: NAMED_DOC.tracks[0]?.clips.slice(1) }],
};
/** What removing (or adding) c1 touches: the whole clip and its place in the track. */
const C1_WHOLE: Entry["touched"] = [
  { clip: "c1", path: [] },
  { path: ["tracks", "t1", "clips", "c1"] },
];

describe("names come from the document before the change (re-review N1)", () => {
  it("a removed clip's earlier rows keep their titles", () => {
    const e = (calls: Entry["calls"]) => entry({ by: "you", seq: 1, calls, before: NAMED_DOC });
    const now = { doc: WITHOUT_TITLE };
    expect(
      entryName(e([{ type: "setProp", payload: { clip: "c1", path: ["props", "y"] } }]), now),
    ).toBe("Change Offset Y");
    expect(
      entryName(
        e([
          { type: "setModifierEnabled", payload: { clip: "c1", modifier: "s1", enabled: false } },
        ]),
        now,
      ),
    ).toBe("Turn Shadow Off");
  });

  it("an agent's save that removed a clip is Remove Clip, by its name; one that added one, Add Clip", () => {
    const save = (before: unknown, doc: unknown) =>
      entryName(
        entry({ by: "agent:Claude", seq: 1, calls: [], saved: true, touched: C1_WHOLE, before }),
        { doc },
      );
    expect(save(NAMED_DOC, WITHOUT_TITLE)).toBe("Remove Clip Title");
    expect(save(WITHOUT_TITLE, NAMED_DOC)).toBe("Add Clip Title");
  });

  it("entry names never hold quotes: the sentences around them quote them", () => {
    const saved = (touched: Entry["touched"]) =>
      entryName(
        entry({ by: "agent:Claude", seq: 1, calls: [], saved: true, touched, before: NAMED_DOC }),
        { doc: NAMED_DOC },
      );
    const names = [
      saved([{ clip: "c1", path: ["from"] }]),
      saved([{ clip: "c1", path: ["#place"] }]),
      saved([{ clip: "c1", path: ["name"] }]),
      saved([{ path: ["tracks", "t1", "name"] }]),
      saved([{ path: ["prefs", "kinetic.preview.safeZones"] }]),
      saved([
        { clip: "c1", path: ["transform", "opacity"] },
        { clip: "c1", path: ["transform", "scale"] },
      ]),
      saved(C1_WHOLE),
    ];
    expect(names).toEqual([
      "Change Timing of Title",
      "Change Track of Title",
      "Change Clip Title",
      "Change Track Main",
      "Change Project Setting kinetic.preview.safeZones",
      "Change Clip Title",
      "Remove Clip Title",
    ]);
    for (const name of names) expect(name).not.toMatch(/[“”"]/);
  });
});

describe("another program's save is named by what it touched (re-review N3)", () => {
  const outside = (touched: Entry["touched"]) =>
    entryName(entry({ by: "outside", seq: 1, calls: [], saved: true, touched }), {
      doc: NAMED_DOC,
    });
  it("names the values like an agent's save", () => {
    expect(outside([{ clip: "c1", path: ["transform", "opacity"] }])).toBe("Change Opacity");
    expect(outside([{ path: ["settings", "fps"] }])).toBe("Change Video Settings");
  });
  it("is Saved Outside Kinetic only when it touched nothing or the whole file", () => {
    expect(outside([])).toBe("Saved Outside Kinetic");
    expect(outside([{ path: [] }])).toBe("Saved Outside Kinetic");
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

  it("is an extension's label by its kept English once its strings are gone (historyLabel)", () => {
    const gone = "ext-gone.action.tidy" as NonNullable<Entry["label"]>;
    expect(entryName(entry({ by: "you", seq: 1, label: gone, labelText: "Tidy Captions" }))).toBe(
      "Tidy Captions",
    );
  });

  it("is a running extension's label in the language shown, through the source's keyText", () => {
    const key = "ext-on.action.tidy" as NonNullable<Entry["label"]>;
    const keyText = (k: string) => (k === key ? "Untertitel aufräumen" : undefined);
    expect(
      entryName(entry({ by: "you", seq: 1, label: key, labelText: "Tidy Captions" }), { keyText }),
    ).toBe("Untertitel aufräumen");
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
    // nothing touched and no words: nothing to name it by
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
