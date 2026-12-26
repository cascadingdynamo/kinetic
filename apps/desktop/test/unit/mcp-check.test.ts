/** `check`: what is wrong with the project, and with a range, which clips fail to draw. */

import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ClipError, joined, named, quoted, type Sentence, say } from "@kinetic/engine";
import { componentHints, isRefusal, type Problem } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ANSWER } from "../../src/main/mcp/budgets.js";
import { runTool } from "../../src/main/mcp/run-tool.js";
import type { ToolContext } from "../../src/main/mcp/tool.js";
import { check, MAX_CALL_MS, MAX_DRAW_MS } from "../../src/main/mcp/tools/check.js";
import type { RenderHost } from "../../src/main/render-host.js";
import type { DrawCost } from "../../src/worker/protocol.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const busy = vi.fn(() => false);

let project: string;
/** The draft of the request a check names. */
let draft: Buffer | null = null;
beforeEach(() => {
  project = realTempDir("kinetic-check-");
  draft = null;
  cpSync(fileURLToPath(new URL("../fixtures/ok", import.meta.url)), project, { recursive: true });
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(project, { recursive: true, force: true });
});

const failure = (frame: number, message: Sentence = say`values is empty`) => ({
  clipId: "c1",
  component: "Badge",
  frame,
  kind: "draw-threw" as const,
  message,
});
const host = {
  inspect: vi.fn(async (_: unknown, __?: AbortSignal, ___?: { loadTimeoutMs?: number }) => ({
    problems: [] as Problem[],
    components: {},
  })),
  /** The clips that fail on one frame. */
  draw: vi.fn(
    async (frame: number, _?: AbortSignal): Promise<ClipError[]> =>
      [10, 11, 12].includes(frame) ? [failure(frame)] : [],
  ),
  /** How long one frame took; none for the first ones. */
  cost: vi.fn((_: number): DrawCost | undefined => undefined),
  /** As the render window does it: frame by frame, none after `until`, but always one. */
  checkFrames: vi.fn<RenderHost["checkFrames"]>(async (_, { first, last, until }, tell, signal) => {
    for (let frame = first; frame <= last; frame++) {
      tell(frame, await host.draw(frame, signal), host.cost(frame));
      signal?.throwIfAborted();
      // timing-budget: the tests that reach the limit set the clock themselves
      if (Date.now() >= until) return;
    }
  }),
  strip: vi.fn(),
  componentTable: () => null,
};
beforeEach(() => {
  host.inspect.mockReset();
  host.draw.mockReset();
  host.cost.mockReset();
  busy.mockReset();
  host.checkFrames.mockClear();
});

interface Answer {
  ok: boolean;
  complete?: boolean;
  checked?: { from_frame: number; to_frame: number };
  drawn_frames: number;
  note: string;
  next_from_frame?: number;
  problems: Record<string, unknown>[];
  problems_left?: number;
  already_given?: number;
  muted: Record<string, unknown>[];
  slow_drawing?: Record<string, unknown>;
}
const call = (input: object = {}, signal = new AbortController().signal) =>
  check.run(
    check.input.parse(input) as never,
    {
      project: async () => project,
      view: async () => ({
        draft: draft && { key: { agent: "test", id: "r1" }, revision: "v1", bytes: draft },
      }),
      renderer: async () => host,
      busy,
      signal,
    } as unknown as ToolContext,
  );
const told = async (input?: object) => {
  const answer = await call(input);
  if (isRefusal(answer)) throw new Error(answer.message);
  check.output.parse(answer);
  return answer as unknown as Answer;
};
const change = (
  edit: (json: { schemaVersion: number; tracks: { clips: { name?: string }[] }[] }) => void,
) => {
  const file = join(project, "project.json");
  const json = JSON.parse(readFileSync(file, "utf8"));
  edit(json);
  writeFileSync(file, JSON.stringify(json));
};

