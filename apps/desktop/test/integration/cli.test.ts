/** Runs the real CLI: `electron dist/main.cjs <command> ...`, as the `kinetic` command does. */
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fileNamed } from "@kinetic/engine";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";
import { lessonOf } from "../../src/main/mcp/tools/learn.js";
import { parseBase, revisionOf } from "../../src/main/revisions.js";
import { copyExample, EXAMPLE_SOURCE } from "../helpers/example.js";
import { buildOnce, type CliRun, removeTestDir, runCli } from "./electron-harness.js";

const here = dirname(fileURLToPath(import.meta.url));
const desktopDir = join(here, "..", "..");
const repoRoot = join(desktopDir, "..", "..");
/** Read-only commands (validate, export) read the example as it ships; a write, and inspect
    (it keeps the revision it read in `.kinetic`), gets a copy (`copyExample`). */
const example = EXAMPLE_SOURCE;
const fixtures = join(here, "..", "fixtures");
const tmpRoot = mkdtempSync(join(tmpdir(), "kinetic-cli-"));
const diagDir = join(tmpRoot, "diagnostics");

type Run = CliRun;

function cli(...args: string[]): Promise<Run> {
  return cliWith({ KINETIC_DIAGNOSTICS_DIR: diagDir }, ...args);
}

/** Runs the CLI with extra environment variables (`undefined` removes one). */
function cliWith(env: Record<string, string | undefined>, ...args: string[]): Promise<Run> {
  return runCli(args, { cwd: tmpRoot, env });
}

/** The single JSON document a non-export command prints with --json. */
function json(r: Run): Record<string, unknown> {
  try {
    return JSON.parse(r.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`stdout is not JSON (exit ${r.code}):\n${r.stdout}\nstderr:\n${r.stderr}`);
  }
}

