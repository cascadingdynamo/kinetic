/** Select Asset's Clips (panels/assets/commands.ts): which clips it takes, and when it can't run. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getCommands,
  matchShortcut,
  runCommand,
  unavailableReason,
} from "../../src/ui/commands/registry.js";
import { registerAssetsCommands, setChosenAsset } from "../../src/ui/panels/assets/commands.js";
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
const reason = () => {
  const c = getCommands().find((x) => x.id === "assets.selectClips");
  return c && unavailableReason(c);
};

describe("Select Asset's Clips", () => {
  it("takes those of locked and hidden tracks too, as a click on the Timeline does", async () => {
    setChosenAsset({ id: "a", uses: 3 });
    await runCommand("assets.selectClips");
    expect(useStore.getState().selection.clips).toEqual(["one", "two", "three"]);
  });

  it("has its key in the list only: on the panel's buttons it is the button's", () => {
    setChosenAsset({ id: "a", uses: 3 });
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
    setChosenAsset({ id: "a", uses: 0 });
    expect(reason()).toBe("No clip uses this asset");
    setChosenAsset({ id: "a", uses: 3 });
    expect(reason()).toBeUndefined();
  });
});