describe("without a range", () => {
  it("draws nothing, and says so plainly", async () => {
    const answer = await told();
    expect(answer).toMatchObject({ ok: true, drawn_frames: 0, problems: [], muted: [] });
    expect(answer.note).toMatch(/^No frame was drawn/);
    // nothing was asked for that could be complete: true would read as "every frame is fine"
    for (const key of ["complete", "checked"]) expect(answer).not.toHaveProperty(key);
    expect(host.checkFrames).not.toHaveBeenCalled();
  });

  it("gives each problem with its clip's name and where it is, errors first", async () => {
    const at = {
      severity: "warning",
      message: say`Odd.`,
      path: [],
      file: "a.ts",
      line: 3,
      column: 2,
    };
    host.inspect.mockResolvedValueOnce({
      problems: [
        { ...at, code: "literal-in-draw" } as Problem,
        {
          severity: "error",
          code: "invalid-prop",
          message: say`Bad.`,
          path: ["tracks", 0, "clips", 0, "props", "size"],
          clipId: "c1",
        },
        { ...at, code: "odd-size", muted: { reason: "I want it" } } as Problem,
      ],
      components: {},
    });
    const answer = await told();
    expect(answer.ok).toBe(false);
    expect(answer.problems).toEqual([
      {
        severity: "error",
        code: "invalid-prop",
        message: say`Bad.`,
        clip: { id: "c1", name: "c1" },
        path: "tracks.0.clips.0.props.size",
      },
      {
        severity: "warning",
        code: "literal-in-draw",
        message: say`Odd.`,
        file: "a.ts",
        line: 3,
        column: 2,
      },
    ]);
    expect(answer.muted).toMatchObject([{ code: "odd-size", reason: "I want it" }]);
  });

  it("sends to the guide for a component that isn't known or doesn't build", async () => {
    const of = (code: "unknown-component" | "component-build" | "schema") => ({
      severity: "error" as const,
      code,
      message: say`No.`,
      path: [],
    });
    host.inspect.mockResolvedValueOnce({
      problems: [of("unknown-component"), of("component-build"), of("schema")],
      components: {},
    });
    const { problems } = await told();
    expect(problems.map((p) => String(p.fix).includes("guide:components"))).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("says what stops a project that can't be read or built at all", async () => {
    writeFileSync(join(project, "project.json"), "{");
    expect(await told()).toMatchObject({ ok: false, problems: [{ code: "json-syntax" }] });
    expect(host.inspect).not.toHaveBeenCalled();
    const answer = await told({ from_frame: 0, to_frame: 5 });
    expect(answer).toMatchObject({ ok: false, complete: false, drawn_frames: 0 });
    expect(answer).not.toHaveProperty("checked");
    expect(answer.note).toMatch(/^No frame was drawn/);
  });

  it("gives what blocks the drawing, not an error inside Kinetic", async () => {
    const problems = [{ severity: "error", code: "schema", message: say`No.`, path: [] }];
    host.inspect.mockRejectedValueOnce(
      Object.assign(new Error("x"), { name: "RenderBlockedError", problems }),
    );
    expect(await told({ from_frame: 0 })).toMatchObject({
      ok: false,
      drawn_frames: 0,
      problems: [{ code: "schema" }],
    });
    host.inspect.mockRejectedValueOnce(new Error("the window is gone"));
    await expect(call()).rejects.toThrow("the window is gone");
  });

  it("sends an unidentified process loss to the user without starting another draw", async () => {
    const problems = [{ severity: "error", code: "crashed", message: say`Paused.`, path: [] }];
    host.inspect.mockRejectedValueOnce(
      Object.assign(new Error("paused"), { name: "RenderBlockedError", problems }),
    );
    expect(await told({ from_frame: 0 })).toMatchObject({
      ok: false,
      drawn_frames: 0,
      problems: [{ code: "crashed", fix: expect.stringMatching(/ask the user.*Preview/) }],
    });
    expect(host.checkFrames).not.toHaveBeenCalled();
  });
});

describe("asked again in the same session", () => {
  const values = (...what: string[]): Problem => ({
    severity: "suggestion",
    code: "literal-in-draw",
    message: say`Card has ${what.length} fixed values.`,
    path: [],
    file: "components/Card.ts",
    line: 4,
    places: what.map((w, i) => ({ what: w, line: 4 + i })),
  });
  const warning: Problem = { severity: "warning", code: "odd-size", message: say`Odd.`, path: [] };
  const broken: Problem = { severity: "error", code: "schema", message: say`No.`, path: [] };
  const find = (...problems: Problem[]) =>
    host.inspect.mockResolvedValueOnce({ problems, components: {} });
  const codes = (a: Answer) => a.problems.map((p) => p.code);

  it("gives only what is new, errors every time, and says how many it leaves out", async () => {
    find(values("number 12"), warning, broken);
    const first = await told();
    expect(codes(first)).toEqual(["schema", "odd-size", "literal-in-draw"]);
    expect(first).not.toHaveProperty("already_given");
    expect(first.problems[2]).not.toHaveProperty("places");

    find(values("number 12"), warning, broken);
    const again = await told();
    expect(codes(again)).toEqual(["schema"]);
    expect(again).toMatchObject({ ok: false, already_given: 2 });
    expect(again.note).toMatch(/Left out: 2 warnings and suggestions .* are still there/);
  });

  it("gives a file's entry again only for a value that wasn't in it", async () => {
    find(values("number 12", "number 30"));
    await told();
    // one was corrected, and the other moved down
    find({ ...values("number 30"), line: 9 });
    expect(await told()).toMatchObject({ problems: [], already_given: 1 });
    find(values("number 30", "number 45"));
    expect(codes(await told())).toEqual(["literal-in-draw"]);
  });

  it("gives one again that was gone, but not after a moment in which nothing could be drawn", async () => {
    find(warning);
    await told();
    host.inspect.mockRejectedValueOnce(
      Object.assign(new Error("x"), { name: "RenderBlockedError", problems: [broken] }),
    );
    await told();
    find(warning);
    expect(await told()).toMatchObject({ problems: [], already_given: 1 });
    find();
    expect(await told()).not.toHaveProperty("already_given");
    find(warning);
    expect(codes(await told())).toEqual(["odd-size"]);
  });

  it("gives everything with `all`, each suggestion with its places", async () => {
    find(values("number 12"), warning);
    await told();
    find(values("number 12"), warning);
    const all = await told({ all: true });
    expect(all).not.toHaveProperty("already_given");
    expect(all.problems).toMatchObject([
      { code: "odd-size" },
      { code: "literal-in-draw", places: [{ what: "number 12", line: 4 }] },
    ]);
  });

  describe("knows a problem by its place", () => {
    const unknown = (path: Problem["path"], clipId = "c1"): Problem => ({
      severity: "warning",
      code: "unknown-prop",
      message: say`"Blur" has no prop "zap"`,
      path: [...path, "props", "zap"],
      clipId,
    });
    const clip = (id: string, ...modifiers: string[]) => ({
      id,
      modifiers: modifiers.map((m) => ({ id: m })),
    });
    /** Writes a project with these tracks, and checks it. */
    const checked = async (tracks: object[][], ...problems: Problem[]) => {
      const json = { schemaVersion: 3, tracks: tracks.map((clips, i) => ({ id: `t${i}`, clips })) };
      writeFileSync(join(project, "project.json"), JSON.stringify(json));
      find(...problems);
      return told();
    };
    const at = (track: number, i: number, modifier?: number) => [
      ...["tracks", track, "clips", i],
      ...(modifier === undefined ? [] : ["modifiers", modifier]),
    ];

    it("gives the same words about another modifier, also when the first was corrected", async () => {
      const tracks = [[clip("c1", "m1", "m2")]];
      await checked(tracks, unknown(at(0, 0, 0)));
      const both = await checked(tracks, unknown(at(0, 0, 0)), unknown(at(0, 0, 1)));
      expect(both).toMatchObject({ already_given: 1, problems: [{ code: "unknown-prop" }] });
      expect(both.problems[0]?.path).toBe("tracks.0.clips.0.modifiers.1.props.zap");
      await checked(tracks, unknown(at(0, 0, 0)));
      const other = await checked(tracks, unknown(at(0, 0, 1)));
      expect(other.problems).toHaveLength(1);
      expect(other).not.toHaveProperty("already_given");
    });

    it("doesn't take a clip for new that moved, to another track too", async () => {
      await checked([[clip("c1", "m1")], []], unknown(at(0, 0, 0)));
      const later = await checked([[clip("c0"), clip("c1", "m1")], []], unknown(at(0, 1, 0)));
      expect(later).toMatchObject({ problems: [], already_given: 1 });
      const moved = await checked([[], [clip("c1", "m1")]], unknown(at(1, 0, 0)));
      expect(moved).toMatchObject({ problems: [], already_given: 1 });
      // another clip in its place
      const other = await checked([[], [clip("c2", "m1")]], unknown(at(1, 0, 0), "c2"));
      expect(other.problems).toHaveLength(1);
    });

    it("doesn't take the same cuts for new when the clip starts later, but more cuts", async () => {
      const cuts = (...frames: number[]): Problem => ({
        severity: "suggestion",
        code: "hidden-cuts",
        message: say`Cuts at frame ${joined(frames.map(named), ",")}`,
        path: at(0, 0),
        clipId: "c1",
        places: frames.map((f) => ({ what: `frame ${f}` })),
      });
      const ask = (p: Problem) => checked([[clip("c1")]], p);
      await ask(cuts(100, 200));
      expect(await ask(cuts(130, 230))).toMatchObject({ problems: [], already_given: 1 });
      // more of them are new, fewer aren't
      expect((await ask(cuts(130, 230, 330, 430))).problems).toHaveLength(1);
      expect(await ask(cuts(130, 230, 330))).toMatchObject({ problems: [], already_given: 1 });
    });
  });

  it("doesn't take for given what didn't fit", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      ...warning,
      message: `${i} ${"x".repeat(300)}` as Sentence,
    }));
    find(...many);
    const first = await told();
    expect(first.problems_left).toBeGreaterThan(0);
    find(...many);
    const next = await told();
    expect(next.already_given).toBe(first.problems.length);
    expect(next.problems[0]?.message).toMatch(new RegExp(`^${first.problems.length} `));
  });

  describe("when not everything fits", () => {
    it("counts escaped line breaks in the text sent to the agent", async () => {
      const many = Array.from({ length: 6 }, (_, i) => ({
        ...warning,
        path: [i],
        clipId: `c${i}`,
        muted: { reason: `line one${"\u2028".repeat(290)}` },
      }));
      find(...many);
      const answer = await runTool(
        check,
        {},
        {
          project: async () => project,
          renderer: async () => ({ ...host, renderFrame: vi.fn() }),
          signal: new AbortController().signal,
          agent: "agent:test",
          gate: async () => ({ access: "allowed" }),
          powers: vi.fn(),
          reads: vi.fn(),
          settings: { list: vi.fn(), get: vi.fn() },
          isOutside: vi.fn(),
          report: (e) => {
            throw e;
          },
        },
      );
      const text = answer.content.map((c) => ("text" in c ? c.text : "")).join("");
      expect(text.length).toBeLessThanOrEqual(MAX_ANSWER.concise);
      expect(text).not.toContain("\u2028");
      const data = JSON.parse(text) as Answer;
      expect(data).toEqual(answer.structuredContent);
      expect(data.muted.map((p) => p.clip)).toMatchObject(many.map((p) => ({ id: p.clipId })));
      for (const p of data.muted) expect(p.reason).toMatch(/^line one\u2028+…$/);
    });

    it("tells that `more` needs the project when several are open", () => {
      expect(check.input.shape.more.description).toMatch(/`project` when several are open/);
    });

    const texts = (n: number, file: string) =>
      componentHints(
        `function d(ctx) {\n${Array.from({ length: n }, (_, i) => `ctx.fillText("Line ${i} of the words drawn in this film", 40, 0);`).join("\n")}\n}`,
        file,
      );
    type Places = { what: string }[];
    const placesOf = (a: Answer, file: string) =>
      a.problems.filter((p) => p.file === file).flatMap((p) => p.places as Places);

    it("cuts a long list of places, says so, and goes on from there until all is given", async () => {
      const problems = [
        ...texts(130, "components/A.ts"),
        ...texts(100, "components/B.ts"),
        warning,
      ];
      find(...problems);
      const answers = [await told({ all: true })];
      expect(answers[0]?.problems.map((p) => p.code)).toEqual(["odd-size", "literal-in-draw"]);
      expect(answers[0]?.problems_left).toBe(2);
      expect(answers[0]?.note).toContain('{"more":true}');
      while (answers.at(-1)?.problems_left && answers.length < 20)
        answers.push(await told({ more: true }));
      expect(host.inspect).toHaveBeenCalledTimes(1);

      for (const [i, p] of problems.slice(0, 2).entries()) {
        const all = answers.flatMap((a) => placesOf(a, p.file as string));
        expect(all).toEqual(p.places);
        let left = p.places?.length ?? 0;
        for (const part of answers.flatMap((a) => a.problems).filter((x) => x.file === p.file)) {
          left -= (part.places as Places).length;
          expect(part.places_left, `file ${i}`).toBe(left || undefined);
        }
      }
      for (const a of answers)
        expect(JSON.stringify(a).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
      expect(answers.at(-1)?.note).not.toContain('{"more":true}');
      find(...problems);
      expect(await told()).toMatchObject({ problems: [], already_given: 3 });
    });

    it("reaches what comes after many errors, and then looks at the project again", async () => {
      const many = Array.from({ length: 40 }, (_, i) => ({
        ...broken,
        message: `${i} ${"x".repeat(400)}` as Sentence,
      }));
      find(...many, warning);
      const seen = [...(await told()).problems];
      for (let i = 0; i < 10 && seen.length < 41; i++) {
        const answer = await told({ more: true });
        expect(answer).toMatchObject({ ok: false });
        expect(answer.note).toMatch(/wasn't looked at again/);
        seen.push(...answer.problems);
      }
      expect(seen.map((p) => p.message)).toEqual([...many.map((p) => p.message), "Odd."]);
      find(warning);
      const fresh = await told({ more: true });
      expect(fresh).toMatchObject({ ok: true, problems: [], already_given: 1 });
      expect(fresh.note).toMatch(/^Nothing was left/);
    });
  });
});