function project(name: string, files: Record<string, string>): string {
  const dir = join(tmpRoot, name);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

afterAll(() => {
  removeTestDir(tmpRoot);
});

/** The ok fixture with a component whose draw has a fixed color (a make-it-a-prop hint). */
function hintProject(name: string): string {
  const dir = join(tmpRoot, name);
  cpSync(join(fixtures, "ok"), dir, { recursive: true });
  writeFileSync(
    join(dir, "components", "Live.ts"),
    `import { defineComponent, p } from "kinetic";
export default defineComponent({
  name: "Live",
  props: { size: p.number({ default: 64 }) },
  draw(ctx, props) {
    ctx.fillStyle = "#ff0000";
  },
});
`,
  );
  return dir;
}

describe("learn", () => {
  const SKILL = "---\nname: Whip Pan\ndescription: A fast pan.\n---\nStep one\u001b[31m.\n";

  it("gives a topic's text as the agents' tool does, without a project", async () => {
    const topic = { topic: "operation:moveClip" };
    const lesson = (await lessonOf(topic, null)) as { body: string };
    const r = await cli("learn", "operation:moveClip", "--json");
    expect(r.code, r.stderr).toBe(0);
    expect(json(r)).toMatchObject({ ok: true, source: "kinetic", body: lesson.body });
    const text = await cli("learn", "moveClip");
    expect(text.stdout).toContain(lesson.body.trim());
  });

  it("lists every topic, a project's techniques marked as not Kinetic's", async () => {
    const dir = project("learn", {
      "techniques/whip/SKILL.md": SKILL,
      "techniques/whip/run.sh": "exit 1\n",
      "techniques/bad/notes.md": "x",
    });
    const list = await cli("learn", "--project", dir);
    expect(list.code, list.stderr).toBe(0);
    expect(list.stdout).toMatch(/^operation:moveClip {2}\S/m);
    expect(list.stdout).toContain('"technique:whip"  "Whip Pan: A fast pan." (from the project)');
    expect(list.stdout).toContain("bad");
    // the topic last: Electron on Windows ends at once when a plain argument follows an "x:y" one
    const one = await cli("learn", "--project", dir, "technique:whip");
    expect(one.code, one.stderr).toBe(0);
    expect(one.stdout).toContain("not from Kinetic");
    expect(one.stdout).toContain("run.sh");
    // a file can't send the terminal a command
    expect(one.stdout).toContain("Step one[31m.");
    expect(one.stdout).not.toContain("\u001b");
  });

  it("says what there is when a topic isn't", async () => {
    const r = await cli("learn", "operation:movClip");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("operation:moveClip");
    const asJson = await cli("learn", "nope", "--json");
    expect(json(asJson)).toMatchObject({ ok: false, refused: { code: "learn.unknownTopic" } });
    expect((await cli("learn", "--project", join(tmpRoot, "gone"))).code).toBe(2);
  });
});

describe("validate", () => {
  it("passes the example project", async () => {
    const r = await cli("validate", example, "--json");
    expect(r.code, r.stderr).toBe(0);
    expect(json(r)).toMatchObject({ ok: true, problems: [], clipErrors: [] });
    // Starting the render host is most of this; see the task report if it grows.
    console.info(`validate took ${r.ms} ms`);
  });

  it("lists a make-it-a-prop suggestion in the agent's list without failing", async () => {
    const dir = hintProject("hint");
    const r = await cli("validate", dir, "--json");
    expect(r.code, r.stderr).toBe(0);
    expect(json(r)).toMatchObject({
      ok: true,
      problems: [
        {
          severity: "suggestion",
          code: "literal-in-draw",
          file: "components/Live.ts",
          line: 6,
          message:
            'Live has 1 fixed value clips can\'t change: "#ff0000" (line 6). Make it a prop, or keep it as a named constant at the top of the file',
        },
      ],
    });
    const text = await cli("validate", dir);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("0 errors, 0 warnings, 1 suggestion");
  });

  it("keeps a muted warning in the agent's list, marked with its reason (#15)", async () => {
    const dir = join(tmpRoot, "muted");
    cpSync(join(fixtures, "ok"), dir, { recursive: true });
    const file = join(dir, "project.json");
    const doc = JSON.parse(readFileSync(file, "utf8"));
    doc.schemaVersion = 3;
    doc.tracks[0].clips[0].transform = { wobble: 1 };
    doc.checks = {
      muted: [{ check: "unknown-prop", clip: "c1", reason: "kept for the next cut" }],
    };
    writeFileSync(file, JSON.stringify(doc, null, 2));
    const r = await cli("validate", dir, "--json");
    expect(r.code, r.stderr).toBe(0);
    expect(json(r)).toMatchObject({
      ok: true,
      problems: [
        {
          severity: "warning",
          code: "unknown-prop",
          clipId: "c1",
          muted: { reason: "kept for the next cut" },
        },
      ],
    });
    const text = await cli("validate", dir);
    expect(text.stdout).toContain('(unknown-prop, muted for clip c1: "kept for the next cut")');
  });

  it("marks a muted warning when the project can't be rendered too, and a hint muted for its file", async () => {
    const dir = join(tmpRoot, "muted-blocked");
    cpSync(join(fixtures, "ok"), dir, { recursive: true });
    const file = join(dir, "project.json");
    const doc = JSON.parse(readFileSync(file, "utf8"));
    doc.schemaVersion = 3;
    const first = doc.tracks[0].clips[0];
    first.transform = { wobble: 1 };
    // a second clip on top of the first: an error, so nothing can be rendered
    doc.tracks[0].clips.push({ ...first, id: "c9", transform: {} });
    doc.checks = { muted: [{ check: "unknown-prop", clip: first.id, reason: "kept" }] };
    writeFileSync(file, JSON.stringify(doc, null, 2));
    const r = await cli("validate", dir, "--json");
    expect(r.code).not.toBe(0);
    const wobble = (json(r) as { problems: { code: string; muted?: unknown }[] }).problems.find(
      (p) => p.code === "unknown-prop",
    );
    expect(wobble?.muted).toEqual({ reason: "kept" });

    const hint = hintProject("hint-muted");
    const hintFile = join(hint, "project.json");
    const hintDoc = JSON.parse(readFileSync(hintFile, "utf8"));
    hintDoc.schemaVersion = 3; // format 1 keeps its own "checks" key
    hintDoc.checks = {
      mutedFiles: [
        { check: "literal-in-draw", file: "components/Live.ts", reason: "the brand red" },
      ],
    };
    writeFileSync(hintFile, JSON.stringify(hintDoc, null, 2));
    const text = await cli("validate", hint);
    expect(text.stdout).toContain(
      '(literal-in-draw, muted for file components/Live.ts: "the brand red")',
    );
  });

  it("reports a JSON syntax error as file:line:col", async () => {
    const dir = project("bad-json", {
      "project.json": '{\n  "schemaVersion": 1,\n  "settings": { oops }\n}\n',
    });
    const r = await cli("validate", dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("project.json:3:");
  });

  it("fails on a keyframe key typo (exit 1) and names the right key", async () => {
    const text = readFileSync(join(example, "project.json"), "utf8");
    const json0 = JSON.parse(text) as { tracks: { clips: { transform?: unknown }[] }[] };
    const clip0 = json0.tracks[0]?.clips[0] as { transform?: Record<string, unknown> };
    clip0.transform = { opacity: { keyframes: [{ frame: 0, value: 0, ease: "easeInCubic" }] } };
    const dir = project("keyframe-typo", { "project.json": JSON.stringify(json0) });
    cpSync(join(example, "components"), join(dir, "components"), { recursive: true });
    cpSync(join(example, "assets"), join(dir, "assets"), { recursive: true });
    const r = await cli("validate", dir);
    expect(r.code, r.stderr).toBe(1);
    expect(r.stdout).toContain('Unknown keyframe key "ease" (did you mean "easing"?)');
  });

  it("reports a malformed prop schema as a component-build problem, not a crash", async () => {
    const dir = project("bad-prop-schema", {
      "project.json": JSON.stringify({
        schemaVersion: 1,
        settings: { width: 64, height: 64, fps: 30, durationFrames: 10, background: "#000000" },
        assets: [],
        tracks: [
          {
            id: "t",
            name: "T",
            kind: "visual",
            clips: [{ id: "box", component: "Rect", from: 0, duration: 10, props: {} }],
          },
          {
            id: "u",
            name: "U",
            kind: "visual",
            clips: [{ id: "title", component: "Title", from: 0, duration: 10, props: {} }],
          },
        ],
      }),
      "components/Title.ts":
        'import { defineComponent, p } from "kinetic";\nexport default defineComponent({ name: "Title", props: { title: p.text }, draw() {} });\n',
    });
    const v = await cli("validate", dir, "--json");
    expect(v.code, v.stderr).toBe(1);
    const problems = (json(v) as { problems: { code: string; file?: string; message: string }[] })
      .problems;
    expect(problems).toContainEqual(
      expect.objectContaining({
        code: "component-build",
        file: "components/Title.ts",
        message: expect.stringContaining("prop 'title' is not a prop definition"),
      }),
    );
    const out = join(tmpRoot, "bad-prop-schema.png");
    const r = await cli("render-frame", dir, "--frame", "0", "--out", out, "--json");
    expect(r.code, r.stderr).toBe(1);
    const res = json(r) as { clipErrors: { clipId: string; kind: string }[] };
    expect(res.clipErrors.map((e) => [e.clipId, e.kind])).toEqual([["title", "unknown-component"]]);
    expect(existsSync(out)).toBe(true);
  });

  it("reports a component syntax error with its file, line and column", async () => {
    const r = await cli("validate", join(fixtures, "syntax-error"));
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/components\/Bad\.ts:1:\d+/);
  });

  // the packaged way of bundling: the worker beside main.cjs, esbuild.wasm read by main (ADR 0019)
  it("bundles with the project's own packages, never one in a folder above it (#514)", async () => {
    const base = mkdtempSync(join(tmpRoot, "boundary-"));
    const dir = join(base, "project");
    cpSync(join(fixtures, "ok"), dir, { recursive: true });
    const dep = (at: string) => {
      mkdirSync(join(at, "node_modules", "dep"), { recursive: true });
      writeFileSync(join(at, "node_modules", "dep", "index.js"), 'export const word = "dep";');
    };
    writeFileSync(
      join(dir, "components", "Dep.ts"),
      'import { defineComponent } from "kinetic";\nimport { word } from "dep";\nexport default defineComponent({ name: "Dep", props: {}, draw(ctx) { ctx.fillText(word, 0, 0); } });\n',
    );
    dep(base);
    const above = await cli("validate", dir);
    expect(above.code).toBe(1);
    expect(above.stdout).toContain("Install it in the project's node_modules folder");
    dep(dir);
    const own = await cli("validate", dir);
    expect(own.code, own.stdout).toBe(0);
  });
});

describe("inspect", () => {
  it("summarizes clips and every component's props", async () => {
    const copy = copyExample(join(tmpRoot, "inspect-example"));
    const r = await cli("inspect", copy, "--json");
    expect(r.code, r.stderr).toBe(0);
    const out = json(r) as {
      ok: boolean;
      settings: { durationFrames: number };
      tracks: {
        id: string;
        clips: { id: string; from: number; to: number; toSeconds: number }[];
      }[];
      components: Record<string, { source: string; props: Record<string, { kind: string }> }>;
    };
    expect(out.ok).toBe(true);
    expect(out.settings.durationFrames).toBe(450);
    // the length as Kinetic works it out (#273)
    expect((out as unknown as { length: number }).length).toBe(450);
    expect(out.tracks.flatMap((t) => t.clips).length).toBeGreaterThanOrEqual(8);
    expect(out.tracks.some((t) => t.clips.length >= 4)).toBe(true);
    const chart = out.tracks.flatMap((t) => t.clips).find((c) => c.id === "chart");
    expect(chart).toMatchObject({ from: 90, to: 360, toSeconds: 12 });
    expect(out.components.BarChart?.source).toBe("project");
    expect(out.components.BarChart?.props.barGrowFrames?.kind).toBe("int");
    // The example teaches "timing is data": phase timings and easings are props, not constants.
    const slam = out.components.TitleSlam?.props ?? {};
    for (const k of [
      "slamFrames",
      "shakeFrames",
      "wipeStartFrame",
      "wipeFrames",
      "kickerStartFrame",
    ])
      expect(slam[k]?.kind, k).toBe("int");
    for (const k of ["slamEasing", "wipeEasing", "exitEasing"])
      expect(slam[k]?.kind, k).toBe("select");
    expect(out.components.BarChart?.props.growEasing?.kind).toBe("select");
    expect(out.components.Text?.source).toBe("builtin");
    // the revision it read, kept for a later write to be checked against (#248)
    const bytes = readFileSync(join(copy, "project.json"));
    const revision = (out as unknown as { revision: string }).revision;
    expect(revision).toMatch(new RegExp(`^${revisionOf(bytes)}-[0-9a-f]{15}$`));
    const kept = join(copy, ".kinetic", "revisions", `${revisionOf(bytes)}.json`);
    expect(readFileSync(kept)).toEqual(bytes);
    // dated when the read began, not once it was done: a write may land in between
    expect(parseBase(revision)?.read).toBeLessThan(statSync(kept).mtimeMs);
    // another read of the same bytes has an id of its own (#399)
    const text = (await cli("inspect", copy)).stdout;
    expect(text).toContain(`Revision: ${revisionOf(bytes)}-`);
    expect(text).not.toContain(revision);
  });

  it("gives a clip's values at frames, for a component of the project too (#499)", async () => {
    const dir = mkdtempSync(join(tmpRoot, "values-"));
    cpSync(join(fixtures, "ok"), dir, { recursive: true });
    const file = join(dir, "project.json");
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const keyframes = [
      { id: "k1", frame: 0, value: 0 },
      { id: "k2", frame: 10, value: 100 },
    ];
    const clip = { id: "b", component: "Badge", from: 0, duration: 20, props: {} };
    doc.tracks = [
      { id: "t", name: "T", kind: "visual", clips: [{ ...clip, transform: { x: { keyframes } } }] },
    ];
    writeFileSync(file, JSON.stringify(doc));
    const { components } = json(await cli("inspect", dir, "--json")) as {
      components: Record<string, { props: Record<string, { default: unknown }> }>;
    };
    const defaults = Object.fromEntries(
      Object.entries(components.Badge?.props ?? {}).map(([k, p]) => [k, p.default]),
    );
    const r = await cli(
      "inspect",
      dir,
      "--clip",
      "b",
      "--from",
      "0",
      "--to",
      "10",
      "--every",
      "5",
      "--json",
    );
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const { frames } = json(r) as { frames: { props: object; transform: { x: number } }[] };
    expect(frames.map((f) => f.transform.x)).toEqual([0, 50, 100]);
    for (const f of frames) expect(f.props).toEqual(defaults);
  });
});

describe("track toggles (#55)", () => {
  const tracksDoc = (): string =>
    `${JSON.stringify({
      schemaVersion: 3,
      settings: { width: 320, height: 240, fps: 30, durationFrames: 30, background: "#000000" },
      assets: [],
      tracks: [
        { id: "main", name: "Main", kind: "visual", clips: [] },
        { id: "titles", name: "Titles", kind: "visual", hidden: true, locked: true, clips: [] },
        { id: "music", name: "Music", kind: "audio", muted: true, clips: [] },
      ],
    })}\n`;

  it("inspect shows each track's lock, hide and mute", async () => {
    const dir = project("toggles-inspect", { "project.json": tracksDoc() });
    const out = json(await cli("inspect", dir, "--json")) as { tracks: unknown[] };
    expect(out.tracks.map((t) => ({ ...(t as object), clips: undefined }))).toEqual([
      { id: "main", name: "Main", kind: "visual", locked: false, hidden: false, clips: undefined },
      {
        id: "titles",
        name: "Titles",
        kind: "visual",
        locked: true,
        hidden: true,
        clips: undefined,
      },
      { id: "music", name: "Music", kind: "audio", locked: false, muted: true, clips: undefined },
    ]);
    const text = await cli("inspect", dir);
    expect(text.stdout).toContain('titles "Titles" (visual, locked, hidden)');
    expect(text.stdout).toContain('music "Music" (audio, muted)');
  });

  it("validate lists the tracks with a toggle on, as notes, not problems", async () => {
    const dir = project("toggles-validate", { "project.json": tracksDoc() });
    const r = await cli("validate", dir, "--json");
    expect(r.code, r.stderr).toBe(0);
    expect(json(r)).toMatchObject({
      ok: true,
      problems: [],
      tracks: [
        { id: "titles", name: "Titles", kind: "visual", locked: true, hidden: true },
        { id: "music", name: "Music", kind: "audio", locked: false, muted: true },
      ],
    });
    const text = await cli("validate", dir);
    expect(text.stdout).toContain(
      'note: track titles "Titles" is hidden: its clips are not drawn in the Preview or the export; setTrackMeta changes it; locked by the user: changes to its clips are refused; ask the user before unlocking it',
    );
  });
});

describe("apply", () => {
  /** A copy of the example (format 1, so the first change upgrades it), never its .kinetic. */
  function copy(name: string): string {
    const dir = join(tmpRoot, name);
    copyExample(dir);
    return dir;
  }
  function batch(name: string, calls: unknown): string {
    const file = join(tmpRoot, `${name}.json`);
    writeFileSync(file, JSON.stringify(calls));
    return file;
  }

  it("applies a batch atomically, with the project's own components' props", async () => {
    const dir = copy("apply-ok");
    const before = readFileSync(join(dir, "project.json"));
    // a prop of the project's own BarChart: the operation checks it against the component table
    const refused = await cli(
      "apply",
      dir,
      batch("apply-int", [
        { type: "trimClip", payload: { clip: "chart", edge: "end", frame: 300 } },
        {
          type: "setProp",
          payload: { clip: "chart", path: ["props", "barGrowFrames"], value: 1.5 },
        },
      ]),
      "--json",
    );
    expect(refused.code, refused.stderr).toBe(1);
    expect(json(refused)).toMatchObject({
      ok: false,
      refused: { index: 1, type: "setProp", at: "[1]" },
    });
    expect(readFileSync(join(dir, "project.json")).equals(before)).toBe(true);

    const r = await cli(
      "apply",
      dir,
      batch("apply-two", [
        { type: "trimClip", payload: { clip: "chart", edge: "end", frame: 300 } },
        {
          type: "setProp",
          payload: { clip: "chart", path: ["props", "barGrowFrames"], value: 20 },
        },
      ]),
      "--json",
    );
    expect(r.code, r.stderr).toBe(0);
    expect(json(r)).toMatchObject({
      ok: true,
      applied: 2,
      written: true,
      revision: null, // no --base: nothing says what the agent has seen
      changed: [{ id: "chart", name: expect.any(String) }],
      created: [],
      verify: { kind: "frames", ranges: [expect.objectContaining({ from: expect.any(Number) })] },
      warnings: [],
    });
    const doc = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
    const chart = doc.tracks
      .flatMap((t: { clips: object[] }) => t.clips)
      .find((c: { id: string }) => c.id === "chart");
    expect([doc.schemaVersion, chart.duration, chart.props.barGrowFrames]).toEqual([3, 210, 20]);
    // the version 1 file was backed up before its upgrade, as the app does
    expect(readFileSync(join(dir, "project.json.backup")).equals(before)).toBe(true);
    // and a snapshot of the project as it was, named for an agent to restore from
    const snap = (json(r) as { snapshot: { path: string } }).snapshot.path;
    expect(snap).toMatch(/^\.kinetic\/snapshots\//);
    expect(readFileSync(join(dir, snap, "project.json")).equals(before)).toBe(true);
  });

  it("a refusal names the call, where and why, shows what is accepted, and writes nothing", async () => {
    const dir = copy("apply-refused");
    const before = readFileSync(join(dir, "project.json"));
    const r = await cli(
      "apply",
      dir,
      batch("apply-bad", [
        { type: "trimClip", payload: { clip: "chart", edge: "end", frame: 300 } },
        { type: "moveClip", payload: { clip: "chart", from: "soon" } },
      ]),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Change 2 of 2 (moveClip) at [1].payload.from: from must be");
    expect(r.stderr).toContain('Accepted, for example: {"type":"moveClip"');
    expect(r.stderr).toContain("Nothing was written.");
    expect(r.stderr).not.toMatch(/\n\s+at /);
    expect(readFileSync(join(dir, "project.json")).equals(before)).toBe(true);
  });

  it("--dry-run gives the result and writes nothing; a refusal has the shared shape", async () => {
    const dir = copy("apply-dry");
    const before = readFileSync(join(dir, "project.json"));
    const file = batch("apply-dry", {
      label: "Shorter chart",
      calls: [{ type: "trimClip", payload: { clip: "chart", edge: "end", frame: 300 } }],
    });
    const r = await cli("apply", dir, file, "--dry-run", "--json");
    expect(r.code, r.stderr).toBe(0);
    expect(json(r)).toMatchObject({
      ok: true,
      label: "Shorter chart",
      applied: 1,
      written: false,
      dryRun: true,
      wouldWrite: true,
      changed: [{ id: "chart" }],
      verify: { kind: "frames" },
      snapshot: null,
    });
    expect(readFileSync(join(dir, "project.json")).equals(before)).toBe(true);
    expect(existsSync(join(dir, ".kinetic"))).toBe(false);
    const bad = await cli(
      "apply",
      dir,
      batch("apply-dry-bad", [{ type: "removeClip", payload: { clip: "chrat" } }]),
      "--dry-run",
      "--json",
    );
    expect(bad.code).toBe(1);
    expect(json(bad)).toMatchObject({
      ok: false,
      refused: {
        code: "clip.notFound",
        field: "clip",
        message: expect.stringMatching(/^There is no clip "chrat"\. Clips on /),
        accepted: expect.arrayContaining(["chart"]),
        index: 0,
      },
    });
  });

  it("--as refuses a name it can't show, as a usage error", async () => {
    const dir = copy("apply-as");
    const r = await cli(
      "apply",
      dir,
      batch("apply-as", [{ type: "setClipMeta", payload: { clip: "chart", name: "C" } }]),
      "--as",
      " ",
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--as must be");
  });

  it("--request refuses an id that is not a name, as a usage error", async () => {
    const dir = copy("apply-request");
    for (const id of ["../x", "x".repeat(65)]) {
      const r = await cli(
        "apply",
        dir,
        batch("apply-request", [{ type: "setClipMeta", payload: { clip: "chart", name: "C" } }]),
        "--request",
        id,
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("--request must be");
    }
  });

  it("without --base, a value saved while it waits for the write lock is refused, not written over", async () => {
    buildOnce();
    const dir = copy("apply-race");
    const project = join(dir, "project.json");
    // this test holds the write lock as another Kinetic would: apply waits for it
    const local = join(dir, ".kinetic");
    mkdirSync(local, { recursive: true });
    rmSync(join(local, ".gitignore"), { force: true });
    const lock = join(local, "write.lock");
    writeFileSync(lock, JSON.stringify({ pid: process.pid, token: "test" }));
    const doc = JSON.parse(readFileSync(project, "utf8"));
    for (const t of doc.tracks)
      for (const c of t.clips) if (c.id === "chart") c.props.delayFrames = 20;
    const theirs = JSON.stringify(doc, null, 2);
    // apply makes .kinetic's .gitignore once it has read the project: the user saves then
    const saved = new Promise<void>((resolve) => {
      const w = watch(local, (_event, name) => {
        if (name !== ".gitignore") return;
        w.close();
        writeFileSync(project, theirs);
        rmSync(lock);
        resolve();
      });
    });
    const calls = [
      { type: "setProp", payload: { clip: "chart", path: ["props", "delayFrames"], value: 10 } },
    ];
    const r = await cli("apply", dir, batch("apply-race", calls), "--json");
    await saved;
    expect(r.code, r.stderr).toBe(1);
    expect(json(r)).toMatchObject({
      ok: false,
      refused: {
        code: "conflict.changedSince",
        conflicts: [{ clip: "chart", path: ["props", "delayFrames"], now: 20 }],
      },
    });
    expect(readFileSync(project, "utf8")).toBe(theirs);
  }, 90_000);

  it("without --base, a value saved while the components build is refused, not written over", async () => {
    const dir = copy("apply-build-race");
    const project = join(dir, "project.json");
    // the build waits while the gate exists (KINETIC_TEST_BUNDLE_GATE): after the project was
    // read and before the batch runs, the user saves, then the build goes on
    const gates = mkdtempSync(join(tmpRoot, "gate-"));
    const gate = join(gates, "gate");
    writeFileSync(gate, "");
    const doc = JSON.parse(readFileSync(project, "utf8"));
    for (const t of doc.tracks)
      for (const c of t.clips) if (c.id === "chart") c.props.delayFrames = 20;
    const theirs = JSON.stringify(doc, null, 2);
    const w = watch(gates, (_event, name) => {
      if (name !== "gate.waiting" || !existsSync(gate)) return;
      w.close();
      writeFileSync(project, theirs);
      rmSync(gate);
    });
    const calls = [
      { type: "setProp", payload: { clip: "chart", path: ["props", "delayFrames"], value: 10 } },
    ];
    try {
      const r = await cliWith(
        { KINETIC_DIAGNOSTICS_DIR: diagDir, KINETIC_TEST_BUNDLE_GATE: gate },
        "apply",
        dir,
        batch("apply-build-race", calls),
        "--json",
      );
      // the build waited at the gate: the save came while components built
      expect(existsSync(gate)).toBe(false);
      expect(r.code, r.stdout + r.stderr).toBe(1);
      expect(json(r)).toMatchObject({
        ok: false,
        refused: {
          code: "conflict.changedSince",
          conflicts: [{ clip: "chart", path: ["props", "delayFrames"], now: 20 }],
        },
      });
      expect(readFileSync(project, "utf8")).toBe(theirs);
    } finally {
      w.close();
    }
  }, 90_000);

  it("--base refuses a write over a value changed since the read, and names it (#248)", async () => {
    const dir = copy("apply-base");
    const read = json(await cli("inspect", dir, "--json")) as { revision: string };
    const name = (n: string) => [{ type: "setClipMeta", payload: { clip: "chart", name: n } }];
    const ok = await cli("apply", dir, batch("apply-base-1", name("A")), "--base", read.revision);
    expect(ok.code, ok.stderr).toBe(0);
    expect(ok.stdout).toMatch(/^Revision: [0-9a-f]{16}-[0-9a-f]{15}$/m);
    // the user renames it meanwhile
    const doc = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
    for (const t of doc.tracks) for (const c of t.clips) if (c.id === "chart") c.name = "User";
    writeFileSync(join(dir, "project.json"), JSON.stringify(doc, null, 2));
    const before = readFileSync(join(dir, "project.json"));
    const r = await cli(
      "apply",
      dir,
      batch("apply-base-2", name("B")),
      "--base",
      read.revision,
      "--json",
    );
    expect(r.code).toBe(1);
    expect(json(r)).toMatchObject({
      ok: false,
      refused: {
        code: "conflict.changedSince",
        conflicts: [{ clip: "chart", path: ["name"], now: "User" }],
      },
    });
    expect((json(r) as unknown as { refused: object }).refused).not.toHaveProperty("revision");
    expect(readFileSync(join(dir, "project.json")).equals(before)).toBe(true);
  });

  it("refuses an internal operation", async () => {
    const dir = copy("apply-internal");
    const r = await cli(
      "apply",
      dir,
      batch("apply-internal", [{ type: "replaceDocument", payload: { doc: {} } }]),
      "--json",
    );
    expect(r.code).toBe(1);
    expect(json(r)).toMatchObject({
      ok: false,
      refused: {
        index: 0,
        type: "replaceDocument",
        code: "operation.internal",
        message: expect.stringContaining("internal to Kinetic"),
      },
    });
  });
});

describe("render-frame", () => {
  it("rejects a frame out of range as a usage error", async () => {
    const r = await cli(
      "render-frame",
      example,
      "--frame",
      "9999",
      "--out",
      join(tmpRoot, "x.png"),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("frame must be between 0 and 449");
    expect(existsSync(join(tmpRoot, "x.png"))).toBe(false);
  });

  it("still writes the PNG when a clip fails, exits 1 and names the clip", async () => {
    const dir = project("unknown-component", {
      "project.json": JSON.stringify({
        schemaVersion: 1,
        settings: { width: 64, height: 64, fps: 30, durationFrames: 10, background: "#000000" },
        assets: [],
        tracks: [
          {
            id: "t",
            name: "T",
            kind: "visual",
            clips: [{ id: "ghost", component: "Nope", from: 0, duration: 10, props: {} }],
          },
        ],
      }),
    });
    const out = join(tmpRoot, "ghost.png");
    const r = await cli("render-frame", dir, "--frame", "0", "--out", out, "--json");
    expect(r.code).toBe(1);
    const res = json(r) as { ok: boolean; clipErrors: { clipId: string; kind: string }[] };
    expect(res.ok).toBe(false);
    expect(res.clipErrors).toContainEqual(
      expect.objectContaining({ clipId: "ghost", kind: "unknown-component" }),
    );
    expect(PNG.sync.read(readFileSync(out)).width).toBe(64);
  });
});

describe("export", () => {
  it("reports the same newer version as validate before checking the output path (#166)", async () => {
    const original = '{ "schemaVersion": 99, "tracks": { "future": true } }\n';
    const dir = project("newer", { "project.json": original });
    const checked = await cli("validate", dir, "--json");
    expect(checked.code).toBe(1);
    const { problems } = json(checked);
    expect(problems).toMatchObject([
      { severity: "error", code: "newer-version", message: expect.stringContaining("99") },
    ]);

    // A missing output directory must not hide the version problem either.
    for (const out of [join(tmpRoot, "future.mp4"), join(tmpRoot, "absent", "future.mp4")]) {
      const result = await cli("export", dir, "--out", out, "--json");
      expect(result.code).toBe(1);
      expect(json(result)).toMatchObject({ type: "error", ok: false, problems, clipErrors: [] });
      expect(existsSync(out) || existsSync(`${out}.partial`)).toBe(false);
    }
    expect(readFileSync(join(dir, "project.json"))).toEqual(Buffer.from(original));
  });

  it("a project 0 frames long (no clips, its length matching the final clip) is refused before anything is written (#273)", async () => {
    const dir = project("empty-fit", {
      "project.json": `${JSON.stringify({
        schemaVersion: 3,
        settings: {
          width: 320,
          height: 240,
          fps: 30,
          durationFrames: "fit",
          background: "#000000",
        },
        assets: [],
        tracks: [{ id: "main", name: "Main", kind: "visual", clips: [] }],
      })}\n`,
    });
    const out = join(tmpRoot, "empty.mp4");
    const r = await cli("export", dir, "--out", out);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/nothing to export: the project is 0 frames long/);
    expect(existsSync(out) || existsSync(`${out}.partial`)).toBe(false);
    const shown = json(await cli("inspect", dir, "--json")) as { length: number };
    expect(shown.length).toBe(0);
  });

  it("writes the 15 s example and streams NDJSON progress", async () => {
    const out = join(tmpRoot, "a.mp4");
    const r = await cli("export", example, "--out", out, "--json");
    expect(r.code, r.stderr).toBe(0);
    const lines = r.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const last = lines[lines.length - 1];
    expect(last).toMatchObject({ type: "done", ok: true, problems: [], clipErrors: [], out });
    expect(last?.seconds).toBe(15);
    const progress = lines.filter((l) => l.type === "progress");
    expect(progress.length).toBeGreaterThan(1);
    expect(progress[progress.length - 1]).toEqual({ type: "progress", done: 450, total: 450 });
    const input = new Input({ source: new BufferSource(readFileSync(out)), formats: ALL_FORMATS });
    expect(Math.abs((await input.computeDuration()) - 15)).toBeLessThanOrEqual(0.05);
    const stats = await (await input.getPrimaryVideoTrack())?.computePacketStats();
    expect(stats?.packetCount).toBe(450);
    expect(stats?.averagePacketRate).toBeCloseTo(30, 1);
    console.info(`export took ${r.ms} ms`);
  }, 300_000);

  it("refuses an output name with no room for its .partial file, before rendering (#257)", async () => {
    const folder = mkdtempSync(join(tmpRoot, "long-"));
    const name = `${"汉".repeat(80)}.mp4`; // 244 bytes: fits the OS, not with ".partial" and more
    const out = join(folder, name);
    const r = await cli("export", example, "--out", out, "--json");
    expect(r.code, r.stderr).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toContain("the name is too long");
    expect(r.stdout).not.toContain('"progress"');
    expect(readdirSync(folder)).toEqual([]);
  }, 120_000);
});

describe("--out and the project's own files (#446)", () => {
  const COMMANDS = [
    ["render-frame", "--frame", "0"],
    ["contact-sheet", "--frames", "0"],
    ["export"],
  ] as const;
  const run = ([name, ...more]: (typeof COMMANDS)[number], dir: string, out: string) =>
    cli(name, dir, ...more, "--out", out);
  /** A small project with an asset. */
  const own = () => {
    const dir = join(mkdtempSync(join(tmpRoot, "own-")), "project");
    cpSync(join(fixtures, "ok"), dir, { recursive: true });
    writeFileSync(join(dir, "logo.png"), PNG.sync.write(new PNG({ width: 4, height: 4 })));
    const file = join(dir, "project.json");
    const doc = JSON.parse(readFileSync(file, "utf8"));
    doc.settings = { ...doc.settings, width: 64, height: 64 };
    doc.assets = [{ id: "logo", type: "image", path: "logo.png" }];
    writeFileSync(file, JSON.stringify(doc));
    return { dir, file, doc };
  };
  const ignoresCase = process.platform === "darwin" || process.platform === "win32";

  for (const command of COMMANDS) {
    const [name] = command;
    const targets: [given: string, kept: string][] = [
      ["project.json", "project.json"],
      ["components/Badge.ts", "components/Badge.ts"],
      ["logo.png", "logo.png"],
    ];
    if (ignoresCase) targets.push(["Project.JSON", "project.json"]);
    // Windows lets only some users make links
    if (process.platform !== "win32") targets.push(["../link-to-it", "project.json"]);
    it.each(targets)(
      `${name} refuses to replace %s, and leaves it as it is`,
      async (given, kept) => {
        const { dir, file } = own();
        if (given.startsWith("..")) symlinkSync(file, join(dir, given));
        const before = readFileSync(join(dir, kept));
        const r = await run(command, dir, join(dir, given));
        expect(readFileSync(join(dir, kept)).equals(before)).toBe(true);
        expect(r.code).toBe(1);
        expect(r.stderr).toContain(`cannot write ${fileNamed(join(dir, given))}: `);
        expect(r.stderr).toContain("Choose another name");
      },
      60_000,
    );

    it(`${name} writes a new file in the project folder, and replaces it the next time`, async () => {
      const { dir } = own();
      const out = join(dir, name === "export" ? "out.mp4" : "out.png");
      for (const time of ["new", "again"]) {
        const r = await run(command, dir, out);
        expect(r.code, time + r.stderr).toBe(0);
        expect(readFileSync(out).length).toBeGreaterThan(100);
        writeFileSync(out, "old");
      }
    }, 120_000);
  }

  it("export looks again once the video is made: the file may have become an asset since", async () => {
    const { dir, file, doc } = own();
    const out = join(dir, "clip.mp4");
    writeFileSync(out, "mine now");
    doc.assets.push({ id: "clip", type: "video", path: "clip.mp4" });
    // the export makes its .partial after its first look, before it draws
    const saved = new Promise<void>((resolve) => {
      const w = watch(dir, (_event, name) => {
        if (name !== "clip.mp4.partial") return;
        w.close();
        writeFileSync(file, JSON.stringify(doc));
        resolve();
      });
    });
    const r = await cli("export", dir, "--out", out);
    await saved;
    expect(r.code, r.stderr).toBe(1);
    expect(r.stderr).toContain(`cannot write ${fileNamed(out)}: `);
    expect(readFileSync(out, "utf8")).toBe("mine now");
    expect(existsSync(`${out}.partial`)).toBe(false);
  }, 90_000);
});

it("prints someone else's messages without their control characters", async () => {
  const dir = project("steering", {
    "project.json": JSON.stringify({
      schemaVersion: 3,
      settings: { width: 64, height: 64, fps: 30, durationFrames: 1, background: "#000000" },
      assets: [{ id: "a", type: "image", path: "gone\u001b[31m.png" }],
      tracks: [
        {
          id: "t",
          name: "Main",
          kind: "visual",
          clips: [{ id: "c", component: "Loud", from: 0, duration: 1, props: {} }],
        },
      ],
    }),
    "components/Loud.ts": `import { defineComponent } from "kinetic";
export default defineComponent({
  name: "Loud",
  props: {},
  draw() {
    throw new Error("loud\\u001b[2J");
  },
});
`,
  });
  const out = join(tmpRoot, "steering.png");
  const frame = await cli("render-frame", dir, "--frame", "0", "--out", out);
  expect(frame.stdout).toContain('file not found: "gone [31m.png"');
  expect(frame.stdout).toContain('at frame 0: "loud [2J"');
  expect(frame.stdout).not.toContain("\u001b");
  // its note is one line, and shows where a character was
  const sheet = await cli("contact-sheet", dir, "--out", out);
  expect(sheet.stdout).toMatch(/shown at .* first: "Asset 'a' file not found: 'gone \[31m\.png'"/);
  expect(sheet.stdout).not.toContain("\u001b");
}, 60_000);

/** PIDs of every process below `pid` (Linux /proc). */
function descendants(pid: number): number[] {
  const children = new Map<number, number[]>();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      children.set(ppid, [...(children.get(ppid) ?? []), Number(name)]);
    } catch {
      // exited meanwhile
    }
  }
  const out: number[] = [];
  const walk = (p: number) => {
    for (const c of children.get(p) ?? []) {
      out.push(c);
      walk(c);
    }
  };
  walk(pid);
  return out;
}

describe("what the user lets agents do (Settings > Agents, #103)", () => {
  /** A profile whose settings.json holds `settings`: text as it is, else the values. */
  function profile(name: string, settings: string | Record<string, string>): string {
    const dir = join(tmpRoot, `profile-${name}`);
    mkdirSync(dir, { recursive: true });
    const text =
      typeof settings === "string" ? settings : JSON.stringify({ version: 2, values: settings });
    writeFileSync(join(dir, "settings.json"), text);
    return dir;
  }
  const as = (userData: string, ...args: string[]) =>
    cliWith({ KINETIC_DIAGNOSTICS_DIR: diagDir, KINETIC_USER_DATA: userData }, ...args);

  it("apply is refused, dry runs too, and writes nothing; reading still works", async () => {
    const dir = join(tmpRoot, "access-apply");
    copyExample(dir);
    const before = readFileSync(join(dir, "project.json"));
    const file = join(tmpRoot, "access-batch.json");
    writeFileSync(
      file,
      JSON.stringify([{ type: "setClipMeta", payload: { clip: "chart", name: "C" } }]),
    );
    const cases = [
      ["ask", profile("ask", { "kinetic.agents.editing": "ask" })],
      ["blocked", profile("blocked", { "kinetic.agents.editing": "blocked" })],
      ["unreadable", profile("value", { "kinetic.agents.editing": "nonsense" })],
      ["unreadable", profile("damaged", "{")],
    ] as const;
    for (const [code, userData] of cases)
      for (const more of [[], ["--dry-run"], ["--as", "Claude"]]) {
        const r = await as(userData, "apply", dir, file, ...more, "--json");
        expect(r.code, r.stderr).toBe(1);
        expect(json(r)).toEqual({
          type: "error",
          ok: false,
          problems: [],
          clipErrors: [],
          error: expect.stringContaining("Settings > Agents"),
          refused: {
            code: `agentAccess.${code}`,
            message: expect.stringContaining('"Agent Edits"'),
            fix: expect.any(String),
            index: null,
            type: null,
            at: "",
          },
        });
      }
    expect(readFileSync(join(dir, "project.json")).equals(before)).toBe(true);
    expect(existsSync(join(dir, ".kinetic"))).toBe(false);
    const blocked = cases[1][1];
    const text = await as(blocked, "apply", dir, file);
    expect(text.code).toBe(1);
    expect(text.stderr).toContain("Settings > Agents");
    expect(text.stderr).toContain("Nothing was written.");
    expect((await as(blocked, "inspect", dir, "--json")).code).toBe(0);
    // the other category's value has no say
    const other = profile("other", { "kinetic.agents.exporting": "blocked" });
    expect((await as(other, "apply", dir, file)).code).toBe(0);
    // the gate only reads the settings
    expect(readFileSync(join(cases[3][1], "settings.json"), "utf8")).toBe("{");
  }, 120_000);

  it("export is refused only with --as, before anything is rendered; its name has apply's rules", async () => {
    const dir = join(fixtures, "ok");
    const out = join(tmpRoot, "access.mp4");
    // the video lies outside the project, which has a row of its own
    const outside = { "kinetic.agents.outsideFiles": "readAndSave" };
    const blocked = profile("no-export", { ...outside, "kinetic.agents.exporting": "blocked" });
    const ask = profile("ask-export", { ...outside, "kinetic.agents.exporting": "ask" });
    for (const [code, userData] of [
      ["blocked", blocked],
      ["ask", ask],
    ] as const) {
      const r = await as(userData, "export", dir, "--out", out, "--as", "Claude", "--json");
      expect(r.code, r.stderr).toBe(1);
      // one line, as any export that wrote no file ends
      expect(json(r)).toEqual({
        type: "error",
        ok: false,
        problems: [],
        clipErrors: [],
        refused: {
          code: `agentAccess.${code}`,
          message: expect.stringContaining('"Agent Exports"'),
          fix: expect.any(String),
          index: null,
          type: null,
          at: "",
        },
        error: expect.stringContaining("Settings > Agents"),
      });
    }
    const text = await as(blocked, "export", dir, "--out", out, "--as", "Claude");
    expect(text.code).toBe(1);
    expect(text.stderr).toContain('"Agent Exports"');
    expect(text.stderr).toContain("Nothing was written.");
    const bad = await as(profile("any", outside), "export", dir, "--out", out, "--as", " ");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("--as must be");
    expect(existsSync(out)).toBe(false);
    // the user's own export, and an allowed agent's
    expect((await as(blocked, "export", dir, "--out", out)).code).toBe(0);
    expect(existsSync(out)).toBe(true);
    rmSync(out);
    const first = await as(
      profile("ask-outside", {}),
      "export",
      dir,
      "--out",
      out,
      "--as",
      "Claude",
    );
    expect(first.code).toBe(1);
    expect(first.stderr).toContain('"Files Outside the Project"');
    expect(existsSync(out)).toBe(false);
    const allowed = profile("export", { ...outside, "kinetic.agents.editing": "blocked" });
    expect((await as(allowed, "export", dir, "--out", out, "--as", "Claude")).code).toBe(0);
    expect(existsSync(out)).toBe(true);
  }, 120_000);
});

describe("KINETIC_USER_DATA, the profile a command reads", () => {
  it("a relative folder is read, and one that can't be used is a usage error, never a hang", async () => {
    const profile = join(tmpRoot, "relative-profile");
    mkdirSync(profile, { recursive: true });
    const values = { "kinetic.agents.exporting": "blocked" };
    writeFileSync(join(profile, "settings.json"), JSON.stringify({ version: 2, values }));
    const at = (dir: string, env = {}) => ({
      KINETIC_DIAGNOSTICS_DIR: diagDir,
      KINETIC_USER_DATA: dir,
      ...env,
    });
    const args = ["export", join(fixtures, "ok"), "--out", "x.mp4", "--as", "Claude", "--json"];
    const npm = { npm_lifecycle_event: "cli", INIT_CWD: profile };
    for (const [from, env] of [
      ["the current folder", at("relative-profile")],
      ["the folder npm run cli was typed in", at(".", npm)],
    ] as const) {
      const run = await cliWith(env, ...args);
      expect(run.code, `relative to ${from}: ${run.stdout}${run.stderr}`).toBe(1);
      expect(json(run).refused, `relative to ${from}`).toMatchObject({
        code: "agentAccess.blocked",
      });
    }
    // a file where the folder should be
    const file = at(join("relative-profile", "settings.json"));
    const r = await cliWith(file, ...args);
    expect(r.code).toBe(2);
    expect(json(r)).toEqual({
      ok: false,
      problems: [],
      clipErrors: [],
      error: expect.stringContaining("KINETIC_USER_DATA"),
    });
    const text = await cliWith(file, "help");
    expect(text.code).toBe(2);
    expect(text.stderr).toContain("KINETIC_USER_DATA");
  }, 60_000);
});

describe("the documented commands", () => {
  /** Runs a command from the repository root and returns its exit code and output. */
  function sh(cmd: string, args: string[]): Promise<Run> {
    const started = Date.now();
    const opts = {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
      env: { ...process.env, KINETIC_DIAGNOSTICS_DIR: diagDir },
    };
    // npm is npm.cmd on Windows, which only cmd.exe can start (the arguments here are plain words)
    const child =
      process.platform === "win32" && cmd === "npm"
        ? spawn([cmd, ...args].join(" "), { ...opts, shell: true })
        : spawn(cmd, args, opts);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    return new Promise((resolve) => {
      child.on("close", (code) => resolve({ code, stdout, stderr, ms: Date.now() - started }));
    });
  }

  it("`npm run --silent cli -- ... --json` prints nothing but the JSON on stdout", async () => {
    const r = await sh("npm", [
      "run",
      "--silent",
      "cli",
      "--",
      "validate",
      EXAMPLE_SOURCE,
      "--json",
    ]);
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, problems: [] });
  });

  it("the kinetic bin prints nothing but the JSON on stdout", async () => {
    const bin = join(desktopDir, "bin", "kinetic.mjs");
    const r = await sh(process.execPath, [
      bin,
      "inspect",
      copyExample(join(tmpRoot, "inspect-bin")),
      "--json",
    ]);
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true });
  });
});

