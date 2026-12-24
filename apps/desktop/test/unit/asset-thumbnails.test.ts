/** The Assets panel's thumbnails (`panels/assets/thumbnails.ts`): what is decoded, and closed. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  drawFont,
  drawImage,
  fitThumb,
  KEEP,
  resetThumbs,
  setThumbIo,
  type Thumb,
  wantThumb,
} from "../../src/ui/panels/assets/thumbnails.js";
import { useStore } from "../../src/ui/store.js";

let decodes: number[];
let closed: number[];
let running: number;
let most: number;
/** While set, a decode waits for it. */
let gate: Promise<void> | null;

const bitmap = (n: number) => ({ width: 1, height: 1, close: () => void closed.push(n) }) as Thumb;
/** A picture whose bytes are the number `n`; a new array each time, as after a reload. */
const picture = (n: number) => ({
  id: `p${n}`,
  kind: "image" as const,
  bytes: Uint8Array.from([n >> 8, n & 255]),
  contentHash: `hash${n}`,
});
const made = (n: number) =>
  new Promise<Thumb>((resolve) => {
    wantThumb(picture(n), resolve);
  });
const playing = (on: boolean) =>
  useStore.setState((s) => ({ playback: { ...s.playback, playing: on } }));
const crashPaused = (on: boolean) =>
  useStore.setState({
    project: on ? ({ load: { assets: [], recovery: { unknown: 2 } } } as never) : null,
  });
/** Every step that can go on without the gate has. */
const settled = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  resetThumbs();
  decodes = [];
  closed = [];
  running = most = 0;
  gate = null;
  const draw = async (bytes: Uint8Array) => {
    const n = ((bytes[0] ?? 0) << 8) + (bytes[1] ?? 0);
    decodes.push(n);
    most = Math.max(most, ++running);
    await gate;
    running--;
    if (n === 999) throw new Error("no picture");
    return bitmap(n);
  };
  setThumbIo({ image: draw, font: draw });
});
afterEach(() => {
  playing(false);
  crashPaused(false);
  resetThumbs();
  vi.unstubAllGlobals();
});

describe("the Assets panel's thumbnails", () => {
  it("makes one at a time, and none again for the same bytes", async () => {
    await Promise.all([made(1), made(2), made(3), made(1)]);
    expect(decodes).toEqual([1, 2, 3]);
    expect(most).toBe(1);
    await made(2);
    expect(decodes).toEqual([1, 2, 3]);
  });

  it("knows the same bytes by main's hash, and draws them anew as another kind", async () => {
    await made(1);
    await new Promise((r) => wantThumb({ ...picture(1), id: "copy", bytes: new Uint8Array(2) }, r));
    expect(decodes).toEqual([1]);
    await new Promise((r) => wantThumb({ ...picture(1), kind: "font" }, r));
    expect(decodes).toEqual([1, 1]);
  });

  it("draws one that is kept at once, before the row is painted", async () => {
    const asset = picture(1);
    await new Promise((r) => wantThumb(asset, r));
    const draw = vi.fn();
    wantThumb(asset, draw);
    expect(draw).toHaveBeenCalledOnce();
  });

  it("makes nothing for rows that left before their turn", async () => {
    let go = () => {};
    gate = new Promise((r) => {
      go = r;
    });
    const draws = Array.from({ length: 200 }, () => vi.fn());
    const drops = draws.map((draw, n) => wantThumb(picture(n), draw));
    await settled();
    for (const drop of drops.slice(0, -1)) drop();
    go();
    await vi.waitFor(() => expect(draws[199]).toHaveBeenCalledOnce());
    expect(decodes).toEqual([0, 199]);
    expect(draws[0]).not.toHaveBeenCalled();
  });

  it("starts nothing while the Preview plays, and goes on after", async () => {
    playing(true);
    const draw = vi.fn();
    wantThumb(picture(1), draw);
    await settled();
    expect(decodes).toEqual([]);
    playing(false);
    await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
  });

  it("starts nothing while a crash has paused the Preview, and goes on after", async () => {
    crashPaused(true);
    const draw = vi.fn();
    wantThumb(picture(1), draw);
    await settled();
    expect(decodes).toEqual([]);
    crashPaused(false);
    await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
  });

  it("keeps a set number and closes the one unused longest", async () => {
    for (let n = 0; n < KEEP; n++) await made(n);
    expect(closed).toEqual([]);
    await made(0); // used again
    await made(500);
    expect(closed).toEqual([1]);
    await made(0);
    expect(decodes.filter((n) => n === 0)).toHaveLength(1);
  });

  it("a file that can't be decoded has none, and is tried again only after a reload", async () => {
    const asset = picture(999);
    const ask = () => new Promise<Thumb>((r) => wantThumb(asset, r));
    expect(await ask()).toBeNull();
    expect(await ask()).toBeNull();
    expect(decodes).toEqual([999]);
    // low memory passes: the next load's asset is another object
    expect(await made(999)).toBeNull();
    expect(decodes).toEqual([999, 999]);
    expect(await made(1)).not.toBeNull();
  });
});