describe("with a range", () => {
  it("closes quotes in both a project problem and a drawing failure", async () => {
    const message = say`Bad ${quoted("x".repeat(600))}.`;
    host.inspect.mockResolvedValueOnce({
      problems: [{ severity: "warning", code: "invalid-prop", message, path: [] }],
      components: {},
    });
    host.draw.mockResolvedValueOnce([failure(0, message)]);
    const { problems } = await told({ from_frame: 0, to_frame: 0 });
    expect(problems).toHaveLength(2);
    for (const p of problems) {
      expect(p.message).toMatch(/^Bad "x+"…$/);
      expect(JSON.stringify(p.message).length - 2).toBeLessThanOrEqual(500);
    }
  });

  it("draws it, and names the clip and the first frame that failed", async () => {
    change((json) => {
      // clips have had names since version 2
      json.schemaVersion = 3;
      const clip = json.tracks[0]?.clips[0];
      if (clip) clip.name = "Badge A";
    });
    const answer = await told({ from_frame: 5, to_frame: 20 });
    expect(answer).toMatchObject({
      ok: false,
      complete: true,
      checked: { from_frame: 5, to_frame: 20 },
      drawn_frames: 16,
    });
    expect(answer.next_from_frame).toBeUndefined();
    expect(answer.problems).toEqual([
      {
        severity: "error",
        code: "draw-threw",
        message: say`values is empty`,
        clip: { id: "c1", name: "Badge A" },
        at_frame: 10,
        failed_frames: 3,
        fix: expect.any(String),
      },
    ]);
    expect(host.draw.mock.calls.map((c) => c[0])).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 5),
    );
    // one job for the whole range: each one loads the project again
    expect(host.checkFrames).toHaveBeenCalledOnce();
  });

  it("goes from the start, or to the end, when only one side is given", async () => {
    expect(await told({ to_frame: 2 })).toMatchObject({ ok: true, drawn_frames: 3 });
    expect(await told({ from_frame: 28 })).toMatchObject({ ok: true, drawn_frames: 2 });
  });

  it("gives every clip that fails on one frame", async () => {
    host.draw.mockResolvedValueOnce([failure(0), { ...failure(0), clipId: "c2" }]);
    const answer = await told({ from_frame: 0, to_frame: 0 });
    expect(answer.problems.map((p) => p.clip)).toEqual([
      { id: "c1", name: "c1" },
      { id: "c2", name: "c2" },
    ]);
  });

  it("gives one problem for a clip that fails in one place, whatever its message says", async () => {
    const at = (line: number) => ({ location: { file: "components/Badge.ts", line, column: 3 } });
    const fails: object[] = [
      { ...failure(0, say`no value at 0`), ...at(5) },
      { ...failure(1, say`no value at 1`), ...at(5) },
      { ...failure(2, say`other`), ...at(9) },
      { ...failure(3, say`draw() took longer than 3000 ms`), kind: "timed-out" },
      { ...failure(4, say`draw() was disabled`), kind: "timed-out" },
    ];
    host.draw.mockImplementation(async (frame) => [fails[frame]] as never);
    const { problems } = await told({ from_frame: 0, to_frame: 4 });
    expect(problems.map((p) => [p.code, p.message, p.at_frame, p.failed_frames])).toEqual([
      ["draw-threw", "no value at 0", 0, 2],
      ["draw-threw", "other", 2, 1],
      ["timed-out", "draw() took longer than 3000 ms", 3, 2],
    ]);
  });

  it.each([
    ["unknown-component", /find lists/],
    ["draw-threw", /code, or the props/],
    ["missing-asset", /setAssetPath/],
    ["impure-call", /time\.random/],
    ["timed-out", /less work/],
    ["crashed", /ask the user.*Live Checks/],
  ])("says what to do about %s", async (kind, fix) => {
    host.draw.mockResolvedValueOnce([{ ...failure(0), kind }] as never);
    const { problems } = await told({ from_frame: 0, to_frame: 0 });
    expect(problems).toMatchObject([{ code: kind, fix: expect.stringMatching(fix) }]);
  });

  it("says that a hidden track's clips weren't drawn, when there are any in the range", async () => {
    const hide = (hidden: boolean) =>
      change((json) => {
        json.schemaVersion = 3;
        Object.assign(json.tracks[0] ?? {}, { hidden });
      });
    hide(true);
    expect((await told({ from_frame: 0, to_frame: 1 })).note).toMatch(
      /hidden track.*aren't drawn/i,
    );
    hide(false);
    expect((await told({ from_frame: 0, to_frame: 1 })).note).not.toMatch(/hidden/);
  });

  it("draws frame 0 of a project without a length", async () => {
    change((json) => {
      json.schemaVersion = 3;
      for (const track of json.tracks) track.clips = [];
      Object.assign(json, {
        settings: { width: 100, height: 100, fps: 30, background: "#000000" },
      });
    });
    expect(await told({ from_frame: 0 })).toMatchObject({ ok: true, drawn_frames: 1 });
    expect(await call({ from_frame: 1 })).toMatchObject({ code: "check.badRange" });
  });

  it("refuses one that isn't in the project", async () => {
    for (const range of [{ from_frame: 9, to_frame: 3 }, { from_frame: 30 }, { to_frame: 30 }])
      expect(await call(range), JSON.stringify(range)).toMatchObject({
        code: "check.badRange",
        fix: say`Give from_frame and to_frame from 0 to 29, or leave both out to check without drawing.`,
      });
    for (const [range, message, field] of [
      [{ from_frame: 30 }, "There is no frame 30: give frames from 0 to 29.", "from_frame"],
      [{ to_frame: 31 }, "There is no frame 31: give frames from 0 to 29.", "to_frame"],
      [
        { from_frame: 40, to_frame: 3 },
        "There is no frame 40: give frames from 0 to 29.",
        "from_frame",
      ],
      [
        { from_frame: 9, to_frame: 3 },
        "`from_frame` 9 is after `to_frame` 3: give the earlier frame first.",
        "from_frame",
      ],
    ] as const)
      expect(await call(range)).toMatchObject({ message, field });
    expect(host.checkFrames).not.toHaveBeenCalled();
  });

  it("stops in time, and says first that it isn't complete and where to go on (#517)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    host.draw.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + MAX_DRAW_MS / 4);
      return [];
    });
    const answer = await told({ from_frame: 3 });
    expect(answer).toMatchObject({
      ok: true,
      complete: false,
      checked: { from_frame: 3, to_frame: 6 },
      drawn_frames: 4,
      next_from_frame: 7,
    });
    // an app may show no more than the start
    expect(Object.keys(answer).slice(0, 3)).toEqual(["ok", "complete", "note"]);
    expect(answer.note).toBe(
      "Not complete: `ok` doesn't cover frames 7 to 29. Drawn: frames 3 to 6. Go on with from_frame 7 and to_frame 29.",
    );
  });

  it("draws one frame however long the loading took", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    host.inspect.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + MAX_DRAW_MS + 1);
      return { problems: [], components: {} };
    });
    const answer = await told({ from_frame: 3 });
    expect(answer).toMatchObject({
      ok: true,
      complete: false,
      checked: { from_frame: 3, to_frame: 3 },
      next_from_frame: 4,
    });
    expect(answer.note).toContain("Drawn: frame 3.");
  });

  it("says so when only the last frame wasn't drawn", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    host.draw.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + MAX_DRAW_MS / 2);
      return [];
    });
    const answer = await told({ from_frame: 0, to_frame: 2 });
    expect(answer).toMatchObject({ drawn_frames: 2, next_from_frame: 2 });
    expect(answer.note).toMatch(/^Not complete: `ok` doesn't cover frame 2\./);
  });

  it("gives each component file less time to load than a render or an export does", async () => {
    await told({ from_frame: 0, to_frame: 0 });
    const limit = { loadTimeoutMs: 10_000 };
    expect(host.inspect.mock.calls[0]?.[2]).toEqual(limit);
    expect(host.checkFrames.mock.calls[0]?.[4]).toEqual(limit);
  });

  it("says whose message a fault has when it differs on each frame", async () => {
    host.draw.mockImplementation(async (frame) => [failure(frame, say`no value at ${frame}`)]);
    const { problems } = await told({ from_frame: 4, to_frame: 6 });
    expect(problems).toMatchObject([
      { message: say`no value at 4`, at_frame: 4, failed_frames: 3 },
    ]);
    expect(check.description).toMatch(/`message` is from the first of them/);
  });

  it("stops when the call is stopped", async () => {
    const stop = new AbortController();
    host.draw.mockImplementationOnce(async () => {
      stop.abort();
      return [];
    });
    await expect(call({ from_frame: 0 }, stop.signal)).rejects.toThrow(/abort/i);
    expect(host.draw).toHaveBeenCalledOnce();
  });
});