describe("crash capture in the CLI", () => {
  it.runIf(process.platform === "linux")(
    "writes a renderer-gone crash report when the render host dies during a command",
    async () => {
      buildOnce();
      const ownDiag = join(tmpRoot, "diag-renderer-gone");
      const electron = createRequire(import.meta.url)("electron") as unknown as string;
      const child = spawn(
        electron,
        [
          join(desktopDir, "dist", "main.cjs"),
          "export",
          example,
          "--out",
          join(tmpRoot, "k.mp4"),
          "--json",
        ],
        {
          cwd: tmpRoot,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, KINETIC_DIAGNOSTICS_DIR: ownDiag },
        },
      );
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => {
        stderr += d.toString();
      });
      const exited = new Promise<number | null>((r) => child.on("close", r));
      // Once frames are being rendered, kill the render host's renderer process.
      await new Promise<void>((resolve) => {
        child.stdout.on("data", (d: Buffer) => {
          if (d.toString().includes('"progress"')) resolve();
        });
      });
      const renderers = descendants(child.pid ?? 0).filter((pid) => {
        try {
          return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--type=renderer");
        } catch {
          return false;
        }
      });
      expect(renderers.length, stderr).toBeGreaterThan(0);
      for (const pid of renderers) process.kill(pid, "SIGKILL");
      const code = await exited;
      expect(code, stderr).not.toBe(0);
      const crashes = join(ownDiag, "crashes");
      const kinds = readdirSync(crashes)
        .filter((n) => n !== "native")
        .map(
          (n) =>
            (
              JSON.parse(readFileSync(join(crashes, n, "report.json"), "utf8")) as {
                kind: string;
                proc: string;
              }
            ).kind,
        );
      expect(kinds).toContain("renderer-gone");
    },
    120_000,
  );
});

