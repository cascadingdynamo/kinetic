/**
 * The History panel's rows (`ui/panels/history/history-view.ts`, Task 23 Part 2): one timeline of
 * both tracks, newest first; each row's source (icon kind and name, agent names from `agentOf`),
 * its name, its clock time, and the rows held in place while the pointer or the keyboard is in the
 * list (arrivals and removals wait until it leaves).
 */
import { describe, expect, it } from "vitest";
import { namesBefore } from "../../src/shared/names-before.js";
import type { Entry } from "../../src/ui/history.js";
import { touchedName, valuesText } from "../../src/ui/history-names.js";
import {
  entryName,
  type HistoryRow,
  heldRows,
  historyKey,
  historyRows,
  rowKey,
  rowLabel,
  rowStruck,
  rowTime,
  rowUndoneLabel,
  sourceName,
  sourceOf,
  tabStop,
  timeChars,
  visibleRows,
} from "../../src/ui/panels/history/history-view.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";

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

describe("markers in the conflict question", () => {
  const doc = {
    settings: { fps: 30 },
    tracks: [],
    markers: [
      { id: "mk_goal", name: "Goal", frame: 212 },
      { id: "mk_1", frame: 45 },
    ],
  };
  const of = (...path: string[]) => ({ path: ["markers", ...path] });

  it("a named one by its name in quotes, one without a name by its time, the list as all", () => {
    expect(touchedName(of("mk_goal"), { doc })).toBe("Marker “Goal”");
    expect(touchedName(of("mk_1", "frame"), { doc })).toBe("Marker at 1.50s");
    expect(touchedName(of("mk_1"), { doc, timeFormat: "timecode" })).toBe("Marker at 00:00:01:15");
    expect(touchedName(of(), { doc })).toBe("Markers");
    expect(valuesText([of(), of("#order")], { doc })).toBe("Markers");
    expect(valuesText([of("mk_goal", "frame"), of("mk_1")], { doc })).toBe(
      "Marker “Goal” and Marker at 1.50s",
    );
  });

  it("a long name is cut and a line break is a space, as in the draft review", () => {
    const named = (name: string) => ({
      doc: { ...doc, markers: [{ id: "mk_1", name, frame: 45 }] },
    });
    expect(touchedName(of("mk_1"), named("Big\n  goal"))).toBe("Marker “Big goal”");
    expect(touchedName(of("mk_1"), named("a".repeat(300)))).toBe(`Marker “${"a".repeat(60)}…”`);
  });

  it("two of one name are told apart by their ids, as clips are", () => {
    const markers = [...doc.markers, { id: "mk_2", name: "Goal", frame: 9 }];
    expect(valuesText([of("mk_goal"), of("mk_2", "frame")], { doc: { ...doc, markers } })).toBe(
      "Marker “mk_goal” and Marker “mk_2”",
    );
    // two values of one marker are one
    expect(valuesText([of("mk_goal", "name"), of("mk_goal", "frame")], { doc })).toBe(
      "Marker “Goal”",
    );
  });

  it("one removed since keeps what it was called, at the frame rate it had then", () => {
    const before = namesBefore(doc, [], [of("mk_goal"), of("mk_1")]);
    const src = { doc: { ...doc, settings: { fps: 60 }, markers: [] }, earlier: [before] };
    expect(touchedName(of("mk_goal"), src)).toBe("Marker “Goal”");
    expect(touchedName(of("mk_1"), src)).toBe("Marker at 1.50s");
    // nothing has it: its id, as for a track
    expect(touchedName(of("mk_gone"), src)).toBe("Marker “mk_gone”");
  });
});

