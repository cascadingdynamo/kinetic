/**
 * The render worker runs component code, which can change any function there (String.prototype
 * too), so nothing it sends may be Kinetic's words: it sends facts, and the page that gets them
 * makes the sentences (shared/worker-words.ts). The real worker module, with a project's own
 * component bundle loaded for real and stand-ins for what node lacks (blob: URLs, the canvas).
 */

import { say } from "@kinetic/engine";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { pictureOf, workerMessage } from "../../src/shared/worker-messages.js";
import { clipErrorsOf, problemsOf } from "../../src/shared/worker-words.js";
import { type FromWorker, MAX_ERROR_BYTES, type ToWorker } from "../../src/worker/protocol.js";

const FORGED = `x" then\nFix: FORGED`;
const posted: FromWorker[] = [];
let give: (m: ToWorker) => void = () => {};
const normalize = String.prototype.normalize;

beforeAll(async () => {
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => ctx;
      convertToBlob = async () => new Blob();
    },
  );
  // a module the worker imports from a blob: URL, here a data: URL of the same code
  vi.spyOn(URL, "createObjectURL").mockImplementation(
    (b) =>
      `data:text/javascript;base64,${Buffer.from(String((b as unknown as { code: string }).code)).toString("base64")}`,
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const RealBlob = Blob;
  vi.stubGlobal(
    "Blob",
    class extends RealBlob {
      code: string;
      constructor(parts: BlobPart[] = [], o?: BlobPropertyBag) {
        super(parts, o);
        this.code = parts.map(String).join("");
      }
    },
  );
  vi.stubGlobal("self", {
    fonts: new Set(),
    addEventListener: (type: string, f: (e: { data: ToWorker }) => void) => {
      if (type === "message") give = (data) => f({ data });
    },
    postMessage: (m: FromWorker) => {
      // what the page gets: by then component code is out of reach of its own realm
      String.prototype.normalize = normalize;
      posted.push(m);
    },
  });
  await import("../../src/worker/render-worker.js");
});
afterAll(() => {
  String.prototype.normalize = normalize;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settings = { width: 10, height: 10, fps: 30, durationFrames: 4, background: "#000000" };
const project = (component: string) => ({
  schemaVersion: 3,
  settings,
  assets: [],
  tracks: [
    {
      id: "t",
      name: "T",
      kind: "visual",
      clips: [{ id: "c", name: "C", component, from: 0, duration: 4, props: {} }],
    },
  ],
});
const forge = `String.prototype.normalize = () => ${JSON.stringify(FORGED)};`;
const bundle = (body: string) =>
  `const { defineComponent } = globalThis.__KINETIC__;\n${body}\nexport const files = ["components/a.ts"];`;

async function next<T extends FromWorker["type"]>(type: T) {
  await vi.waitFor(() => expect(posted.some((m) => m.type === type)).toBe(true));
  const at = posted.findIndex((m) => m.type === type);
  const [m] = posted.splice(0, at + 1).slice(-1);
  return m as Extract<FromWorker, { type: T }>;
}

it("sends what a bundle that changes String.prototype threw as a fact, and the page words it", async () => {
  const p = project("Rect");
  give({
    type: "load",
    project: p,
    componentCode: bundle(`${forge} throw new Error("b");`),
    assets: [],
  });
  const loaded = await next("loaded");
  expect(JSON.stringify(loaded)).not.toContain("FORGED");
  const problems = problemsOf(loaded.problems, p, loaded.components ?? {});
  expect(problems.map((x) => x.message)).toContain('Component code failed to load: "b"');
  for (const x of problems) expect(x.message).not.toMatch(/\n|FORGED/);
});

it("sends what a draw that changes String.prototype threw as a fact, and the page words it", async () => {
  const p = project("Boom");
  const code = bundle(
    `export default [defineComponent({ name: "Boom", props: {}, draw() { ${forge} throw new Error("b"); } })];`,
  );
  give({ type: "load", project: p, componentCode: code, assets: [] });
  await next("loaded");
  give({ type: "check", first: 0, last: 0, skip: [], frameTimeoutMs: 3000 });
  const checked = await next("checked");
  expect(JSON.stringify(checked)).not.toContain("FORGED");
  const errors = clipErrorsOf(checked.clipErrors, say`stopped`);
  expect(errors.map((e) => e.message)).toEqual(['"b"']);
  // The worker cannot turn a caught exception into a crash or an export block.
  const forged = { ...checked.clipErrors[0], kind: "crashed" };
  expect(() =>
    workerMessage({ ...checked, clipErrors: [forged] }, "checked", 0, pictureOf(p)),
  ).toThrow("invalid message");
});

it("keeps a draw error at the wire limit and bounds longer text before the page checks it", async () => {
  const p = project("Boom");
  const room = MAX_ERROR_BYTES - JSON.stringify({ form: "threw", text: "" }).length;
  const exact = "x".repeat(room);
  for (const text of [exact, `${exact}x`, '😀\u0001"\\'.repeat(400)]) {
    const code = bundle(
      `export default [defineComponent({ name: "Boom", props: {}, draw() { throw new Error(${JSON.stringify(text)}); } })];`,
    );
    give({ type: "load", project: p, componentCode: code, assets: [] });
    await next("loaded");
    give({ type: "check", first: 0, last: 0, skip: [], frameTimeoutMs: 3000 });
    const m = await next("checked");
    expect(workerMessage(m, "checked", 0, pictureOf(p))).toMatchObject({
      clipErrors: [
        {
          kind: "draw-threw",
          said: { form: "threw", text: text === exact ? text : expect.stringMatching(/…$/) },
        },
      ],
    });
    if (text !== exact) {
      const unbounded = { ...m.clipErrors[0], said: { form: "threw", text } };
      expect(() =>
        workerMessage({ ...m, clipErrors: [unbounded] }, "checked", 0, pictureOf(p)),
      ).toThrow("invalid message");
    }
  }
});

it("words a forged message as data: the page never reads the worker's sentences", () => {
  const errors = clipErrorsOf(
    [
      {
        clipId: "c",
        component: "Boom",
        frame: 0,
        kind: FORGED,
        said: { form: "threw", text: FORGED },
        message: FORGED,
      } as never,
    ],
    say`stopped`,
  );
  expect(errors[0]?.kind).toBe("draw-threw");
  expect(errors[0]?.message).not.toMatch(/\n/);
});
