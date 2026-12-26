/**
 * What the Assets panel's rows do with a click, a key and a drag. There is no DOM here: the list
 * is rendered to a string while the handlers its rows were given are kept, then called; the drag's
 * hook runs in real React on an empty host. The real window: test/integration/app-assets*.test.ts.
 */
import { act, createElement, createRef, type Ref, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Props = Record<string, unknown>;
const drawn = vi.hoisted(() => [] as { type: unknown; props: Record<string, unknown> }[]);
vi.mock("react/jsx-dev-runtime", async (original) => {
  const real = await original<{
    jsxDEV: (type: unknown, props: Props, ...o: unknown[]) => unknown;
  }>();
  return {
    ...real,
    jsxDEV: (type: unknown, props: Props, ...o: unknown[]) => {
      drawn.push({ type, props });
      return real.jsxDEV(type, props, ...o);
    },
  };
});
const placeAsset = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../src/ui/panels/timeline/place-asset.js", async (original) => ({
  ...(await original<object>()),
  placeAsset,
}));
// it can't be rendered to a string
vi.mock("../../src/ui/panels/timeline/waveform/use-wave.js", () => ({ useSpareWave() {} }));
const applyOp = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<object>()),
  applyOp,
}));
const [findFile, replaceFile] = vi.hoisted(() => [vi.fn(async () => true), vi.fn(async () => {})]);
vi.mock("../../src/ui/import-files.js", async (original) => ({
  ...(await original<object>()),
  findFile,
  replaceFile,
}));

import { IconButton } from "../../src/ui/look/kit/IconButton.js";
import { RowButton } from "../../src/ui/look/kit/RowButton.js";
import { AssetList, useRowDrag } from "../../src/ui/panels/assets/AssetsPanel.js";
import type { AssetRow } from "../../src/ui/panels/assets/assets-view.js";
import { setTimelineViewport } from "../../src/ui/panels/timeline/viewport-handle.js";
import { useStore } from "../../src/ui/store.js";