describe("History names clips as the Timeline does (#552)", () => {
  it.each([
    [{ name: "Title", component: "Badge" }, "Title"],
    [{ name: "   ", component: "Badge" }, "Badge"],
    [{ component: "Rect" }, "Rectangle"],
    [{ asset: "a1" }, "voice.wav"],
    [{ name: "Narrator", asset: "a1" }, "Narrator"],
    [{ asset: "music" }, "music"],
    [{}, "c1"],
  ] as const)("keeps the shown name after removing %o", (clip, name) => {
    const calls = [{ type: "removeClip", payload: { clip: "c1" } }];
    const kind = "asset" in clip ? "audio" : "visual";
    const clips = [{ id: "c1", from: 0, duration: 5, ...clip }];
    const assets = [{ id: "a1", type: "audio", path: "assets/audio/voice.wav" }];
    const doc = { tracks: [{ id: "t1", kind, clips }], assets };
    expect(buildTimeline(doc).clips.get("c1")?.name).toBe(name);
    const before = namesBefore(doc, calls, []);
    const removed = entry({ by: "you", seq: 1, calls, before });
    expect(entryName(removed, { doc: NAMED_DOC })).toBe(`Remove Clip ${name}`);
    expect(touchedName({ clip: "c1", path: [] }, { earlier: [before] })).toBe(`Clip “${name}”`);
  });

  it("a clip of the project's own Rect keeps that name", () => {
    const doc = {
      tracks: [{ id: "t1", kind: "visual", clips: [{ id: "c1", component: "Rect" }] }],
    };
    const components = new Map([["Rect", { props: {} }]]);
    expect(touchedName({ clip: "c1", path: [] }, { doc, components })).toBe("Clip “Rect”");
  });

  it("keeps a visual clip's name without retaining unrelated asset data", () => {
    const clip = { id: "c1", component: "Rect", asset: { metadata: ["side data"] } };
    const doc = { tracks: [{ id: "t1", kind: "visual", clips: [clip] }] };
    const touched = { clip: clip.id, path: [] };
    const before = namesBefore(doc, [], [touched]);
    expect(before).not.toHaveProperty("tracks.0.clips.0.asset");
    expect(touchedName(touched, { earlier: [before] })).toBe("Clip “Rectangle”");
  });

  it("uses the id only when the clip is missing or two values would sound alike", () => {
    const clips = [
      { id: "one", component: "Rect" },
      { id: "two", component: "Rect" },
    ];
    const src = { doc: { tracks: [{ clips }] } };
    const touched = clips.map(({ id }) => ({ clip: id, path: ["from"] }));
    const save = entry({ by: "outside", seq: 1, calls: [], touched });
    expect(entryName(save, src)).toBe("2 Changes");
    expect(valuesText([...touched, { clip: "one", path: ["duration"] }], src)).toBe(
      "Timing of “one” and Timing of “two”",
    );
    expect(valuesText([{ clip: "one", path: ["from"] }], src)).toBe("Timing of “Rectangle”");
    expect(touchedName({ clip: "missing", path: [] }, src)).toBe("Clip “missing”");
  });

  it("keeps timing changes distinct when a fallback id matches another clip's name", () => {
    const clips = [
      { id: "Badge", component: "Rect" },
      { id: "two", component: "Rect" },
      { id: "third", component: "Badge" },
    ];
    const src = { doc: { tracks: [{ clips }] } };
    const touched = clips.map(({ id }) => ({ clip: id, path: ["from"] }));
    touched.push({ clip: "Badge", path: ["duration"] });
    expect(entryName(entry({ by: "outside", seq: 1, calls: [], touched }), src)).toBe("3 Changes");
    expect(valuesText(touched, src)).toBe(
      "Timing of “Badge”, Timing of “two” and Timing of “third”",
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

  it("is the words kept for it when no key holds them", () => {
    expect(entryName(entry({ by: "you", seq: 1, labelText: "Add BarChart" }))).toBe("Add BarChart");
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
    const relink = { type: "setAssetPath", payload: { asset: "logo", path: "images/b.png" } };
    expect(entryName(entry({ by: "you", seq: 1, calls: [relink, relink] }))).toBe(
      "Change Asset File",
    );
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
  it("keeps the shown rows in their places: an arrival waits, a removed row stays, undone", () => {
    const shown = [row(3), row(2, false), row(1)];
    // an agent's change arrived (4) and a new change of yours dropped your undone row (2)
    const live = [row(4), row(3), row(1, false)];
    expect(heldRows(shown, live, new Set())).toEqual([row(3), row(2, false), row(1, false)]);
  });
  it("a removed row that was done shows undone: there is nothing to choose any more", () => {
    expect(heldRows([row(2), row(1)], [row(1)], new Set())).toEqual([row(2, false), row(1)]);
  });
});

describe("an agent's request is one row (#289, Task 7)", () => {
  const step = (seq: number, request = "r1", by: Entry["by"] = "agent:Claude", undone = false) =>
    entry({ by, seq, request, ...(undone ? { undoneSeq: 99 } : {}) });
  // a step with its own name and time
  const named = (seq: number, path: string, undone = false) => ({
    ...step(seq, "r1", "agent:Claude", undone),
    at: Date.UTC(2026, 11, 6, 12, seq),
    calls: [{ type: "setProp", payload: { clip: "c1", path: ["transform", path] } }],
  });

  it("three steps: one row at the newest step's place, its count 3, its steps newest first", () => {
    const mine0 = entry({ by: "you", seq: 1 });
    const [a, b, c] = [step(2), step(3), step(4)];
    const mine1 = entry({ by: "you", seq: 5 });
    const rows = historyRows([mine0, a, b, c, mine1]);
    expect(rows.map((r) => r.id)).toEqual([mine1.id, a.id, mine0.id]);
    // the group row stands for its first step (what choosing it undoes back to), at the newest's
    expect(rows[1]?.group).toMatchObject({ count: 3, open: false });
    expect(rows[1]?.group?.steps.map((r) => [r.id, r.parent])).toEqual([
      [c.id, a.id],
      [b.id, a.id],
      [a.id, a.id],
    ]);
    expect(rows[1]?.at).toBe(c.at);
    // closed: the steps are not in the list
    expect(visibleRows(rows).map((r) => r.id)).toEqual([mine1.id, a.id, mine0.id]);
  });

  it("your edit between two steps: one group row, and your row in its own place", () => {
    const a = step(1);
    const mine = entry({ by: "you", seq: 2 });
    const b = step(3);
    const rows = historyRows([a, mine, b]);
    expect(rows.map((r) => [r.id, r.group?.count])).toEqual([
      [a.id, 2],
      [mine.id, undefined],
    ]);
  });

  it("another agent's entry ends the run; an entry without a request is a row of its own", () => {
    const rows = historyRows([
      step(1),
      step(2, "r1", "agent:Other"),
      step(3),
      entry({ by: "agent:Claude", seq: 4 }),
    ]);
    expect(rows.map((r) => r.group?.count)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("opened, its steps follow it in the list, each a row of its own", () => {
    const [a, b] = [step(1), step(2)];
    const rows = historyRows([a, b], {}, new Set([a.id]));
    expect(rows[0]?.group?.open).toBe(true);
    expect(visibleRows(rows).map((r) => [r.id, r.parent])).toEqual([
      [a.id, undefined],
      [b.id, a.id],
      [a.id, a.id],
    ]);
    expect(new Set(visibleRows(rows).map(rowKey)).size).toBe(3);
  });

  it("the group row's accessible name says the count and the agent", () => {
    const rows = historyRows([step(1), step(2), step(3)]);
    const row = rows[0] as HistoryRow;
    expect(rowLabel(row)).toMatch(/^.+, 3 Changes at .+, Agent: Claude$/);
    expect(rowUndoneLabel(row)).toMatch(/^.+, 3 Changes, .+, Agent: Claude, Undone$/);
    const plain = historyRows([entry({ by: "you", seq: 1 })])[0] as HistoryRow;
    expect(rowLabel(plain)).toMatch(/^.+ at .+, You$/);
  });

  it("done while its first step is: a request undone back to a middle step is still a row to choose", () => {
    const [a, b] = [step(1), step(2, "r1", "agent:Claude", true)];
    expect(historyRows([a, b])[0]?.done).toBe(true);
    expect(
      historyRows([step(3, "r2", "agent:Claude", true), step(4, "r2", "agent:Claude", true)])[0]
        ?.done,
    ).toBe(false);
  });

  it("the strike preview of the group row covers all its steps", () => {
    const [a, b, c] = [step(1), step(2), step(3)];
    const rows = visibleRows(historyRows([a, b, c], {}, new Set([a.id])));
    // what undoTo(the group row) takes back: its first step and every later one of its track
    const reach = { chosen: new Set([a.id, b.id, c.id]) };
    expect(rows.map((r) => rowStruck(r, reach))).toEqual(["true", "true", "true", "true"]);
    // a step aimed at: the group row is struck with it, the earlier step is not
    const later = { chosen: new Set([c.id]) };
    expect(rows.map((r) => rowStruck(r, later))).toEqual(["true", "true", undefined, undefined]);
    expect(rowStruck(rows[0] as HistoryRow, { chosen: new Set(), others: new Set([b.id]) })).toBe(
      "also",
    );
  });

  describe("keys, as a tree: Right opens, Left closes, the arrows move into the steps", () => {
    const [a, b] = [step(1), step(2)];
    const mine = entry({ by: "you", seq: 3 });
    const closed = visibleRows(historyRows([a, b, mine]));
    const open = visibleRows(historyRows([a, b, mine], {}, new Set([a.id])));
    const group = (rows: HistoryRow[]) => rows[1] as HistoryRow;
    it("Right opens a closed group, and on an open one moves to its newest step", () => {
      expect(historyKey("ArrowRight", group(closed), closed)).toEqual({ open: a.id });
      expect(historyKey("ArrowRight", group(open), open)).toEqual({ to: open[2] });
    });
    it("Left closes an open group; on a step it moves to its group", () => {
      expect(historyKey("ArrowLeft", group(open), open)).toEqual({ close: a.id });
      expect(historyKey("ArrowLeft", open[3] as HistoryRow, open)).toEqual({ to: open[1] });
      // elsewhere they stay the app's keys (a frame step)
      expect(historyKey("ArrowLeft", group(closed), closed)).toBeUndefined();
      expect(historyKey("ArrowRight", closed[0] as HistoryRow, closed)).toBeUndefined();
    });
    it("Down from an open group goes into its steps; Up, Home and End as before", () => {
      expect(historyKey("ArrowDown", group(open), open)).toEqual({ to: open[2] });
      expect(historyKey("ArrowDown", group(closed), closed)).toEqual({});
      expect(historyKey("ArrowUp", group(closed), closed)).toEqual({ to: closed[0] });
      expect(historyKey("End", closed[0] as HistoryRow, closed)).toEqual({ to: closed[1] });
      expect(historyKey("Home", group(open), open)).toEqual({ to: open[0] });
      expect(historyKey("a", group(open), open)).toBeUndefined();
    });
    it("an undone group and its undone steps take the same keys", () => {
      const [c, d] = [step(4, "r2", "agent:Claude", true), step(5, "r2", "agent:Claude", true)];
      const shut = visibleRows(historyRows([mine, c, d]));
      const wide = visibleRows(historyRows([mine, c, d], {}, new Set([c.id])));
      expect(wide.map((r) => r.done)).toEqual([false, false, false, true]);
      const at = (i: number) => wide[i] as HistoryRow;
      expect(historyKey("ArrowRight", shut[0] as HistoryRow, shut)).toEqual({ open: c.id });
      expect(historyKey("ArrowLeft", at(0), wide)).toEqual({ close: c.id });
      expect(historyKey("ArrowRight", at(0), wide)).toEqual({ to: at(1) });
      expect(historyKey("ArrowLeft", at(2), wide)).toEqual({ to: at(0) });
      expect(historyKey("ArrowDown", at(0), wide)).toEqual({ to: at(1) });
      expect(historyKey("ArrowUp", at(3), wide)).toEqual({ to: at(2) });
      expect(historyKey("Home", at(3), wide)).toEqual({ to: at(0) });
    });
    it("the tab stop: the row the keyboard was on, undone or not, else the newest done, else the first", () => {
      const undone = entry({ by: "you", seq: 6, undoneSeq: 7 });
      const rows = historyRows([a, b, mine, undone]);
      expect(tabStop(rows, null)).toBe(rows[1]);
      expect(tabStop(rows, String(undone.id))).toBe(rows[0]);
      expect(tabStop(rows, "gone")).toBe(rows[1]);
      const none = historyRows([undone]);
      expect(tabStop(none, null)).toBe(none[0]);
    });
  });

  it("held: an arriving step waits, out of an open group's list too", () => {
    const [a, b, c] = [step(1), step(2), step(3)];
    const shown = historyRows([a, b], {}, new Set([a.id]));
    const live = historyRows([a, b, c], {}, new Set([a.id]));
    const held = heldRows(shown, live, new Set([a.id]));
    expect(visibleRows(held).map((r) => r.id)).toEqual([a.id, b.id, a.id]);
    expect(held[0]?.group?.count).toBe(2);
    // opened while held: its steps show at once (the user's own click)
    const opened = heldRows(historyRows([a, b]), live, new Set([a.id]));
    expect(visibleRows(opened).map((r) => r.id)).toEqual([a.id, b.id, a.id]);
  });

  it("held: the shown row keeps its name, time and shape; only its state is read now", () => {
    const [a, b, c] = [named(1, "x"), named(2, "y"), named(3, "opacity")];
    // a single row stays single: no badge or arrow comes under the pointer
    const one = heldRows(historyRows([a]), historyRows([a, b]), new Set())[0];
    expect(one).toMatchObject({ id: a.id, name: entryName(a), at: a.at });
    expect(one?.group).toBeUndefined();
    // a group of two keeps its name and time with its two steps
    const shown = historyRows([a, b]);
    const two = heldRows(shown, historyRows([a, b, c]), new Set())[0];
    expect(two).toMatchObject({ id: a.id, name: entryName(b), at: b.at });
    expect(two?.group?.steps.map((s) => s.id)).toEqual([b.id, a.id]);
    // its state is now's: undone by then
    const undone = { ...a, undoneSeq: 9 };
    expect(heldRows(shown, historyRows([undone, b]), new Set())[0]?.done).toBe(false);
  });

  it("held: a group opens and closes by the user alone, whatever became of its request", () => {
    const [a, b] = [step(1), step(2)];
    const open = new Set([a.id]);
    const shown = historyRows([a, b], {}, open);
    const undone = [a, b].map((e) => ({ ...e, undoneSeq: 9 }));
    for (const [name, entries, done] of [
      ["live", [a, b], [true, true, true]],
      ["shrunk to one step", [a], [true, false, true]],
      ["gone", [], [false, false, false]],
      ["undone, still there", undone, [false, false, false]],
    ] as const) {
      const live = historyRows(entries, {}, open);
      const rows = visibleRows(heldRows(shown, live, open));
      expect(rows.map(rowKey), name).toEqual(visibleRows(shown).map(rowKey));
      expect(
        rows.map((r) => r.done),
        name,
      ).toEqual(done);
      const shut = heldRows(shown, live, new Set());
      expect(visibleRows(shut), name).toHaveLength(1);
      expect(visibleRows(heldRows(shut, live, open)).map(rowKey), name).toEqual(rows.map(rowKey));
    }
  });

  it("a group row is named after its newest done step: what choosing it undoes last", () => {
    const [a, b, c] = [named(1, "x"), named(2, "y", true), named(3, "opacity", true)];
    const row = historyRows([a, b, c])[0];
    expect(row).toMatchObject({ done: true, name: entryName(a), at: a.at });
    // all undone: its newest step's
    const gone = historyRows([{ ...a, undoneSeq: 9 }, b, c])[0];
    expect(gone).toMatchObject({ done: false, name: entryName(c) });
  });
});