// Windows cannot send SIGINT, SIGTERM or SIGHUP to another process: child.kill ends it at once, so
// nothing can clean up there.
describe.skipIf(process.platform === "win32")("export interrupted", () => {
  const codes = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    it(`removes <out>.partial on ${signal} and writes no file`, async () => {
      buildOnce();
      const out = join(tmpRoot, `cancel-${signal}.mp4`);
      const electron = createRequire(import.meta.url)("electron") as unknown as string;
      const child = spawn(
        electron,
        [join(desktopDir, "dist", "main.cjs"), "export", example, "--out", out, "--json"],
        {
          cwd: tmpRoot,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, KINETIC_DIAGNOSTICS_DIR: diagDir },
        },
      );
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => {
        stderr += d.toString();
      });
      const exited = new Promise<number | null>((r) => child.on("close", r));
      await new Promise<void>((resolve) => {
        child.stdout.on("data", (d: Buffer) => {
          if (d.toString().includes('"progress"')) resolve();
        });
      });
      expect(existsSync(`${out}.partial`)).toBe(true);
      child.kill(signal);
      const code = await exited;
      expect(code, stderr).toBe(codes[signal]);
      expect(existsSync(`${out}.partial`)).toBe(false);
      expect(existsSync(out)).toBe(false);
    }, 60_000);
  }
});

