/**
 * Choosing a starter font in the page (`ui/starter-fonts.ts`), through the real history: the file is
 * copied first, then the asset and the value are one change that one Undo takes back; chosen again
 * there is no second asset; a copy that fails changes nothing and says why. Main is faked as in
 * `edit-value-history.test.ts`: the real `applyBatchToText` on an in-memory project.json.
 */
import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ProjectBatchMeta,
  ProjectPayload,
  StarterFontAnswer,
} from "../../src/shared/bridge.js";

const DOC = {
  schemaVersion: 3,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
  assets: [] as { id: string; type: string; path: string }[],
  tracks: [
    {
      id: "main",
      name: "Main",
      kind: "visual",
      clips: ["a", "b"].map((id, i) => ({
        id,
        component: "Text",
        from: i * 100,
        duration: 100,
        props: { text: "Hi" } as Record<string, unknown>,
      })),
    },
  ],
};
let file: string;
let writes: number;
let copy: ReturnType<typeof vi.fn>;
let history: typeof import("../../src/ui/history.js");
let store: typeof import("../../src/ui/store.js");
let fonts: typeof import("../../src/ui/starter-fonts.js");

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  const ctx = seededContext(createOperationContext(null), meta.ids ?? []);
  const r = applyBatchToText(file, batch, ctx);
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  file = r.text;
  return { inverse: r.inverse, touched: r.touched, write: ++writes };
}

const open = (sessionId: number) => {
  const payload: ProjectPayload = {
    dir: "/p",
    name: "p",
    load: { project: JSON.parse(file), componentCode: "", assets: [] },
    problems: [],
    changed: ["project.json"],
    reason: "open",
    prefs: {},
    writes,
    sessionId,
  };
  history.gatePayload(payload, (p) => store.useStore.getState().applyPayload(p));
};

beforeEach(async () => {
  file = `${JSON.stringify(DOC, null, 2)}\n`;
  writes = 0;
  copy = vi.fn(
    async (_session: number, _font?: string): Promise<StarterFontAnswer> => ({
      path: "assets/fonts/Anton-Regular.ttf",
    }),
  );
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main), copyStarterFont: copy },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  history = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  fonts = await import("../../src/ui/starter-fonts.js");
  open(1);
});
afterEach(() => vi.unstubAllGlobals());

const disk = () => JSON.parse(file) as typeof DOC;
const fontsOf = () => disk().tracks[0]?.clips.map((c) => c.props.font);
const give =
  (...clips: string[]) =>
  (asset: string): OperationCall[] =>
    clips.map((clip) => ({
      type: "setProp",
      payload: { clip, path: ["props", "font"], value: asset },
    }));

describe("choosing a starter font", () => {
  it("adds the asset and sets it on every clip in one change, named as any choice of a font", async () => {
    await fonts.chooseStarterFont("Anton", give("a", "b"));
    expect(copy).toHaveBeenCalledWith(1, "Anton");
    const [asset, ...more] = disk().assets;
    expect(asset).toMatchObject({ type: "font", path: "assets/fonts/Anton-Regular.ttf" });
    expect(more).toEqual([]);
    expect(fontsOf()).toEqual([asset?.id, asset?.id]);
    const { entryName } = await import("../../src/ui/history-names.js");
    expect(history.historyEntries().map((e) => entryName(e, history.historyNames()))).toEqual([
      "Change Font",
    ]);

    await history.undo();
    expect(disk()).toEqual(DOC);
    await history.redo();
    expect(fontsOf()).toEqual([asset?.id, asset?.id]);
  });

  it("uses the asset the project has at that path", async () => {
    await fonts.chooseStarterFont("Anton", give("a"));
    await fonts.chooseStarterFont("Anton", give("b"));
    expect(disk().assets).toHaveLength(1);
    expect(fontsOf()).toEqual([disk().assets[0]?.id, disk().assets[0]?.id]);
  });

  it("adds nothing when what it was for is gone, or another project is open by then", async () => {
    await fonts.chooseStarterFont("Anton", () => []);
    copy.mockImplementation(async () => {
      open(2);
      return { path: "assets/fonts/Anton-Regular.ttf" };
    });
    await fonts.chooseStarterFont("Anton", give("a"));
    expect(disk()).toEqual(DOC);
    expect(store.useStore.getState().toasts).toEqual([]);
  });

  it.each([
    ["diskFull", "Free some disk space, then try again."],
    ["readOnly", "Make the project folder writable, then try again."],
    ["notFolder", "Make “assets/fonts” a normal folder, then try again."],
    ["failed", "Check the project folder, then try again."],
  ])("changes nothing and says why the font couldn't be copied: %s", async (problem, fix) => {
    copy.mockResolvedValue({ problem });
    await fonts.chooseStarterFont("Anton", give("a"));
    expect(disk()).toEqual(DOC);
    expect(store.useStore.getState().toasts.map((x) => x.text)).toEqual([
      `Couldn't copy the font into the project. ${fix}`,
    ]);
  });
});
