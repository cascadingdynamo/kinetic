import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardedWasmBundler } from "../../src/main/bundler/esbuild-wasm-guarded.js";
import { chooseBundler } from "../../src/main/bundler/index.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { RenderRecovery, recoveryFile } from "../../src/main/render-recovery.js";
import { type Driver, removeTestDir, startDriver } from "./electron-harness.js";

const here = dirname(fileURLToPath(import.meta.url));
const okFixture = join(here, "..", "fixtures", "ok");
// this file also bundles in the test process: with the built app's worker, as the app does
chooseBundler(guardedWasmBundler(join(here, "..", "..", "dist", "bundler-worker.cjs")));
const interFont = join(here, "..", "fixtures", "fonts", "Inter-Bold.ttf");

interface ClipErr {
  clipId: string;
  component: string;
  frame: number;
  message: string;
  kind: string;
}
interface Prob {
  severity: string;
  code: string;
  message: string;
  file?: string;
}
interface RenderResult {
  png: string;
  problems: Prob[];
  clipErrors: ClipErr[];
  ms: number;
}
interface ExportResult {
  ok: boolean;
  progress: [number, number][];
  problems?: Prob[];
  clipErrors?: ClipErr[];
  error?: { name: string; message: string };
}

function decode(b64: string): PNG {
  return PNG.sync.read(Buffer.from(b64, "base64"));
}
function pixel(png: PNG, x: number, y: number): string {
  const i = (png.width * y + x) * 4;
  const hex = (n: number | undefined) => (n ?? 0).toString(16).padStart(2, "0");
  return `#${hex(png.data[i])}${hex(png.data[i + 1])}${hex(png.data[i + 2])}`;
}

const tmpRoot = mkdtempSync(join(tmpdir(), "kinetic-rh-"));
const profile = join(tmpRoot, "profile");
let n = 0;
/** Writes a project folder: 200x200, 30 fps, 30 frames, black background, by default. */
function makeProject(o: {
  clips: Record<string, unknown>[][];
  components?: Record<string, string>;
  assets?: { id: string; type: string; path: string; bytes: Buffer }[];
  settings?: Record<string, unknown>;
}): string {
  const dir = join(tmpRoot, `p${n++}`);
  mkdirSync(join(dir, "components"), { recursive: true });
  for (const [name, src] of Object.entries(o.components ?? {})) {
    writeFileSync(join(dir, "components", `${name}.ts`), src);
  }
  for (const a of o.assets ?? []) {
    mkdirSync(dirname(join(dir, a.path)), { recursive: true });
    writeFileSync(join(dir, a.path), a.bytes);
  }
  const json = {
    schemaVersion: 1,
    settings: {
      width: 200,
      height: 200,
      fps: 30,
      durationFrames: 30,
      background: "#000000",
      ...o.settings,
    },
    assets: (o.assets ?? []).map(({ id, type, path }) => ({ id, type, path })),
    tracks: o.clips.map((clips, i) => ({ id: `t${i}`, name: `T${i}`, kind: "visual", clips })),
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify(json));
  return dir;
}
const clip = (id: string, component: string, extra: Record<string, unknown> = {}) => ({
  id,
  component,
  from: 0,
  duration: 30,
  props: {},
  ...extra,
});
const component = (name: string, body: string, top = "") =>
  `import { defineComponent } from "kinetic";\n${top}\nexport default defineComponent({ name: ${JSON.stringify(name)}, props: {}, ${body} });\n`;

/** Local server that counts every request: proof that component code never reaches the network. */
let server: Server;
let port = 0;
const hits: string[] = [];

let d: Driver;
beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url ?? "");
    res.setHeader("content-type", "text/javascript");
    res.setHeader("access-control-allow-origin", "*");
    res.end("export default 1;");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  d = await startDriver({ env: { KINETIC_USER_DATA: profile } });
});
afterAll(async () => {
  await d?.quit();
  await new Promise((r) => server?.close(r));
  removeTestDir(tmpRoot);
});