describe("how long drawing takes", () => {
  /** The fixture has 30 fps, so a frame has 33.3 ms. */
  const took = (ms: (frame: number) => number) =>
    host.cost.mockImplementation((frame) => ({ ms: ms(frame), clips: [["c1", ms(frame)]] }));

  it("says so when it is more than a frame has, and is no problem", async () => {
    host.draw.mockResolvedValue([]);
    host.cost.mockImplementation((frame) =>
      frame < 10
        ? { ms: 900, clips: [], warmUp: true }
        : frame < 25
          ? { ms: 20, clips: [] }
          : {
              ms: 100 + frame,
              clips: [
                ["tiny", 1],
                ["c1", 60],
                ["b", 10],
                ["a", frame === 29 ? 50 : 25],
                ["d", 5],
              ],
            },
    );
    const answer = await told({ from_frame: 0 });
    expect(answer).toMatchObject({ ok: true, complete: true, problems: [] });
    expect(answer.slow_drawing).toEqual({
      frame_budget_ms: 33.3,
      median_ms: 20,
      p95_ms: 128,
      worst_ms: 129,
      clips: [
        { id: "c1", name: "c1", ms: 60 },
        { id: "a", name: "a", ms: 30 },
        { id: "b", name: "b", ms: 10 },
      ],
      note: expect.stringMatching(
        /blur, isn't counted, so the slowest clip may be missing.*this computer.*not a benchmark.*Check the range again/,
      ),
    });
  });

  it.each([
    ["every frame is in time", (): number => 33],
    ["one frame alone is slow, as noise makes one", (f: number) => (f === 20 ? 900 : 5)],
  ])("says nothing when %s", async (_, ms) => {
    took(ms);
    expect(await told({ from_frame: 0 })).not.toHaveProperty("slow_drawing");
  });

  it("says nothing about too few frames", async () => {
    took(() => 50);
    expect(await told({ to_frame: 18 })).not.toHaveProperty("slow_drawing");
    expect(await told({ to_frame: 19 })).toHaveProperty("slow_drawing");
  });

  describe("when the call's time ran out before 20 frames were timed", () => {
    /** Each frame takes `ms`, and the first ten warm up. */
    const each = (ms: number) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      host.draw.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + ms);
        return [];
      });
      host.cost.mockImplementation((frame) => ({
        ms,
        clips: [["c1", ms]],
        ...(frame < 10 ? { warmUp: true } : {}),
      }));
    };

    it.each([
      [1000, 25],
      [3000, 9],
    ])("says so at %i ms a frame, without a 95th percentile", async (ms, frames) => {
      each(ms);
      const answer = await told({ from_frame: 0 });
      expect(answer).toMatchObject({ ok: true, complete: false, drawn_frames: frames });
      expect(answer.slow_drawing).toEqual({
        frame_budget_ms: 33.3,
        median_ms: ms,
        worst_ms: ms,
        clips: [{ id: "c1", name: "c1", ms }],
        note: expect.stringMatching(
          new RegExp(`^The call's time ran out after ${frames} frames, too few for`),
        ),
      });
    });

    it("says nothing when it was the loading that took the time", async () => {
      each(50);
      host.inspect.mockImplementationOnce(async () => {
        vi.setSystemTime(Date.now() + MAX_DRAW_MS + 1);
        return { problems: [], components: {} };
      });
      const answer = await told({ from_frame: 0 });
      expect(answer).toMatchObject({ complete: false, drawn_frames: 1 });
      expect(answer).not.toHaveProperty("slow_drawing");
    });
  });

  it("says nothing while more programs want to run than the computer has cores", async () => {
    took(() => 50);
    busy.mockReturnValue(true);
    expect(await told({ from_frame: 0 })).not.toHaveProperty("slow_drawing");
  });
});

