/** Select Asset's Clips, Play/Stop Sound and Replace File… (panels/assets/commands.ts): what they do, and when they
    can't run. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCommands,
  matchShortcut,
  runCommand,
  unavailableReason,
} from "../../src/ui/commands/registry.js";
import { setChosenAsset } from "../../src/ui/panels/assets/chosen.js";
import { registerAssetsCommands } from "../../src/ui/panels/assets/commands.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { useStore } from "../../src/ui/store.js";

const clip = (id: string, asset: string) => ({
  id,
  component: "Image",
  from: 0,
  duration: 10,
  props: { asset },
});
const track = (id: string, clips: object[], more: object = {}) => ({
  id,
  name: id,
  kind: "visual",
  clips,
  ...more,
});
const project = {
  settings: { width: 10, height: 10, fps: 30, durationFrames: "fit", background: "#000000" },
  assets: ["a", "b"].map((id) => ({ id, type: "image", path: `assets/${id}.png` })),
  tracks: [
    track("open", [clip("one", "a"), clip("other", "b")]),
    track("locked", [clip("two", "a")], { locked: true }),
    track("hidden", [clip("three", "a")], { hidden: true }),
  ],
};
let offs: (() => void)[] = [];
beforeEach(() => {
  useStore.setState({ project: { fps: 30, load: { project } } as never });
  offs = [setOnScreenQuery(() => true), registerAssetsCommands()];
});
afterEach(() => {
  setChosenAsset(null);
  for (const off of offs) off();
  useStore.setState({ project: null });
});
const picture = (uses: number) =>
  ({ id: "a", uses, kind: "image", file: "ok", fullName: "a.png" }) as const;
const reason = (id = "assets.selectClips") => {
  const c = getCommands().find((x) => x.id === id);
  return c && unavailableReason(c);
};

describe("Select Asset's Clips", () => {
  it("takes those of locked and hidden tracks too, as a click on the Timeline does", async () => {
    setChosenAsset(picture(3));
    await runCommand("assets.selectClips");
    expect(useStore.getState().selection.clips).toEqual(["one", "two", "three"]);
  });

  it("has its key in the list only: on the panel's buttons it is the button's", () => {
    setChosenAsset(picture(3));
    const pressed = (inList: boolean) =>
      matchShortcut({
        key: "Enter",
        shiftKey: true,
        target: {
          tagName: "LI",
          closest: (s: string) =>
            s === "[data-panel-body]" ? { dataset: { panelBody: "assets" } } : inList ? {} : null,
        },
      } as unknown as KeyboardEvent)?.id;
    expect(pressed(true)).toBe("assets.selectClips");
    expect(pressed(false)).toBeUndefined();
  });

  it("says why it can't: no asset chosen, or no clip uses it", () => {
    expect(reason()).toBe("No asset chosen in the Assets panel");
    setChosenAsset(picture(0));
    expect(reason()).toBe("No clip uses this asset");
    setChosenAsset(picture(3));
    expect(reason()).toBeUndefined();
  });
});

describe("Play/Stop Sound", () => {
  const sound = { id: "s", uses: 0, kind: "audio", file: "ok", fullName: "s.wav" } as const;
  it("plays the chosen sound, another in its place, and stops it", async () => {
    for (const [id, playing] of [
      ["s", "s"],
      ["z", "z"],
      ["z", null],
    ] as const) {
      setChosenAsset({ ...sound, id });
      await runCommand("assets.play");
      expect(useStore.getState().playingAsset).toBe(playing);
    }
  });

  it("says why it can't: no sound, or no file to play", () => {
    const why = () => reason("assets.play");
    expect(why()).toBe("No asset chosen in the Assets panel");
    setChosenAsset(picture(0));
    expect(why()).toBe("Only sounds can be played");
    setChosenAsset(sound);
    expect(why()).toBeUndefined();
    // the same row, whose file went
    setChosenAsset({ ...sound, file: "missing" });
    expect(why()).toBe("Its file is missing");
    setChosenAsset({ ...sound, file: "unreadable" });
    expect(why()).toBe("Its file can't be read");
  });
});

describe("Replace File…", () => {
  it("says why it can't: no asset chosen, a file that is missing, or one just added", () => {
    const why = () => reason("assets.replace");
    expect(why()).toBe("No asset chosen in the Assets panel");
    setChosenAsset(picture(1));
    expect(why()).toBeUndefined();
    // what helps then is another file
    setChosenAsset({ ...picture(1), file: "unreadable" });
    expect(why()).toBeUndefined();
    setChosenAsset({ ...picture(1), file: "missing" });
    expect(why()).toBe("Its file is missing");
    setChosenAsset({ ...picture(1), file: "arriving" });
    expect(why()).toBe("Its file is being read");
  });

  it("asks for a file for the chosen asset, by the name its row has", async () => {
    const choose = vi.fn(async () => 0);
    vi.stubGlobal("window", { kinetic: { imports: { choose } } });
    useStore.setState((s) => ({ project: { ...s.project, sessionId: 1 } as never }));
    setChosenAsset({ ...picture(1), fullName: "intro/a.png" });
    await runCommand("assets.replace");
    await vi.waitFor(() =>
      expect(choose.mock.calls).toEqual([
        [
          "Replace “intro/a.png”",
          { asset: "a", missing: false, type: "image", path: "assets/a.png" },
        ],
      ]),
    );
    vi.unstubAllGlobals();
  });
});