// As for export: Windows can't send these signals to another process.
describe.skipIf(process.platform === "win32")("apply interrupted", () => {
  const codes = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    it(`on ${signal} while waiting for another Kinetic's write it stops at once, writing nothing, and exits ${codes[signal]}`, async () => {
      buildOnce();
      const dir = join(tmpRoot, `apply-stop-${signal}`);
      copyExample(dir);
      const before = readFileSync(join(dir, "project.json"), "utf8");
      // this test holds the write lock as another Kinetic would: apply waits for it
      const local = join(dir, ".kinetic");
      mkdirSync(local, { recursive: true });
      rmSync(join(local, ".gitignore"), { force: true });
      const lock = join(local, "write.lock");
      writeFileSync(lock, JSON.stringify({ pid: process.pid, token: "test" }));
      const file = join(tmpRoot, `apply-stop-${signal}.json`);
      writeFileSync(
        file,
        JSON.stringify([{ type: "trimClip", payload: { clip: "chart", edge: "end", frame: 300 } }]),
      );
      const inTheWrite = new Promise<void>((resolve) => {
        const w = watch(local, (_event, name) => {
          if (name !== ".gitignore") return;
          w.close();
          resolve();
        });
      });
      const electron = createRequire(import.meta.url)("electron") as unknown as string;
      const child = spawn(electron, [join(desktopDir, "dist", "main.cjs"), "apply", dir, file], {
        cwd: tmpRoot,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          KINETIC_DIAGNOSTICS_DIR: diagDir,
          KINETIC_USER_DATA: join(tmpRoot, "stop-profile"),
        },
      });
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => {
        stderr += d.toString();
      });
      const exited = new Promise<number | null>((r) => child.on("close", r));
      // the lock step makes .kinetic's .gitignore first: the write has started and waits (told
      // by the folder's change event, not a poll; the test's own time limit bounds it)
      await inTheWrite;
      child.kill(signal);
      // the stop ends the wait (review fix round 3): the lock is still held, and apply exits
      const code = await exited;
      expect(code, stderr).toBe(codes[signal]);
      expect(stderr).toContain(`apply stopped by ${signal}; nothing was written`);
      expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
      rmSync(lock);
    }, 90_000);
  }
});