describe("decoding a picture", () => {
  it("fits it in the row's place, never enlarged", () => {
    expect(fitThumb({ width: 6000, height: 8000 })).toEqual([42, 56]);
    expect(fitThumb({ width: 8000, height: 10 })).toEqual([88, 1]);
    expect(fitThumb({ width: 16, height: 16 })).toEqual([16, 16]);
  });

  /** The browser's decoders for a picture of this shown size; `asked` is what they were asked. */
  function browser(width: number, height: number) {
    const asked: object[] = [];
    const shut: string[] = [];
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = width;
        naturalHeight = height;
        onload = () => {};
        set src(_: string) {
          queueMicrotask(() => this.onload());
        }
      },
    );
    vi.stubGlobal(
      "ImageDecoder",
      class {
        constructor({ data: _, ...init }: { data: unknown }) {
          asked.push(init);
        }
        decode = async () => ({ image: { close: () => shut.push("frame") } });
        close = () => shut.push("decoder");
      },
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(
          readonly width: number,
          readonly height: number,
        ) {}
        getContext = () => ({ drawImage: () => {} });
        transferToImageBitmap = () => ({
          width: this.width,
          height: this.height,
          close: () => {},
        });
      },
    );
    vi.stubGlobal("createImageBitmap", async (_: Blob, o: object) => {
      asked.push(o);
      return { close: () => {} };
    });
    return { asked, shut };
  }
  const JPEG = Uint8Array.from([0xff, 0xd8, 0xff]);

  it("asks for a 48-megapixel JPEG at an eighth a side, and closes what it opened", async () => {
    const { asked, shut } = browser(6000, 8000);
    expect(await drawImage(JPEG)).toMatchObject({ width: 42, height: 56 });
    expect(asked).toEqual([{ type: "image/jpeg", desiredWidth: 750, desiredHeight: 1000 }]);
    expect(shut).toEqual(["frame", "decoder"]);
  });

  it("hands a file's own bytes to the browser, copying none itself", async () => {
    browser(400, 200);
    resetThumbs(); // the page's own decoders
    const files = [JPEG.slice(), Uint8Array.from([0x89, 0x50])];
    const copies = files.map((bytes) => vi.spyOn(bytes, "slice"));
    for (const [n, bytes] of files.entries()) {
      const asset = { id: "p", kind: "image" as const, bytes, contentHash: `file${n}` };
      const thumb = await new Promise((r) => wantThumb(asset, r));
      expect(thumb).not.toBeNull();
    }
    for (const copy of copies) expect(copy).not.toHaveBeenCalled();

    const font = Uint8Array.from([0, 1]);
    const given = vi.fn();
    vi.stubGlobal("document", {});
    vi.stubGlobal(
      "FontFace",
      class {
        constructor(_: string, source: unknown) {
          given(source);
        }
        load = () => Promise.reject(new Error("not a font"));
      },
    );
    await expect(drawFont(font)).rejects.toThrow("not a font");
    expect(given.mock.calls[0]?.[0]).toBe(font);
  });

  it("asks for the smallest eighths no smaller than the thumbnail", async () => {
    const { asked } = browser(400, 200);
    await drawImage(JPEG);
    expect(asked).toEqual([{ type: "image/jpeg", desiredWidth: 100, desiredHeight: 50 }]);
  });

  it("has other pictures made small by the browser", async () => {
    const { asked } = browser(800, 560);
    await drawImage(Uint8Array.from([0x89, 0x50]));
    expect(asked).toEqual([{ resizeWidth: 80, resizeHeight: 56, resizeQuality: "medium" }]);
  });
});
