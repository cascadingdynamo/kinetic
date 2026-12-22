/** What a row of the draft review says its change does (#401). */
import { exampleProject, type OperationCall } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { changeName } from "../../src/ui/drafts/change-names.js";

const doc = exampleProject();
const say = (type: string, payload: object, more: object = {}) =>
  changeName({ type, payload } as OperationCall, {
    names: { doc },
    fps: 30,
    format: "seconds",
    ...more,
  });
const clip = "title";

describe("a change's name", () => {
  it.each<[string, object, string]>([
    ["moveClip", { clip, from: 60 }, "Move Text to 2.00s"],
    ["moveClip", { clip, track: "background" }, "Move Text to Track Background"],
    ["moveClip", { clip, from: 60, track: "background" }, "Move Text to 2.00s on Background"],
    ["moveClips", { clips: [clip], by: 30 }, "Move Text 1.00s Later"],
    ["moveClips", { clips: [clip, "box"], by: -15 }, "Move 2 Clips 0.50s Earlier"],
    ["moveClips", { clips: [clip, "box"], tracks: 1 }, "Move 2 Clips to Another Track"],
    ["trimClip", { clip, edge: "end", frame: 75 }, "Trim End of Text to 2.50s"],
    ["trimClip", { clip, edge: "start", frame: 15 }, "Trim Start of Text to 0.50s"],
    ["splitClip", { clip, at: 45 }, "Split Text at 1.50s"],
    ["removeClip", { clip }, "Remove Text"],
    [
      "addClip",
      { track: "main", clip: { name: "Badge", component: "Rect", from: 90, duration: 9 } },
      "Add Badge at 3.00s",
    ],
    ["setClipMeta", { clip, name: "Intro" }, "Rename Text to Intro"],
    [
      "setClipMeta",
      { clip, name: "Intro", enabled: false },
      "Rename Text to Intro and Turn Text Off",
    ],
    ["setClipMeta", { clip, name: null }, "Clear Name of Text"],
    ["setClipMeta", { clip, label: "red" }, "Change Color Label of Text to Red"],
    ["setClipGroup", { clips: [clip, "box"], group: "g" }, "Group 2 Clips"],
    ["setClipGroup", { clips: [clip], group: null }, "Ungroup Text"],
    ["addTrack", { track: { name: "Titles", kind: "visual" } }, "Add Track Titles"],
    ["removeTrack", { track: "main" }, "Remove Track Main"],
    ["setTrackMeta", { track: "main", name: "Words" }, "Rename Track Main to Words"],
    ["setTrackMeta", { track: "main", hidden: true }, "Hide Track Main"],
    ["setTrackMeta", { track: "main", locked: false }, "Turn Lock Track Off on Main"],
    ["addAsset", { asset: { type: "image", path: "images/a.png" } }, "Add images/a.png"],
    ["removeAsset", { asset: "logo" }, "Remove images/logo.png"],
    ["addModifier", { clip, modifier: { type: "Glow" } }, "Add Glow to Text"],
    ["removeModifier", { clip, modifier: "shadow" }, "Remove Shadow from Text"],
    ["setModifierEnabled", { clip, modifier: "blur", enabled: false }, "Turn Blur of Text Off"],
    [
      "updateSettings",
      { width: 1080, fps: 60 },
      "Change Width to 1080 px and Change Frame Rate to 60 fps",
    ],
    ["updateSettings", { durationFrames: 90 }, "Change Length to 3.00s"],
    ["updateSettings", { durationFrames: "fit" }, "Match Length to Final Clip"],
  ])("%s %j", (type, payload, words) => {
    expect(say(type, payload)).toBe(words);
  });

  it.each<[string[], unknown, string]>([
    [["transform", "opacity"], 0.8, "Change Opacity of Text to 80%"],
    [["transform", "rotation"], 12.3456, "Change Rotation of Text to 12.346°"],
    [["transform", "x"], 960, "Change X Position of Text to 960 px"],
    [["props", "text"], "Hello\n  there", "Change Text of Text to Hello there"],
    [["props", "text"], "", "Clear Text of Text"],
    [["props", "font"], "inter", "Change Font of Text to fonts/Inter-Bold.ttf"],
    [["props", "other"], [1, 2], "Change other of Text"],
    [["props", "other", "deep"], 3, "Change other of Text"],
  ])("sets %j to %j in the Inspector's units", (path, value, words) => {
    expect(say("setProp", { clip, path, value })).toBe(words);
  });

  it("says a keyframe's value and its time from the clip's start", () => {
    const path = ["transform", "scale"];
    expect(say("setKeyframe", { clip, path, frame: 15, value: 1.5 })).toBe(
      "Change Scale of Text to 150%, 0.50s from Its Start",
    );
    expect(say("setAnimated", { clip, path, animated: true, frame: 0 })).toBe(
      "Animate Scale of Text",
    );
    expect(say("removeKeyframe", { clip, path, key: "k_in" })).toBe(
      "Remove Scale Keyframe of Text",
    );
  });

  it("cuts a very long value", () => {
    const words = say("setProp", { clip, path: ["props", "text"], value: "word ".repeat(200) });
    expect(words.length).toBeLessThan(100);
    expect(words).toMatch(/…$/);
  });

  it("follows the time format and the frame rate", () => {
    const more = { format: "frames", fps: 60 };
    expect(say("moveClip", { clip, from: 60 }, more)).toBe("Move Text to 60");
    expect(say("moveClip", { clip, from: 60 }, { fps: 60 })).toBe("Move Text to 1.00s");
  });

  it("falls back to the plain name, never an id, for what no document has", () => {
    expect(say("moveClip", { clip: "c_9", from: 60 })).toBe("Move Clip");
    expect(say("removeClip", { clip: "c_9" })).toBe("Remove Clip");
    expect(say("removeModifier", { clip, modifier: "m_9" })).toBe("Remove Modifier");
    expect(say("setProp", { clip, path: ["props", "font"], value: "a_9" })).toBe(
      "Change Font of Text",
    );
    expect(say("moveClip", { clip, track: "t_9" })).toBe("Move Clip");
    expect(say("later", {})).toBe("Change");
    expect(say("moveClip", null as never)).toBe("Move Clip");
  });
});