describe("RenderHost.renderFrame", () => {
  it("renders fixture ok/ frame 0 as a 1080x1920 PNG with the project background", async () => {
    const r = await d.call<RenderResult>({ cmd: "render", dir: okFixture, frame: 0 });
    const png = decode(r.png);
    expect([png.width, png.height]).toEqual([1080, 1920]);
    expect(pixel(png, 0, 0)).toBe("#101018");
    expect(pixel(png, 540, 960)).toBe("#ff5577");
    expect(r.clipErrors).toEqual([]);
  });

  it("draws a hidden track as nothing, the same frame as without it, as the Preview does (#55)", async () => {
    const fill = (name: string, color: string) =>
      component(
        name,
        `draw(ctx, _p, t) { ctx.fillStyle = "${color}"; ctx.fillRect(0, 0, t.width, t.height); }`,
      );
    const components = { Back: fill("Back", "#00ff00"), Front: fill("Front", "#ff0000") };
    const both = makeProject({ clips: [[clip("a", "Back")], [clip("b", "Front")]], components });
    const one = makeProject({ clips: [[clip("a", "Back")]], components });
    const render = async (dir: string) =>
      (await d.call<RenderResult>({ cmd: "render", dir, frame: 0 })).png;
    const shown = await render(both);
    const without = await render(one);
    expect(shown).not.toBe(without);
    // the Front track hidden (a version 3 file: version 1 had no such member)
    const file = join(both, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.schemaVersion = 3;
    json.tracks[1].hidden = true;
    writeFileSync(file, JSON.stringify(json));
    expect(await render(both)).toBe(without);
  });

  it("renders the same frame twice to identical PNG bytes", async () => {
    const a = await d.call<RenderResult>({ cmd: "render", dir: okFixture, frame: 15 });
    const b = await d.call<RenderResult>({ cmd: "render", dir: okFixture, frame: 15 });
    expect(a.png.length).toBeGreaterThan(100);
    expect(b.png).toBe(a.png);
  });

  it("stops a frozen draw() with the watchdog and still renders the other clips", async () => {
    const dir = makeProject({
      components: { Freeze: component("Freeze", "draw() { while (true) {} }") },
      clips: [
        [clip("frozen", "Freeze", { transform: { scale: 0.25 } })],
        [clip("bar", "Rect", { props: { w: 200, h: 40, fill: "#00ff00" }, transform: { y: -80 } })],
      ],
    });
    const r = await d.call<RenderResult>({ cmd: "render", dir, frame: 3 });
    expect(r.ms).toBeLessThan(10000);
    expect(r.clipErrors).toEqual([
      {
        clipId: "frozen",
        component: "Freeze",
        frame: 3,
        kind: "timed-out",
        message: "draw() took longer than 3000 ms and was stopped",
      },
    ]);
    const png = decode(r.png);
    expect(pixel(png, 100, 100)).toBe("#ff2d55");
    expect(pixel(png, 100, 20)).toBe("#00ff00");
    // the watchdog kill is a warning in the session log, not a crash report
    expect(await waitForLog(d.diagDir, /watchdog/)).toMatch(/"level":"warn"[^\n]*watchdog/);
  });

  it("keeps a frozen clip disabled while its code and project.json stay the same", async () => {
    const dir = makeProject({
      components: { Freeze: component("Freeze", "draw() { while (true) {} }") },
      clips: [[clip("stuck", "Freeze", { transform: { scale: 0.25 } })]],
    });
    const first = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(first.ms).toBeGreaterThanOrEqual(3000);
    expect(first.clipErrors.map((e) => e.message)).toEqual([
      "draw() took longer than 3000 ms and was stopped",
    ]);

    const second = await d.call<RenderResult>({ cmd: "render", dir, frame: 1 });
    expect(second.ms).toBeLessThan(2000);
    expect(second.clipErrors).toEqual([
      {
        clipId: "stuck",
        component: "Freeze",
        frame: 1,
        kind: "timed-out",
        message:
          "draw() was disabled after taking longer than 3000 ms; it runs again when its code or project.json changes",
      },
    ]);
    expect(pixel(decode(second.png), 100, 100)).toBe("#ff2d55");

    // a code change gives the clip another chance (here: it draws green now)
    writeFileSync(
      join(dir, "components", "Freeze.ts"),
      component(
        "Freeze",
        `draw(ctx, _p, t) { ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, t.width, t.height); }`,
      ),
    );
    const third = await d.call<RenderResult>({ cmd: "render", dir, frame: 2 });
    expect(third.clipErrors).toEqual([]);
    expect(pixel(decode(third.png), 100, 100)).toBe("#00ff00");
  });

  it("gives a frozen clip another chance when project.json changes, its code the same", async () => {
    const dir = makeProject({
      components: {
        Loop: `import { defineComponent, p } from "kinetic";
export default defineComponent({
  name: "Loop",
  props: { step: p.number({ default: 1 }) },
  draw(ctx, { step }) { for (let x = 0; x < 200; x += step) {} ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, 200, 200); },
});
`,
      },
      clips: [[clip("loop", "Loop", { props: { step: 0 } })]],
    });
    const first = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(first.clipErrors).toMatchObject([{ clipId: "loop", kind: "timed-out" }]);
    const file = join(dir, "project.json");
    writeFileSync(file, readFileSync(file, "utf8").replace('"step":0', '"step":1'));
    const second = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(second.clipErrors).toEqual([]);
    expect(pixel(decode(second.png), 100, 100)).toBe("#00ff00");
  });

  it("names the component whose file never finishes loading", async () => {
    const dir = makeProject({
      components: {
        Fine: component("Fine", "draw() {}"),
        Frozen: component("Frozen", "draw() {}", "for (;;) {}"),
      },
      clips: [[clip("fine", "Fine")]],
    });
    const r = await d.call<{ ok: boolean; ms: number; error?: { name: string; message: string } }>({
      cmd: "render-with-own-host",
      dir,
      frame: 0,
      stallTimeoutMs: 1500,
    });
    expect(r.error).toEqual({
      name: "RenderBlockedError",
      message: expect.stringMatching(
        /"components\/Frozen\.ts" didn't finish loading in 1\.5 s: a loop that never ends, or slow code outside draw/,
      ),
    });
    expect(r.ms).toBeLessThan(10_000);
  });

  /** Component code that works for `ms`. */
  const work = (ms: number) =>
    `for (const end = performance.now() + ${ms}; performance.now() < end; ) {}`;
  type OwnHost = { ok: boolean; error?: { message: string }; problems?: { message: string }[] };

  it("gives slow code outside draw the time that loading always had", async () => {
    const dir = makeProject({
      components: { Slow: component("Slow", "draw() {}", work(12_000)) },
      clips: [[clip("slow", "Slow")]],
    });
    const r = await d.call<OwnHost>({ cmd: "render-with-own-host", dir, frame: 0 });
    expect(r).toMatchObject({ ok: true, problems: [] });
  });

  it("counts only a file's own code: a file that throws doesn't hide behind slow assets", async () => {
    const bytes = PNG.sync.write(new PNG({ width: 2, height: 2 }));
    const dir = makeProject({
      components: {
        Broken: component(
          "Broken",
          "draw() {}",
          `const decode = createImageBitmap;
globalThis.createImageBitmap = (...a) => {
  ${work(3000)}
  return decode(...a);
};
throw new Error("no such thing");`,
        ),
      },
      clips: [[clip("b", "Broken")]],
      assets: [{ id: "pic", type: "image", path: "assets/pic.png", bytes }],
    });
    const call = { cmd: "render-with-own-host", dir, frame: 0, loadTimeoutMs: 1500 };
    const r = await d.call<OwnHost>(call);
    expect(r, r.error?.message).toMatchObject({ ok: true });
    expect(r.problems?.map((p) => p.message)).toContainEqual(
      expect.stringMatching(/failed to load: "no such thing"/),
    );
  });

  it("stops inside a frame, says which clips froze, and goes on past them next time", async () => {
    const freeze = component("Freeze", "draw() { while (true) {} }");
    const dir = makeProject({
      components: { Freeze: freeze },
      clips: ["a", "b", "c"].map((id) => [clip(id, "Freeze")]),
    });
    // each takes the watchdog 3 s: the first is stopped by then, the second not yet
    const r = await d.call<{
      ok: boolean;
      ms: number;
      error?: { name: string };
      stopped: string[];
    }>({ cmd: "render-stopped", dir, frame: 0, afterMs: 5000 });
    expect(r).toMatchObject({ ok: false, error: { name: "AbortError" }, stopped: ["a"] });
    // before the second one's watchdog could end it: two of 3 s, one after the other
    expect(r.ms).toBeLessThan(6000);
    const whole = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(whole.clipErrors.map((e) => [e.clipId, e.kind]).sort()).toEqual(
      ["a", "b", "c"].map((id) => [id, "timed-out"]),
    );
  });

  it("fails a job whose non-draw phase stalls (stallTimeoutMs)", async () => {
    const dir = makeProject({
      components: {
        Stall: component(
          "Stall",
          "draw() {}",
          "OffscreenCanvas.prototype.convertToBlob = () => new Promise(() => {});",
        ),
      },
      clips: [[clip("st", "Stall")]],
    });
    const r = await d.call<{ ok: boolean; ms: number; error?: { message: string } }>({
      cmd: "render-with-own-host",
      dir,
      frame: 0,
      stallTimeoutMs: 1500,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.message).toBe("rendering made no progress for 1500 ms while encoding the PNG");
    expect(r.ms).toBeLessThan(5000);
  });

  it("leaves out a component with a malformed prop schema and still renders the others", async () => {
    const dir = makeProject({
      components: {
        Good: component(
          "Good",
          'draw(ctx) { ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, 200, 200); }',
        ),
        Broken: `import { defineComponent, p } from "kinetic";\nexport default defineComponent({ name: "Broken", props: { title: p.text }, draw() {} });\n`,
      },
      // the broken clip's placeholder is drawn first, under the good clip
      clips: [[clip("broken", "Broken")], [clip("good", "Good")]],
    });
    const r = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    const build = r.problems.filter((p) => p.code === "component-build");
    expect(build).toEqual([
      expect.objectContaining({
        severity: "error",
        file: "components/Broken.ts",
        message: expect.stringContaining("prop 'title' is not a prop definition"),
      }),
    ]);
    expect(r.clipErrors.map((e) => [e.clipId, e.kind])).toEqual([["broken", "unknown-component"]]);
    expect(pixel(decode(r.png), 5, 5)).toBe("#00ff00");
  });

  it("refuses to render a project whose project file fails validation", async () => {
    const dir = makeProject({ clips: [], settings: { width: 0 } });
    await expect(d.call({ cmd: "render", dir, frame: 0 })).rejects.toThrow(
      /RenderBlockedError.*cannot be rendered/,
    );
  });

  it("reports Date.now() in draw() as an impure-call clip error", async () => {
    const dir = makeProject({
      components: { Clock: component("Clock", "draw() { Date.now(); }") },
      clips: [[clip("clock", "Clock")]],
    });
    const r = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(r.clipErrors.map((e) => [e.clipId, e.kind])).toEqual([["clock", "impure-call"]]);
    expect(pixel(decode(r.png), 100, 100)).toBe("#ff2d55");
  });

  it("draws text with a registered font asset and reports an invalid font as missing-asset", async () => {
    const dir = makeProject({
      assets: [
        { id: "good", type: "font", path: "assets/good.ttf", bytes: readFileSync(interFont) },
        { id: "bad", type: "font", path: "assets/bad.ttf", bytes: Buffer.from("not a font") },
      ],
      clips: [
        [
          clip("ok-text", "Text", {
            props: { text: "Hi", font: "good", size: 120, color: "#ffffff" },
            transform: { y: -50 },
          }),
        ],
        [
          clip("bad-text", "Text", {
            props: { text: "Hi", font: "bad", size: 40 },
            transform: { scale: 0.2, y: 60 },
          }),
        ],
      ],
    });
    const r = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(r.clipErrors.map((e) => [e.clipId, e.kind])).toEqual([["bad-text", "missing-asset"]]);
    const png = decode(r.png);
    expect(pixel(png, 100, 160)).toBe("#ff2d55");
    let white = 0;
    for (let y = 0; y < 100; y++)
      for (let x = 0; x < 200; x++) if (pixel(png, x, y) === "#ffffff") white++;
    expect(white).toBeGreaterThan(200);
  });
});

describe("RenderHost.checkFrames", () => {
  type Checked = {
    ok: boolean;
    frames: [number, ClipErr[]][];
    costs: [number, { ms: number; clips: [string, number][]; warmUp?: true }][];
    error?: { name: string };
  };
  const broken = () =>
    makeProject({
      components: {
        Throws: component(
          "Throws",
          "draw(_c, _p, t) { if (t.frame > 4) throw new Error('no ' + t.frame); }",
        ),
        Freeze: component("Freeze", "draw(_c, _p, t) { while (t.frame === 6) {} }"),
        Measure: component("Measure", "draw() {}, bounds() { while (true) {} }"),
      },
      clips: [
        [clip("throws", "Throws")],
        [clip("freezes", "Freeze")],
        [clip("measures", "Measure")],
      ],
    });

  it("finds what drawing each frame on its own finds, past clips that freeze", async () => {
    const [checked, drawn] = [broken(), broken()];
    const r = await d.call<Checked>({ cmd: "check", dir: checked, first: 3, last: 9 });
    const each: Checked["frames"] = [];
    for (let frame = 3; frame <= 9; frame++) {
      const one = await d.call<RenderResult>({ cmd: "render", dir: drawn, frame });
      each.push([frame, one.clipErrors]);
    }
    expect(r).toMatchObject({ ok: true });
    expect(r.frames).toEqual(each);
    expect(each.map(([, errors]) => errors.length)).toEqual([1, 1, 2, 3, 3, 3, 3]);
    expect(each[0]?.[1]).toMatchObject([{ clipId: "measures", kind: "timed-out" }]);
  });

  it("fails on a canvas larger than one can be, as drawing a frame does", async () => {
    const dir = makeProject({ clips: [[clip("bar", "Rect")]], settings: { width: 70_000 } });
    const drawn = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 }).then(
      () => undefined,
      (e: Error) => e.message,
    );
    const checked = await d.call<{ ok: boolean; error?: { message: string } }>({
      cmd: "check",
      dir,
      first: 0,
      last: 3,
    });
    expect(checked.ok).toBe(false);
    expect(checked.error?.message).toContain("The render worker stopped");
    expect(drawn).toContain(JSON.stringify(checked.error?.message));
  });

  it("times the drawing, and names the clips of a frame that takes longer than it has", async () => {
    const busy =
      "draw(c) { let n = 0; for (let i = 0; i < 3e7; i++) n += Math.sqrt(i); c.globalAlpha = n > 0 ? 1 : 0; }";
    const dir = makeProject({
      components: { Busy: component("Busy", busy) },
      clips: [[clip("bar", "Rect")], [clip("busy", "Busy")]],
      settings: { fps: 120 },
    });
    const r = await d.call<Checked>({ cmd: "check", dir, first: 0, last: 12 });
    // the first ten warm up
    expect(r.costs.filter(([, c]) => !c.warmUp).map(([frame]) => frame)).toEqual([10, 11, 12]);
    for (const [, { ms, clips }] of r.costs) {
      const of = Object.fromEntries(clips);
      expect(ms).toBeGreaterThan(1000 / 120);
      expect(of.busy).toBeGreaterThan(ms / 2);
      expect(of.bar).toBeLessThan(of.busy as number);
    }
  });

  it("stops when it is aborted, and the next job runs", async () => {
    const dir = makeProject({ clips: [[clip("bar", "Rect")]] });
    const r = await d.call<Checked>({ cmd: "check", dir, first: 0, last: 1e6, abortAt: 3 });
    expect(r).toMatchObject({ ok: false, error: { name: "AbortError" } });
    expect(r.frames.map(([frame]) => frame)).toEqual([0, 1, 2, 3]);
    expect(await d.call<Checked>({ cmd: "check", dir, first: 0, last: 1 })).toMatchObject({
      ok: true,
    });
  });
});