describe("usage and diagnostics", () => {
  it("prints the usage text and exits 2 for an unknown command", async () => {
    const r = await cli("frobnicate");
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("unknown command: frobnicate");
    expect(r.stderr).toContain("Usage: kinetic <command>");
    expect(r.stderr).toContain("render-frame <dir> --frame <n> --out <file.png> [--json]");
  });

  it("ends in Electron's main loop, also when it waited for nothing (#695)", async () => {
    // Electron says `quit` only when it ends there; an exit inside `ready` skips it. On a Mac
    // `ready` comes from the main loop, so there this passes either way.
    const entry = join(tmpRoot, "says-quit.cjs");
    const main = JSON.stringify(join(desktopDir, "dist", "main.cjs"));
    writeFileSync(
      entry,
      `require("electron").app.on("quit", (_e, code) => require("node:fs").writeSync(2, "quit " + code + "\\n"));
      require(${main});`,
    );
    const env = { KINETIC_DIAGNOSTICS_DIR: diagDir };
    const r = await runCli(["mcp"], { cwd: tmpRoot, env, entry });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("missing <folder>");
    expect(r.stderr).toMatch(/^quit 2$/m);
  });

  it.runIf(process.platform === "linux")(
    "keeps diagnostics in the Kinetic user-data folder, not Electron's",
    async () => {
      const config = join(tmpRoot, "xdg-config");
      const r = await cliWith(
        // the default folder, kept off the real profile by XDG_CONFIG_HOME
        {
          KINETIC_DIAGNOSTICS_DIR: undefined,
          KINETIC_USER_DATA: undefined,
          XDG_CONFIG_HOME: config,
        },
        "diagnostics",
        "path",
        "--json",
      );
      expect(r.code, r.stderr).toBe(0);
      expect(json(r)).toMatchObject({ path: join(config, "Kinetic", "diagnostics") });
    },
  );

  it("lists, shows and locates crash reports", async () => {
    const id = "2026-11-30T10-00-00.000Z-abcdef";
    mkdirSync(join(diagDir, "crashes", id), { recursive: true });
    writeFileSync(
      join(diagDir, "crashes", id, "report.json"),
      JSON.stringify({
        formatVersion: 1,
        id,
        time: "2026-11-30T10:00:00.000Z",
        appVersion: "0.0.0-test",
        kind: "exception",
        proc: "cli",
        message: "boom",
        env: { os: "x", arch: "x", node: "x" },
        recentOperations: [],
        logTail: [],
      }),
    );
    const path = await cli("diagnostics", "path", "--json");
    expect(json(path)).toMatchObject({ ok: true, path: diagDir });
    const list = await cli("diagnostics", "list");
    expect(list.code).toBe(0);
    expect(list.stdout).toContain(id);
    expect(list.stdout).toContain("boom");
    const show = await cli("diagnostics", "show", id, "--json");
    expect(json(show)).toMatchObject({ ok: true, report: { id, message: "boom" } });
    const missing = await cli("diagnostics", "show", "nope");
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("Crash report not found: nope");
  });
});

describe("the window app's smoke check (KINETIC_SMOKE=1)", () => {
  it("reports ok once the UI has started, with its languages and menu bar words, then exits 0", async () => {
    const userData = join(tmpRoot, "smoke-profile");
    const r = await cliWith({
      KINETIC_SMOKE: "1",
      KINETIC_SMOKE_KEYS: '["menu.file"]',
      KINETIC_USER_DATA: userData,
      KINETIC_DIAGNOSTICS_DIR: diagDir,
      KINETIC_TEST_HOOKS: "0",
    });
    const lines = r.stdout
      .split("\n")
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => "smoke" in l);
    // with the facts the package smoke check reads: this build's languages, the one set, the
    // shown texts of the keys it named, and Settings' own window opened and drawn (#120)
    expect(lines, r.stderr).toEqual([
      {
        smoke: "ok",
        userData,
        sandbox: expect.any(Boolean),
        languages: ["en", "en-GB"],
        language: "en",
        texts: { "menu.file": "File" },
        english: { "menu.file": "File" },
        settingsWindow: "opened",
      },
    ]);
    expect(r.code).toBe(0);
  }, 90_000);
});
