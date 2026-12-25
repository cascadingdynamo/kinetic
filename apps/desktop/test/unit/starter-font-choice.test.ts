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
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ProjectBatchMeta,
  ProjectPayload,
  StarterFontAnswer,
} from "../../src/shared/bridge.js";
import type { ApiPropDef } from "../../src/ui/extension-api/index.js";
import type { RowContext } from "../../src/ui/panels/inspector/row-context.js";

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
const setFont = (clip: string, value: string): OperationCall => ({
  type: "setProp",
  payload: { clip, path: ["props", "font"], value },
});
/** The font of the clips `ids`, as the Inspector's field gives it. */
const give = (...ids: string[]): Parameters<typeof fonts.chooseStarterFont>[1] => ({
  ids,
  path: ["props", "font"],
  valueOf: ({ clip }) => (clip.props as { font?: unknown }).font,
  callsFor: (asset, clips) => clips.map(({ clip }) => setFont(clip.id, asset)),
});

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
    await fonts.chooseStarterFont("Anton", give("gone"));
    copy.mockImplementation(async () => {
      open(2);
      return { path: "assets/fonts/Anton-Regular.ttf" };
    });
    await fonts.chooseStarterFont("Anton", give("a"));
    expect(disk()).toEqual(DOC);
    expect(store.useStore.getState().toasts).toEqual([]);
  });

  describe("whose copy takes long gives way to a later choice", () => {
    /** Main's answers, held until the test gives them. */
    let answer: Record<string, (r: StarterFontAnswer) => void>;
    const arrives = (font: string) => answer[font]?.({ path: `assets/fonts/${font}.ttf` });
    const fontFiles = () =>
      fontsOf()?.map(
        (id) =>
          disk()
            .assets.find((x) => x.id === id)
            ?.path.split("/")
            .pop() ?? id,
      );
    beforeEach(() => {
      answer = {};
      copy.mockImplementation(
        (_session: number, font = "") => new Promise((resolve) => (answer[font] = resolve)),
      );
    });

    it("of a font the project has, also when that one is taken back again", async () => {
      const add = ["Own", "Other"].map((id) => ({
        type: "addAsset",
        payload: { asset: { id, type: "font", path: `assets/fonts/${id}.ttf` } },
      }));
      await history.applyBatch(add, { by: "you" });
      const slow = fonts.chooseStarterFont("Anton", give("a", "b"));
      // not waited for: on a slow disk the font can be there before this change is written
      const later = history.applyBatch([setFont("a", "Own")], { by: "you" });
      arrives("Anton");
      await Promise.all([slow, later]);
      // the clip nobody chose another font for still gets it
      expect(fontFiles()).toEqual(["Own.ttf", "Anton.ttf"]);

      const again = fonts.chooseStarterFont("Pacifico", give("a"));
      await history.applyBatch([setFont("a", "Other")], { by: "you" });
      await history.undo();
      arrives("Pacifico");
      await again;
      expect(fontFiles()).toEqual(["Own.ttf", "Anton.ttf"]);
    });

    it.each([
      ["first", ["Anton", "Pacifico"]],
      ["last", ["Pacifico", "Anton"]],
    ])("of another starter font, when its own copy ends %s", async (_, order) => {
      const both = ["Anton", "Pacifico"].map((f) => fonts.chooseStarterFont(f, give("a")));
      for (const font of order) {
        arrives(font);
        await both[["Anton", "Pacifico"].indexOf(font)];
      }
      expect(fontFiles()).toEqual(["Pacifico.ttf", undefined]);
      expect(disk().assets).toHaveLength(1);
    });

    it("but not to one for another value", async () => {
      const other = { ...give("a"), path: ["props", "titleFont"] };
      const both = [
        fonts.chooseStarterFont("Anton", give("a")),
        fonts.chooseStarterFont("Pacifico", { ...other, callsFor: () => [] }),
      ];
      await history.applyBatch(
        [{ type: "setProp", payload: { clip: "a", path: ["props", "text"], value: "New" } }],
        { by: "you" },
      );
      arrives("Pacifico");
      arrives("Anton");
      await Promise.all(both);
      expect(fontFiles()).toEqual(["Anton.ttf", undefined]);
    });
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

function FontList() {
  fonts.useStarterFonts(true);
  return null;
}

it("offers the starter fonts in a font's list alone, also once the page has read them", async () => {
  const anton = { id: "Anton", kind: "font", bytes: new Uint8Array(), contentHash: "a" };
  Object.assign(window.kinetic.project, { starterFonts: async () => [anton] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // the effect that reads them runs in real React, on an empty host
  Object.assign(window, { document: {}, HTMLIFrameElement: class {} });
  const root = createRoot({
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: { addEventListener() {} },
    addEventListener() {},
  } as unknown as HTMLDivElement);
  await act(async () => root.render(h(FontList)));

  const { ValueRows } = await import("../../src/ui/panels/inspector/fields.js");
  const list = (assetKind: "font" | "image") => {
    const words = { title: "Source" };
    const def = { kind: "asset", assetKind, animatable: false, default: "", words };
    const ctx: RowContext = {
      clips: [{ clip: { id: "a", props: {} }, visual: true }],
      frame: 0,
      length: 300,
      problems: [],
      assets: [
        { id: "p", type: "image", name: "photo.png" },
        { id: "f", type: "font", name: "Own.ttf" },
      ],
      playhead: () => 0,
      focus: () => {},
      lit: () => false,
    };
    const row = h(ValueRows, { def: def as unknown as ApiPropDef, prop: ["props", "src"], ctx });
    return [...renderToStaticMarkup(row).matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  };
  expect(list("font")).toEqual(["f", "starter:Anton"]);
  expect(list("image")).toEqual(["p"]);
  await act(async () => root.unmount());
});