describe("RenderHost.componentTable (the operations' component table)", () => {
  it("is published after each load: the project's components with their props", async () => {
    const dir = makeProject({
      components: {
        Card: `import { defineComponent, p } from "kinetic";\nexport default defineComponent({ name: "Card", props: { title: p.text(), size: p.number({ min: 0 }) }, draw() {} });\n`,
      },
      clips: [[clip("c", "Card")]],
    });
    const r = await d.call<{ published: number; table: Record<string, Record<string, string>> }>({
      cmd: "component-table",
      dir,
    });
    expect(r.published).toBe(1);
    expect(r.table.Card).toEqual({ title: "text", size: "number" });
    expect(Object.keys(r.table)).toContain("Text");
  });

  it("is null when a component failed to compile", async () => {
    const dir = makeProject({
      components: {
        Broken: `import { defineComponent, p } from "kinetic";\nexport default defineComponent({ name: "Broken", props: { title: p.text }, draw() {} });\n`,
      },
      clips: [[clip("b", "Broken")]],
    });
    const r = await d.call<{ published: number; table: unknown }>({ cmd: "component-table", dir });
    expect(r).toEqual({ published: 1, table: null });
  });
});

describe("component code containment", () => {
  it("blocks fetch in draw() (impure-call) and at module top level (failed request)", async () => {
    const dir = makeProject({
      components: {
        TopFetch: component(
          "TopFetch",
          `draw(ctx, _p, t) { ctx.fillStyle = result === "blocked" ? "#00ff00" : "#0000ff"; ctx.fillRect(0, 0, t.width, t.height); }`,
          `const result = await fetch("http://127.0.0.1:${port}/top").then(() => "ok", () => "blocked");`,
        ),
        DrawFetch: component("DrawFetch", `draw() { fetch("http://127.0.0.1:${port}/draw"); }`),
      },
      clips: [[clip("top", "TopFetch")], [clip("df", "DrawFetch", { transform: { scale: 0.1 } })]],
    });
    const r = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(r.clipErrors.map((e) => [e.clipId, e.kind])).toEqual([["df", "impure-call"]]);
    expect(pixel(decode(r.png), 10, 10)).toBe("#00ff00");
    expect(hits).toEqual([]);
  });

  it("refuses a remote import at module top level: load problem and clip error, no network", async () => {
    const dir = makeProject({
      components: {
        Remote: component(
          "Remote",
          "draw() {}",
          `const urls = ["http://127.0.0.1:${port}/x.js", "https://example.com/x.js"];\nfor (const u of urls) await import(u);`,
        ),
      },
      clips: [[clip("rem", "Remote")]],
    });
    const r = await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    expect(r.problems.some((p) => p.code === "component-build" && p.severity === "error")).toBe(
      true,
    );
    expect(r.clipErrors.map((e) => [e.clipId, e.kind])).toEqual([["rem", "unknown-component"]]);
    expect(hits).toEqual([]);
  });

  it("reports an unhandled rejection in the worker as a worker crash", async () => {
    const dir = makeProject({
      components: {
        Rejecter: component(
          "Rejecter",
          "draw() {}",
          `Promise.reject(new Error("deliberate worker rejection"));`,
        ),
      },
      clips: [[clip("rj", "Rejecter")]],
    });
    await d.call<RenderResult>({ cmd: "render", dir, frame: 0 });
    const reports = await waitForReports(d.diagDir, (r) => r.proc === "worker");
    expect(reports[0]?.message).toContain("deliberate worker rejection");
  });
});