const picture = (id: string): AssetRow => ({
  key: id,
  id,
  kind: "image",
  name: `${id}.png`,
  fullName: `${id}.png`,
  uses: 0,
  file: "ok",
});
beforeEach(() => {
  placeAsset.mockClear();
  applyOp.mockClear();
  findFile.mockClear();
  replaceFile.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** As much of a page as a drag asks for: a button to press, and lanes that take what is dragged. */
function page() {
  const HTMLIFrameElement = class {};
  const win = Object.assign(new EventTarget(), { HTMLIFrameElement });
  const body = {};
  const doc = { nodeType: 9, defaultView: win, addEventListener() {}, body, activeElement: body };
  vi.stubGlobal("window", { document: doc, HTMLIFrameElement });
  const outline: unknown[] = [];
  const off = setTimelineViewport({
    dragFiles: (at: unknown) => {
      outline.push(at);
      return at ? { track: "main", frame: 0, fps: 30 } : null;
    },
  } as never);
  const button = Object.assign(new EventTarget(), {
    nodeType: 1,
    ownerDocument: doc,
    isConnected: true,
  });
  const pressed = { button: 0, pointerId: 1, clientX: 0, clientY: 0, currentTarget: button };
  const move = () => {
    const at = { pointerId: 1, buttons: 1, clientX: 50, clientY: 50 };
    button.dispatchEvent(Object.assign(new Event("pointermove"), at));
  };
  const esc = () => {
    const e = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
    win.dispatchEvent(e);
    return e.defaultPrevented;
  };
  return { doc, outline, off, button, pressed, move, esc };
}

describe("a row", () => {
  /** The handlers of each row, by its asset. */
  function rows(...given: (string | AssetRow)[]) {
    drawn.length = 0;
    const ids = given.map((r) => (typeof r === "string" ? picture(r) : r));
    renderToStaticMarkup(createElement(AssetList, { rows: ids, focused: { current: null } }));
    const of = (type: unknown) => drawn.filter((x) => x.type === type).map((x) => x.props);
    const buttons = of(RowButton);
    const small = of(IconButton).filter((p) => p["size"] === "row");
    const removes = small.filter((p) => p["label"] === "Remove Asset");
    const plays = small.filter((p) => p["label"] === "Play Sound");
    const finds = small.filter((p) => String(p["label"]).startsWith("Find"));
    const items = of("li");
    for (const each of [buttons, items]) expect(each).toHaveLength(ids.length);
    const call = (p: Props | undefined, name: string, e: object) =>
      (p?.[name] as ((e: object) => void) | undefined)?.(e);
    const box = { left: 0, top: 0, right: 100, bottom: 30 };
    const click = (p: Props | undefined, detail: number, x = 10) =>
      call(p, "onClick", {
        detail,
        clientX: x,
        clientY: 10,
        currentTarget: { getBoundingClientRect: () => box },
      });
    return {
      press: (i: number, e: object) => call(buttons[i], "onPointerDown", e),
      menu: (i: number, e: object) => call(items[i], "onContextMenu", e),
      enter: (i: number) => call(items[i], "onPointerOver", {}),
      click: (i: number, detail: number, x?: number) => click(buttons[i], detail, x),
      remove: (i: number, detail: number) => click(removes[i], detail),
      play: (i: number, detail: number) => click(plays[i], detail),
      plays: plays.length,
      find: (i: number, detail: number) => click(finds[i], detail),
      finds: finds.map((p) => p["label"]),
      /** A key heard by the row, whatever in it has the focus. */
      key: (
        i: number,
        key: string,
        repeat = false,
        on: string | false = false,
        shiftKey = false,
      ) => {
        const target = { closest: (s: string) => (s === on ? {} : null) };
        const e = { key, repeat, shiftKey, target, preventDefault: vi.fn() };
        call(items[i], "onKeyDown", { ...e, nativeEvent: e });
        return e.preventDefault.mock.calls.length > 0;
      },
    };
  }

  it("is put on the Timeline by Enter's click and a double-click, not by one click", () => {
    const r = rows("a", "b");
    r.enter(0);
    r.click(0, 1);
    expect(placeAsset).not.toHaveBeenCalled();
    r.click(0, 2);
    expect(placeAsset).toHaveBeenCalledTimes(1);
    r.click(1, 0);
    expect(placeAsset).toHaveBeenLastCalledWith("b", "b.png", undefined);
  });

  it("is not added a second time by a double-click whose second press was dragged away", () => {
    const r = rows("a");
    r.enter(0);
    r.click(0, 1);
    // the click still goes to the row, which had the pointer
    r.click(0, 2, 400);
    expect(placeAsset).not.toHaveBeenCalled();
  });

  it("that slid under a double-click on another's Remove Asset is left alone", () => {
    const r = rows("a", "b");
    r.enter(0);
    r.remove(0, 1);
    expect(applyOp).toHaveBeenCalledTimes(1);
    // the browser says the pointer entered the row that is there now
    r.enter(1);
    r.remove(1, 2);
    r.click(1, 2);
    expect(applyOp).toHaveBeenCalledTimes(1);
    expect(placeAsset).not.toHaveBeenCalled();
  });

  it("the pointer never entered ignores its click, not a key's", () => {
    const r = rows("a", "b");
    r.enter(0);
    r.remove(1, 1);
    expect(applyOp).not.toHaveBeenCalled();
    r.remove(1, 0);
    expect(applyOp).toHaveBeenCalledTimes(1);
    // both clicks of a double-click on the row itself
    r.click(1, 1);
    r.click(1, 2);
    expect(placeAsset).not.toHaveBeenCalled();
    r.click(1, 0);
    expect(placeAsset).toHaveBeenCalledTimes(1);
  });

  it("is put on the Timeline by Enter however it got the focus, once, and the key goes no further", () => {
    const r = rows("a", { ...picture("b"), file: "missing" });
    expect(r.key(0, "Enter")).toBe(true);
    expect(r.key(0, "Enter", true)).toBe(true);
    expect(r.key(1, "Enter")).toBe(true);
    expect(placeAsset.mock.calls).toEqual([["a", "a.png", undefined]]);
  });

  it("has its clips selected by Shift+Enter, and is never added by it", () => {
    const at = { from: 0, duration: 10 };
    const clips = [
      { id: "one", component: "Image", props: { asset: "a" }, ...at },
      { id: "other", component: "Image", props: { asset: "b" }, ...at },
      { id: "two", component: "Image", props: { asset: "a" }, ...at, from: 20 },
    ];
    const project = {
      settings: { width: 10, height: 10, fps: 30, durationFrames: "fit", background: "#000000" },
      assets: ["a", "b", "c"].map((id) => ({ id, type: "image", path: `assets/${id}.png` })),
      tracks: [{ id: "v", name: "V", kind: "visual", clips }],
    };
    useStore.setState({ project: { fps: 30, load: { project } } as never });
    const reveal = vi.fn();
    const off = setTimelineViewport({ reveal } as never);
    try {
      const r = rows({ ...picture("a"), uses: 2 }, "c");
      const shiftEnter = (i: number, held = false) => r.key(i, "Enter", held, false, true);
      expect(shiftEnter(0)).toBe(true);
      expect(shiftEnter(0, true)).toBe(true);
      expect(useStore.getState().selection.clips).toEqual(["one", "two"]);
      expect(reveal.mock.calls).toEqual([["v", "two"]]);
      // no clip uses it: the selection stays, and the row's button doesn't hear the key either
      expect(shiftEnter(1)).toBe(true);
      expect(useStore.getState().selection.clips).toEqual(["one", "two"]);
      expect(placeAsset).not.toHaveBeenCalled();
    } finally {
      off();
      useStore.setState({ project: null });
    }
  });

  it("of a sound plays and stops by its button and P, once a press; no other row has either", () => {
    const sound = (id: string): AssetRow => ({ ...picture(id), kind: "audio" });
    const r = rows(sound("a"), "b", { ...sound("c"), file: "unreadable" });
    const playing = () => useStore.getState().playingAsset;
    expect(r.plays).toBe(1);
    r.enter(0);
    r.play(0, 1);
    r.play(0, 2);
    expect(playing()).toBe("a");
    expect(r.key(0, "p", true)).toBe(true);
    expect(playing()).toBe("a");
    expect(r.key(0, "p")).toBe(true);
    expect(playing()).toBeNull();
    expect(r.key(0, "Enter", false, ".k-assets-play")).toBe(true);
    expect(playing()).toBe("a");
    for (const other of [1, 2]) expect(r.key(other, "p")).toBe(true);
    expect(playing()).toBe("a");
    expect(placeAsset).not.toHaveBeenCalled();
    useStore.getState().playAsset(null);
  });

  it("asks by R for another file, and for its own while that is missing, which has a button too", () => {
    const [folder, name] = ["assets/images/b.png", "b.png"];
    const lost: AssetRow = { ...picture("b"), name, fullName: folder, uses: 2, file: "missing" };
    const cut: AssetRow = { ...picture("c"), kind: "audio", file: "unreadable" };
    const r = rows("a", lost, cut, { ...picture("d"), file: "arriving" });
    expect(r.finds).toEqual([`Find “${folder}”…`]);
    r.enter(1);
    r.find(0, 1);
    r.find(0, 2);
    const file = { asset: "b", type: "image", name: folder };
    expect(findFile.mock.calls).toEqual([[file]]);
    expect(r.key(1, "Enter", false, ".k-assets-find")).toBe(true);
    expect(r.key(1, "r")).toBe(true);
    expect(r.key(1, "r", true)).toBe(true);
    expect(findFile.mock.calls).toEqual([[file], [file], [file]]);
    expect(replaceFile).not.toHaveBeenCalled();
    // one that was just added has no file to replace yet
    for (const i of [0, 2, 3]) expect(r.key(i, "r")).toBe(true);
    expect(replaceFile.mock.calls).toEqual([
      [{ asset: "a", type: "image", name: "a.png" }],
      [{ asset: "c", type: "audio", name: "c.png" }],
    ]);
    expect(findFile).toHaveBeenCalledTimes(3);
    expect(placeAsset).not.toHaveBeenCalled();
  });

  it("has Enter on its Remove Asset press that, and nothing else", () => {
    const r = rows("a");
    expect(r.key(0, "Enter", false, ".k-assets-remove")).toBe(true);
    expect(r.key(0, "Enter", true, ".k-assets-remove")).toBe(true);
    expect(applyOp).toHaveBeenCalledTimes(1);
    expect(placeAsset).not.toHaveBeenCalled();
  });

  it("is removed by Delete wherever in it the focus is, and the key goes no further", () => {
    const r = rows("a", "b");
    expect(r.key(1, "Delete")).toBe(true);
    expect(applyOp).toHaveBeenCalledWith({ type: "removeAsset", payload: { asset: "b" } }, "you");
  });

  it("being dragged leaves its keys and its menu without effect, also before it is drawn anew", () => {
    // rendered once, so these are the handlers from before the drag, as for a key right after a move
    const r = rows({ ...picture("a"), kind: "audio" });
    const { off, pressed, move, esc } = page();
    // a menu asks where the pointer is
    const opened = vi.fn(() => 0);
    const nativeEvent = { pointerType: "mouse" };
    const menu = () =>
      r.menu(0, {
        preventDefault() {},
        nativeEvent,
        clientY: 0,
        get clientX() {
          return opened();
        },
      });
    try {
      r.press(0, pressed);
      move();
      for (const key of ["Delete", "Backspace", "Enter", "p", "r"])
        expect(r.key(0, key)).toBe(true);
      expect(applyOp).not.toHaveBeenCalled();
      expect(placeAsset).not.toHaveBeenCalled();
      expect(replaceFile).not.toHaveBeenCalled();
      expect(useStore.getState().playingAsset).toBeNull();
      expect(r.key(0, "ContextMenu")).toBe(true);
      menu();
      expect(opened).not.toHaveBeenCalled();
      // and they work again as soon as it is over
      expect(esc()).toBe(true);
      menu();
      expect(opened).toHaveBeenCalledTimes(1);
      r.key(0, "Delete");
      expect(applyOp).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it("in use is left by Delete, which says why once, however long the key is held", () => {
    useStore.setState({ toasts: [] });
    const r = rows({ ...picture("a"), uses: 2 });
    expect(r.key(0, "Delete")).toBe(true);
    expect(r.key(0, "Delete", true)).toBe(true);
    expect(applyOp).not.toHaveBeenCalled();
    expect(useStore.getState().toasts.map((x) => [x.tone, x.text])).toEqual([
      ["bad", "Couldn't remove a.png. Change or delete the 2 clips using it first."],
    ]);
  });
});

type Drag = ReturnType<typeof useRowDrag>;
function Probe({ to }: { to: Ref<Drag>; n: number }) {
  const drag = useRowDrag();
  useImperativeHandle(to, () => drag);
  return null;
}

describe("a drag", () => {
  it("ends when its row goes: no outline, no cursor, and Esc is the app's again", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const { doc, outline, off, button, pressed, move, esc } = page();
    const root = createRoot({
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: doc,
      addEventListener() {},
    } as unknown as HTMLDivElement);
    const drag = createRef<Drag>();
    const render = (n: number) =>
      act(async () => root.render(createElement(Probe, { to: drag, n })));
    const press = () => drag.current?.start(picture("a"), pressed as never);
    try {
      await render(1);
      press();
      await act(async () => move());
      expect(drag.current?.drag).toEqual({ key: "a", lands: true });
      button.isConnected = false;
      await render(2);
      expect(drag.current?.drag).toBeNull();
      expect(outline.at(-1)).toBeNull();
      expect(esc()).toBe(false);

      // a press that is no drag yet lets go too
      button.isConnected = true;
      press();
      button.isConnected = false;
      await render(3);
      expect(esc()).toBe(false);
      expect(placeAsset).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      off();
    }
  });
});
