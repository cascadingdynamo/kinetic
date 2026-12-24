/** The workers behind the draft review's picture (#401): which are started, what they draw, and that
    each one ends together with the render main holds for it. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DraftPreview, DraftReview, DraftVersion } from "../../src/shared/bridge.js";
import { draftPictures, type Wanted } from "../../src/ui/drafts/pictures.js";
import { soloTracks } from "../../src/ui/solo.js";

type Frame = {
  n: number;
  answer(): Promise<void>;
  fail(e: Error): Promise<void>;
  close: () => void;
};
const made = vi.hoisted(() => ({ workers: [] as unknown[] }));
interface Fake {
  id: number;
  frames: Frame[];
  disposed: boolean;
  loaded: { project: { tracks: unknown[] } };
}
const workers = made.workers as Fake[];
vi.mock("../../src/ui/preview/worker-client.js", () => ({
  isSuperseded: () => false,
  PreviewWorker: class {
    id: number;
    frames: Frame[] = [];
    disposed = false;
    constructor(o: { snapshotId: number }) {
      this.id = o.snapshotId;
      made.workers.push(this);
    }
    loaded: unknown;
    load = async (load: unknown) => {
      this.loaded = load;
      return { problems: [] };
    };
    frame = (n: number) =>
      new Promise((resolve, reject) => {
        const close = vi.fn();
        this.frames.push({
          n,
          close,
          answer: () => {
            resolve({ bitmap: { width: 20, height: 10, n, close }, clipErrors });
            return tick();
          },
          fail: (e) => {
            reject(e);
            return tick();
          },
        });
      });
    dispose() {
      this.disposed = true;
    }
  },
}));

let tracks: object[] = [];
/** What the worker says of the frames it draws. */
let clipErrors: unknown[] = [];
vi.mock("../../src/ui/solo.js", () => ({ soloTracks: vi.fn(() => []) }));
const tick = () => new Promise<void>((done) => setTimeout(done));
const review = (project = "p1", components = 1) =>
  ({ revision: "r1", project, components, steps: [], calls: [] }) as unknown as DraftReview;
const painted = vi.fn();
const canvas = {
  getContext: () => ({ transferFromImageBitmap: painted }),
} as unknown as HTMLCanvasElement;

let ids: number;
let held: Set<number>;
let lengths: Record<DraftVersion, number>;
let rates: Record<DraftVersion, number>;
let asked: DraftVersion[];
/** What main answers instead of the version asked for. */
let answer: (version: DraftVersion) => Partial<DraftPreview> | { refusal: { code: string } };
let begins: boolean[];
let undrawable: ReturnType<typeof vi.fn>;
let stale: ReturnType<typeof vi.fn>;
let pictures: ReturnType<typeof draftPictures>;
let shownNow: Wanted;
const bridge = {
  previewDraft: async (_a: string, _i: string, _r: string, _c: unknown, version: DraftVersion) => {
    asked.push(version);
    const previewId = ++ids;
    const other = answer(version);
    if (!("refusal" in other) && other.load !== null) held.add(previewId);
    const load = {
      previewId,
      project: {
        settings: { fps: rates[version], durationFrames: lengths[version] || "fit" },
        tracks,
      },
    };
    return "refusal" in other
      ? other
      : { revision: "r1", project: shownNow.review.project, components: 1, load, ...other };
  },
  beginSnapshot: vi.fn(async (_id: number, _frame: number) => begins.shift() ?? true),
  endSnapshot: (id: number) => held.delete(id),
  endDraftPreview: vi.fn(),
};
const show = async (part: Partial<Wanted> = {}) => {
  shownNow = { ...shownNow, ...part };
  pictures.show(shownNow);
  await tick();
};
const on = () => pictures.get().shown;