interface Report {
  kind: string;
  proc: string;
  message: string;
  details?: Record<string, unknown>;
}
function sessionLog(diagDir: string): string {
  return readdirSync(join(diagDir, "logs"))
    .map((f) => readFileSync(join(diagDir, "logs", f), "utf8"))
    .join("");
}
async function waitForLog(diagDir: string, re: RegExp): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const text = sessionLog(diagDir);
    if (re.test(text)) return text;
    await new Promise((r) => setTimeout(r, 100)); // wait-loop
  }
  return sessionLog(diagDir);
}
async function waitForReports(diagDir: string, pred: (r: Report) => boolean): Promise<Report[]> {
  const crashes = join(diagDir, "crashes");
  for (let i = 0; i < 50; i++) {
    const found = readdirSync(crashes)
      .filter((f) => existsSync(join(crashes, f, "report.json")))
      .map((f) => JSON.parse(readFileSync(join(crashes, f, "report.json"), "utf8")) as Report)
      .filter(pred);
    if (found.length > 0) return found;
    await new Promise((r) => setTimeout(r, 100)); // wait-loop
  }
  return [];
}

describe("RenderHost.exportMp4", () => {
  it("exports a 30-frame fixture as H.264 MP4, 1 s, 1080x1920", async () => {
    const out = join(mkdtempSync(join(tmpRoot, "out-")), "out.mp4");
    const r = await d.call<ExportResult>({ cmd: "export", dir: okFixture, out });
    expect(r.error).toBeUndefined();
    expect(r.progress.at(-1)).toEqual([30, 30]);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(`${out}.partial`)).toBe(false);
    const input = new Input({ source: new BufferSource(readFileSync(out)), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    expect(Math.abs((await input.computeDuration()) - 1)).toBeLessThanOrEqual(0.05);
    expect(track?.codec).toBe("avc");
    expect([track?.displayWidth, track?.displayHeight]).toEqual([1080, 1920]);
    const stats = await track?.computePacketStats();
    expect(stats?.packetCount).toBe(30);
    expect(stats?.averagePacketRate).toBeCloseTo(30, 1);
  });

  it("keeps the frames already encoded when a draw times out", async () => {
    const dir = makeProject({
      settings: { durationFrames: 7, fps: 24 },
      clips: [[clip("slow", "Slow", { duration: 7 })]],
      components: {
        Slow: component("Slow", "draw(_ctx,_props,time) { if(time.frame===3)while(true){} }"),
      },
    });
    const out = join(mkdtempSync(join(tmpRoot, "out-")), "out.mp4");
    const r = await d.call<ExportResult>({ cmd: "export", dir, out });
    expect(r.error).toBeUndefined();
    expect(r.clipErrors).toMatchObject([{ clipId: "slow", frame: 3, kind: "timed-out" }]);
    expect(r.progress).toEqual(Array.from({ length: 7 }, (_, i) => [i + 1, 7]));
    const input = new Input({ source: new BufferSource(readFileSync(out)), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    expect(await track?.computePacketStats()).toMatchObject({ packetCount: 7 });
    input.dispose();
  });

  it("writes one crash report for a rejection repeated on every frame", async () => {
    const dir = makeProject({
      components: {
        Leaky: component("Leaky", `draw() { Promise.reject(new Error("per-frame rejection")); }`),
      },
      clips: [[clip("lk", "Leaky")]],
    });
    const out = join(mkdtempSync(join(tmpRoot, "out-")), "out.mp4");
    const r = await d.call<ExportResult>({ cmd: "export", dir, out });
    expect(r.error).toBeUndefined();
    const log = await waitForLog(d.diagDir, /crash event repeated/);
    expect(log).toMatch(/"msg":"render host crash event repeated"[^\n]*"occurrences":30/);
    const reports = await waitForReports(d.diagDir, (x) => x.message.includes("per-frame"));
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: "rejection", proc: "worker" });
  });

  it("rejects with AbortError when aborted at frame 10 and leaves no files", async () => {
    const out = join(mkdtempSync(join(tmpRoot, "out-")), "out.mp4");
    const r = await d.call<ExportResult>({ cmd: "export", dir: okFixture, out, abortAt: 10 });
    expect(r.ok).toBe(false);
    expect(r.error?.name).toBe("AbortError");
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.partial`)).toBe(false);
  });

  it("removes the .partial a killed export left, and never a user's own file of that name", async () => {
    const out = join(mkdtempSync(join(tmpRoot, "out-")), "out.mp4");
    // a hard-killed export's placeholder (its pid no longer runs)
    writeFileSync(`${out}.partial`, "kinetic export in progress, pid 2147483646\n");
    const r = await d.call<ExportResult>({ cmd: "export", dir: okFixture, out });
    expect(r.error).toBeUndefined();
    expect(existsSync(out)).toBe(true);
    expect(existsSync(`${out}.partial`)).toBe(false);

    const mine = join(mkdtempSync(join(tmpRoot, "out-")), "out.mp4");
    writeFileSync(`${mine}.partial`, "my notes");
    const f = await d.call<ExportResult>({ cmd: "export", dir: okFixture, out: mine });
    expect(f.ok).toBe(false);
    expect(f.error?.message).toContain("isn't from an export");
    expect(f.progress).toEqual([]);
    expect(readFileSync(`${mine}.partial`, "utf8")).toBe("my notes");
    expect(existsSync(mine)).toBe(false);
  });

  it("fails before rendering when the destination folder is missing", async () => {
    const r = await d.call<ExportResult>({
      cmd: "export",
      dir: okFixture,
      out: "/nonexistent-dir/x.mp4",
    });
    expect(r.ok).toBe(false);
    expect(r.error?.message).toContain("cannot write");
    expect(r.progress).toEqual([]);
  });
});

describe("render host crashes", () => {
  it("draws the unaffected clip and refuses to export over an existing video", async () => {
    const dir = makeProject({
      components: { Panel: component("Panel", "draw() {}") },
      clips: [
        [clip("panel", "Panel", { transform: { scale: 0.25 } })],
        [clip("bar", "Rect", { props: { w: 200, h: 40, fill: "#00ff00" }, transform: { y: -80 } })],
      ],
    });
    const { componentCode } = await loadProjectFolder(dir);
    if (componentCode === null) throw new Error("test component did not build");
    // A separate process recorded a validated draw. No dangerous component code is necessary.
    new RenderRecovery(profile).lost(recoveryFile(dir, componentCode), {
      clipId: "panel",
      component: "Panel",
      frame: 3,
    });
    const frame = await d.call<RenderResult>({ cmd: "render", dir, frame: 10 });
    expect(frame.clipErrors).toMatchObject([{ kind: "crashed", clipId: "panel", frame: 10 }]);
    const picture = decode(frame.png);
    expect(pixel(picture, 100, 100)).toBe("#ff2d55");
    expect(pixel(picture, 100, 20)).toBe("#00ff00");
    const out = join(tmpRoot, "keep.mp4");
    writeFileSync(out, "keep");
    const result = await d.call<ExportResult>({ cmd: "export", dir, out });
    expect(result).toMatchObject({ ok: false, error: { name: "RenderBlockedError" } });
    expect(result.error?.message).toContain("Panel");
    expect(readFileSync(out, "utf8")).toBe("keep");
    expect(existsSync(`${out}.partial`)).toBe(false);
  });

  it("writes a renderer-gone report, rejects the pending job, and recovers", async () => {
    // a frozen draw keeps the job pending (watchdog: 3 s) while the renderer is crashed at 1 s
    const dir = makeProject({
      components: { Freeze: component("Freeze", "draw() { while (true) {} }") },
      clips: [[clip("frozen", "Freeze")]],
    });
    const r = await d.call<{ ok: boolean; error?: { message: string } }>({
      cmd: "crash-during-render",
      dir,
      frame: 0,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.message).toMatch(/render host (process )?(crashed|gone)/i);
    const reports = await waitForReports(d.diagDir, (x) => x.kind === "renderer-gone");
    expect(reports.map((x) => x.details?.reason)).toEqual(["killed"]);
    // Electron capture seam: crashReporter dumps go inside the diagnostics folder
    expect(existsSync(join(d.diagDir, "crashes", "native"))).toBe(true);

    const again = await d.call<RenderResult>({ cmd: "render", dir: okFixture, frame: 0 });
    expect(pixel(decode(again.png), 0, 0)).toBe("#101018");
  });

  it("waits out a cold host page held past the warm limit before its first frame", async () => {
    // v0.6.0's release smoke: Chromium held the page for 5 to 9 s while a cold GPU process started.
    const r = await d.call<{ ok: boolean; error?: { message: string } }>({
      cmd: "hold-cold-host-then-render",
      dir: okFixture,
      frame: 0,
      holdMs: 6500,
    });
    expect(r.error?.message).toBeUndefined();
    expect(r.ok).toBe(true);
  });

  it("detects a frozen host page by its missing heartbeat, fails the job and recovers", async () => {
    // A drawn frame warms the host: the 5 s limit applies, not the 30 s cold one.
    await d.call<RenderResult>({ cmd: "render", dir: okFixture, frame: 0 });
    const r = await d.call<{ ok: boolean; ms: number; error?: { message: string } }>({
      cmd: "hang-host-then-render",
      dir: okFixture,
      frame: 0,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.message).toMatch(/render host stopped responding/);
    expect(r.ms).toBeLessThan(7500);
    const reports = await waitForReports(
      d.diagDir,
      (x) => x.kind === "renderer-gone" && x.details?.reason === "unresponsive",
    );
    expect(reports).toHaveLength(1);

    const again = await d.call<RenderResult>({ cmd: "render", dir: okFixture, frame: 0 });
    expect(pixel(decode(again.png), 0, 0)).toBe("#101018");
  });
});