describe("in the time a call has", () => {
  /** What the render window gives when it is stopped: which clips it had to stop before that. */
  const stoppedBy = (signal: AbortSignal | undefined, stopped: string[] = []) =>
    new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () =>
        reject(Object.assign(new DOMException("stopped", "AbortError"), { stopped })),
      );
      timeUp();
    });
  /** Ends the call's time. */
  let timeUp = () => {};
  beforeEach(() => {
    const real = setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) => {
      if (ms !== MAX_CALL_MS) return real(run, ms);
      timeUp = run;
      return undefined;
    }) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it("stops inside a frame: what froze is named, the rest isn't said to be fine", async () => {
    host.draw.mockImplementation(async (frame, signal) => {
      if (frame === 2) return stoppedBy(signal, ["c1"]);
      return [];
    });
    const answer = await told({ from_frame: 0, to_frame: 9 });
    expect(answer).toMatchObject({ ok: false, complete: false, next_from_frame: 2 });
    expect(answer.checked).toEqual({ from_frame: 0, to_frame: 1 });
    expect(answer.note).toMatch(/^Not complete: `ok` doesn't cover frames 2 to 9\./);
    expect(answer.problems).toMatchObject([
      { code: "timed-out", clip: { id: "c1" }, at_frame: 2, fix: expect.any(String) },
      {
        code: "frame-unfinished",
        at_frame: 2,
        message: expect.stringMatching(/other clips weren't drawn/),
        fix: expect.stringMatching(/from_frame 2\b.*draw or load faster/),
      },
    ]);
  });

  it("isn't ok either when nothing froze and the frame was only slow", async () => {
    host.draw.mockImplementation((_, signal) => stoppedBy(signal));
    const answer = await told({ from_frame: 4, to_frame: 9 });
    expect(answer).toMatchObject({ ok: false, complete: false, next_from_frame: 4 });
    expect(answer).not.toHaveProperty("checked");
    expect(answer.problems).toMatchObject([{ code: "frame-unfinished", at_frame: 4 }]);
    expect(answer.note).toMatch(/^No frame was drawn/);
  });

  it("counts the loading, and says when that alone was too long", async () => {
    host.inspect.mockImplementationOnce((_, signal) => stoppedBy(signal));
    const answer = await told({ from_frame: 0 });
    expect(answer).toMatchObject({ ok: false, complete: false, drawn_frames: 0 });
    expect(answer.problems).toMatchObject([{ code: "load-unfinished" }]);
    // then the check without a range isn't complete either
    host.inspect.mockImplementationOnce((_, signal) => stoppedBy(signal));
    expect(await told()).toMatchObject({ ok: false, complete: false });
    expect(host.checkFrames).not.toHaveBeenCalled();
  });
});