beforeEach(() => {
  ids = 0;
  clipErrors = [];
  tracks = [];
  held = new Set();
  lengths = { current: 100, draft: 150 };
  rates = { current: 30, draft: 30 };
  asked = [];
  answer = () => ({});
  begins = [];
  undrawable = vi.fn();
  stale = vi.fn();
  workers.length = 0;
  vi.stubGlobal("window", { kinetic: { project: bridge } });
  pictures = draftPictures({ agent: "Agent", id: "a" }, { undrawable, stale } as never);
  pictures.attach(canvas);
  shownNow = {
    review: review(),
    files: 1,
    choices: [],
    version: "draft",
    frame: 40,
    fps: 30,
    draft: true,
  };
});
afterEach(() => {
  pictures.end();
  // whatever a test did, nothing is left in main
  expect(held).toEqual(new Set());
  expect(workers.every((w) => w.disposed)).toBe(true);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("starts one worker for each version, the one shown first, and none for a frame", async () => {
  await show();
  await tick();
  expect(asked).toEqual(["draft", "current"]);
  expect(pictures.get().timings).toEqual({
    current: { fps: 30, length: 100 },
    draft: { fps: 30, length: 150 },
  });
  await workers[0]?.frames[0]?.answer();
  expect(on()).toMatchObject({ version: "draft", frame: 40, width: 20, height: 10 });
  await show({ version: "current" });
  expect(on()?.version).toBe("draft");
  await workers[1]?.frames[0]?.answer();
  expect(on()).toMatchObject({ version: "current", frame: 40 });
  await show({ frame: 41 });
  await show({ version: "draft" });
  expect([asked.length, workers.length]).toEqual([2, 2]);
  expect(workers.map((w) => w.frames.map((f) => f.n))).toEqual([
    [40, 41],
    [40, 41],
  ]);
});

it("never paints a version that isn't shown any more, and closes its picture", async () => {
  await show();
  const late = workers[0]?.frames[0];
  await show({ version: "current" });
  await late?.answer();
  expect(painted).not.toHaveBeenCalled();
  expect(late?.close).toHaveBeenCalled();
});

it("ends only the draft's worker on a choice, and keeps the old picture until the new one", async () => {
  await show();
  await workers[0]?.frames[0]?.answer();
  const before = on();
  await show({ draft: false });
  expect(workers.map((w) => w.disposed)).toEqual([true, false]);
  expect(on()).toBe(before);
  await show({ draft: true, choices: ["skip"], review: review() });
  expect(asked).toEqual(["draft", "current", "draft"]);
  expect(pictures.get().draft?.key).not.toBe(before?.key);
  await workers[2]?.frames[0]?.answer();
  expect(on()?.key).toBe(pictures.get().draft?.key);
});

it("draws main's document as it is: a solo in the Preview hides no track here", async () => {
  vi.mocked(soloTracks).mockReturnValue(["title"]);
  tracks = ["title", "box"].map((id) => ({ id, kind: "visual", clips: [] }));
  await show();
  expect(workers.map((w) => w.loaded.project.tracks)).toEqual([tracks, tracks]);
});

it("asks for neither again when a new review is made of the same", async () => {
  await show();
  await show({ review: review() });
  expect(asked).toHaveLength(2);
});

it("asks for both again for another project", async () => {
  await show();
  await show({ review: review("p2") });
  await tick();
  expect(asked).toHaveLength(4);
  expect(workers.map((w) => w.disposed)).toEqual([true, true, false, false]);
});

it("asks for both again when the project's files were read again, with the same project.json", async () => {
  await show();
  await workers[0]?.frames[0]?.answer();
  await show({ files: 2 });
  // an image or a component's code can be another one: what is on the canvas is the old picture
  expect(on()?.key).not.toBe(pictures.get().draft?.key);
  await tick();
  expect(asked).toEqual(["draft", "current", "draft", "current"]);
  expect(workers.map((w) => w.disposed)).toEqual([true, true, false, false]);
});

it("counts the pictures that came, not the frames", async () => {
  await show();
  await workers[0]?.frames[0]?.answer();
  await show({ frame: 41 });
  await workers[0]?.frames[1]?.answer();
  expect(pictures.get().arrived).toEqual({ version: "draft", nth: 1 });
  await show({ version: "current" });
  await workers[1]?.frames[0]?.answer();
  expect(pictures.get().arrived).toEqual({ version: "current", nth: 2 });
});

it("says which clips of the frame on the canvas failed", async () => {
  clipErrors = [{ clipId: "title", message: "boom" }];
  await show();
  await workers[0]?.frames[0]?.answer();
  expect(on()).toMatchObject({ frame: 40, errors: clipErrors });
  clipErrors = [];
  await show({ frame: 41 });
  await workers[0]?.frames[1]?.answer();
  expect(on()).toMatchObject({ frame: 41, errors: [] });
});

it("draws no frame past a version's end, and none of an empty video", async () => {
  lengths = { current: 0, draft: 150 };
  await show({ version: "current", frame: 120 });
  await tick();
  expect(workers).toHaveLength(1);
  expect(pictures.get().current).toMatchObject({ length: 0, ready: true });
  await show({ version: "draft", frame: 150 });
  expect(workers[0]?.frames).toEqual([]);
  // it began with a frame it has
  expect(bridge.beginSnapshot).toHaveBeenCalledWith(expect.anything(), 120);
});

it("draws the moment asked for in a version of another frame rate, from its first picture on", async () => {
  lengths = { current: 100, draft: 300 };
  rates = { current: 30, draft: 60 };
  await show();
  expect(bridge.beginSnapshot).toHaveBeenNthCalledWith(1, expect.anything(), 80);
  await workers[0]?.frames[0]?.answer();
  expect(on()).toMatchObject({ version: "draft", frame: 80 });
  await tick();
  // the same moment, now in the draft's own frames
  await show({ version: "current", frame: 80, fps: 60 });
  expect(workers.map((w) => w.frames.map((f) => f.n))).toEqual([[80], [40]]);
  // the same number at another rate is another moment
  await workers[1]?.frames[0]?.answer();
  await show({ frame: 80, fps: 30 });
  expect(workers[1]?.frames.map((f) => f.n)).toEqual([40, 80]);
});

it("says why the draft can't be drawn, and draws Current", async () => {
  answer = (v) => (v === "draft" ? { load: null, problem: "Broken.ts: no" } : {});
  await show();
  await tick();
  expect(undrawable).toHaveBeenCalledWith(shownNow.review, "drafts.undrawable", "Broken.ts: no");
  await show({ version: "current", draft: false });
  await workers[0]?.frames[0]?.answer();
  expect(on()?.version).toBe("current");
  expect(asked).toEqual(["draft", "current"]);
});

it("says that the draft crashed the page before, and doesn't draw it", async () => {
  answer = (v) => (v === "draft" ? { load: null, crashed: true } : {});
  await show();
  expect(undrawable).toHaveBeenCalledWith(shownNow.review, "drafts.crashed", "");
  expect(workers).toHaveLength(1);
});

it("says so when drawing breaks off later", async () => {
  await show();
  await workers[0]?.frames[0]?.fail(new Error("stopped"));
  expect(undrawable).toHaveBeenCalledWith(shownNow.review, "drafts.undrawable", "stopped");
  expect(workers[0]?.disposed).toBe(true);
});

it("asks once more when a crash was recorded meanwhile, then says that drawing is paused", async () => {
  begins = [false];
  await show();
  await tick();
  expect(asked.slice(0, 2)).toEqual(["draft", "draft"]);
  expect(undrawable).not.toHaveBeenCalled();
  pictures.end();
  begins = [false, false];
  await show();
  await tick();
  expect(undrawable).toHaveBeenCalledWith(shownNow.review, "drafts.paused", "");
});

it.each([
  ["another component table", { components: 2 }],
  ["another project", { project: "p9" }],
  ["a draft that changed", { refusal: { code: "draft.changed" } }],
])("draws nothing of %s: a new review, and only once", async (_, other) => {
  answer = () => other;
  await show();
  expect(stale).toHaveBeenCalledTimes(1);
  expect(workers).toEqual([]);
  expect(undrawable).not.toHaveBeenCalled();
  await show({ review: review() });
  expect(stale).toHaveBeenCalledTimes(1);
  expect(undrawable).toHaveBeenCalledWith(shownNow.review, "draft.changed", "");
});

it("tells main when the review ends, not when only a version does", async () => {
  await show();
  await show({ choices: ["skip"], review: review() });
  expect(bridge.endDraftPreview).not.toHaveBeenCalled();
  pictures.end();
  expect(bridge.endDraftPreview).toHaveBeenCalledOnce();
});

it("releases an answer that comes after the dialog closed", async () => {
  pictures.show(shownNow);
  pictures.end();
  await tick();
  expect(workers).toEqual([]);
});
