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

/** The kit's Select, for a test that chooses in it: what its last list drawn calls. */
let choose = (_: string) => {};
function SelectStandIn(p: { onChange: typeof choose }) {
  choose = p.onChange;
  return null;
}
/** The Inspector's row of a font, or another `assetKind`, for `clips`. */
function row(
  { ValueRows }: typeof import("../../src/ui/panels/inspector/fields.js"),
  prop: string,
  clips: { id: string; props: object }[],
  assetKind = "font",
) {
  const words = { title: "Source" };
  const def = { kind: "asset", assetKind, animatable: false, default: "", words };
  const ctx: RowContext = {
    clips: clips.map((clip) => ({ clip, visual: true })),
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
  return h(ValueRows, { def: def as unknown as ApiPropDef, prop: ["props", prop], ctx });
}

function FontList() {
  fonts.useStarterFonts(true);
  return null;
}
/** Has the page read the starter fonts, Anton alone, for a font's list. */
async function readAnton() {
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
  return root;
}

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

    /** The project's own two fonts. */
    const addOwn = () =>
      history.applyBatch(
        ["Own", "Other"].map((id) => ({
          type: "addAsset",
          payload: { asset: { id, type: "font", path: `assets/fonts/${id}.ttf` } },
        })),
        { by: "you" },
      );

    describe("made in the Inspector's font list", () => {
      /** Chooses a font of the project for every clip of `ids`, in the row's own list. */
      async function pick(font: string, ...ids: string[]) {
        vi.doMock("../../src/ui/look/kit/Select.js", () => ({ Select: SelectStandIn }));
        const fields = await import("../../src/ui/panels/inspector/fields.js");
        const clips = disk().tracks[0]?.clips.filter((c) => ids.includes(c.id)) ?? [];
        renderToStaticMarkup(row(fields, "font", clips));
        choose(font);
      }
      afterEach(() => {
        vi.doUnmock("../../src/ui/look/kit/Select.js");
      });

      it("for clips of which one has that font already", async () => {
        await addOwn();
        await history.applyBatch([setFont("a", "Own"), setFont("b", "Other")], { by: "you" });
        const slow = fonts.chooseStarterFont("Anton", give("a", "b"));
        await pick("Own", "a", "b");
        arrives("Anton");
        await slow;
        await history.changesAnswered();
        expect(fontFiles()).toEqual(["Own.ttf", "Own.ttf"]);
      });

      it("behind an Undo that is still being written", async () => {
        await addOwn();
        const text = { clip: "b", path: ["props", "text"], value: "New" };
        await history.applyBatch([{ type: "setProp", payload: text }], { by: "you" });
        const slow = fonts.chooseStarterFont("Anton", give("a"));
        let written = () => {};
        const held = new Promise<void>((resolve) => {
          written = resolve;
        });
        vi.mocked(window.kinetic.project.applyBatch).mockImplementationOnce((async (
          ...args: Parameters<typeof main>
        ) => {
          await held;
          return main(...args);
        }) as never);
        const undone = history.undo();
        await pick("Own", "a");
        arrives("Anton");
        // the font is there before main has answered the Undo
        await new Promise((resolve) => setTimeout(resolve));
        written();
        await Promise.all([slow, undone]);
        await history.changesAnswered();
        expect(fontFiles()).toEqual(["Own.ttf", undefined]);
        expect(disk().tracks[0]?.clips[1]?.props.text).toBe("Hi");
      });
    });

    // a native list tells of a change alone: with the old font shown, going back to it is none
    describe("is shown as the list's choice meanwhile", () => {
      /** What the list of the clips `ids` shows as chosen. */
      async function shown(...ids: string[]) {
        const fields = await import("../../src/ui/panels/inspector/fields.js");
        const clips = disk().tracks[0]?.clips.filter((c) => ids.includes(c.id)) ?? [];
        const html = renderToStaticMarkup(row(fields, "font", clips));
        return [...html.matchAll(/<option [^>]*selected=""[^>]*>/g)].map(
          ([o]) => /value="([^"]*)"/.exec(o)?.[1],
        );
      }
      let root: Awaited<ReturnType<typeof readAnton>>;
      beforeEach(async () => {
        root = await readAnton();
        await addOwn();
        await history.applyBatch([setFont("a", "Own"), setFont("b", "Own")], { by: "you" });
      });
      afterEach(() => act(async () => root.unmount()));

      it("until it is set", async () => {
        const slow = fonts.chooseStarterFont("Anton", give("a"));
        expect(await shown("a")).toEqual(["starter:Anton"]);
        expect(await shown("b")).toEqual(["Own"]);
        expect(await shown("a", "b")).toEqual([""]); // mixed
        arrives("Anton");
        await slow;
        expect(fontFiles()).toEqual(["Anton.ttf", "Own.ttf"]);
        expect(await shown("a")).toEqual([fontsOf()?.[0]]);
      });

      it("until the font before is chosen again", async () => {
        const slow = fonts.chooseStarterFont("Anton", give("a", "b"));
        expect(await shown("a", "b")).toEqual(["starter:Anton"]);
        fonts.valueChosen(["a", "b"], ["props", "font"]);
        expect(await shown("a", "b")).toEqual(["Own"]);
        arrives("Anton");
        await slow;
        expect(fontFiles()).toEqual(["Own.ttf", "Own.ttf"]);
      });

      it("until it can't be copied, or another project is open", async () => {
        const failing = fonts.chooseStarterFont("Anton", give("a"));
        expect(await shown("a")).toEqual(["starter:Anton"]);
        answer.Anton?.({ problem: "diskFull" });
        await failing;
        expect(await shown("a")).toEqual(["Own"]);

        const slow = fonts.chooseStarterFont("Anton", give("a"));
        expect(await shown("a")).toEqual(["starter:Anton"]);
        open(2);
        expect(await shown("a")).toEqual(["Own"]);
        arrives("Anton");
        await slow;
      });
    });

    it("of a font the project has, also when that one is taken back again", async () => {
      await addOwn();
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

it("offers the starter fonts in a font's list alone, also once the page has read them", async () => {
  const root = await readAnton();
  const fields = await import("../../src/ui/panels/inspector/fields.js");
  const list = (assetKind: "font" | "image") => {
    const html = renderToStaticMarkup(row(fields, "src", [{ id: "a", props: {} }], assetKind));
    return [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  };
  expect(list("font")).toEqual(["f", "starter:Anton"]);
  expect(list("image")).toEqual(["p"]);
  await act(async () => root.unmount());
});