// 200 checks each build the components, about 13 ms a warm esbuild-wasm build (ADR 0019): 3 s here, 4x on CI
it("counts what it says of a draft before it fills the answer", { timeout: 30_000 }, async () => {
  draft = readFileSync(join(project, "project.json"));
  const answers: Answer[] = [];
  // every length of a problem, so that one fills the answer to its last few characters
  for (let more = 0; more < 200; more++) {
    const problems = Array.from({ length: 100 }, (_, i) => ({
      severity: "error",
      code: "invalid-prop",
      message: say`m`.repeat(i === 0 ? more + 1 : 200),
      path: [],
    })) as unknown as Problem[];
    host.inspect.mockResolvedValueOnce({ problems, components: {} });
    answers.push(await told({ request_id: "r1" }), await told({ request_id: "r1", more: true }));
  }
  const longest = Math.max(...answers.map((a) => JSON.stringify(a).length));
  expect(longest).toBeLessThanOrEqual(MAX_ANSWER.concise);
  for (const { note } of answers) expect(note).toContain("your request's draft");
});

it("fits the budget with many long problems, and says how many it left out", async () => {
  const problem = {
    severity: "warning",
    code: "invalid-prop",
    message: say`m`.repeat(3000),
    path: [],
  };
  host.inspect.mockResolvedValueOnce({
    problems: [
      ...Array.from({ length: 300 }, () => problem as unknown as Problem),
      { ...problem, severity: "error", code: "schema" } as unknown as Problem,
      ...Array.from({ length: 300 }, () => ({ ...problem, muted: { reason: "r" } }) as never),
    ],
    components: {},
  });
  const answer = await told();
  expect(JSON.stringify(answer).length).toBeLessThanOrEqual(MAX_ANSWER.concise);
  expect(answer.problems[0]?.code).toBe("schema");
  expect(answer.problems_left).toBe(601 - answer.problems.length - answer.muted.length);
});
