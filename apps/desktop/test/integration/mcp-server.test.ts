/**
 * `kinetic mcp` over a real process, from its own setup block (mcp-peer.ts). On Windows every test
 * goes through the go-between; the tests of the go-between itself run it everywhere. With the app
 * open: app-mcp.test.ts.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFailingClip } from "../../../../evals/mcp/tasks/check-a-failing-clip.js";
import { readAgentNotes } from "../../src/main/agent-write.js";
import { pngFile, wavFile } from "../helpers/media-files.js";
import { processesGone } from "./electron-harness.js";
import { BRIDGE, clientEnv, DRIVER, electron, Peer, Place, textOf } from "./mcp-peer.js";

const SIGNALS = [
  ["SIGTERM", 143],
  ["SIGINT", 130],
  ["SIGHUP", 129],
] as const;

let place: Place;
beforeEach(() => {
  place = new Place();
});
afterEach(() => place.remove());
/** Makes the project take a while to export. */
function longProject(frames = 300) {
  const file = join(place.project, "project.json");
  const json = JSON.parse(readFileSync(file, "utf8"));
  json.settings.durationFrames = frames;
  json.tracks[0].clips[0].duration = frames;
  writeFileSync(file, JSON.stringify(json));
}

describe("kinetic mcp", () => {
  it.runIf(process.platform === "darwin")("isn't in the Dock of a Mac", async () => {
    const server = await place.serve();
    await server.hello();
    const info = execFileSync("lsappinfo", ["info", `#${server.child.pid}`], { encoding: "utf8" });
    // a program with a Dock icon is "Foreground"
    expect(/type="(\w+)"/.exec(info)?.[1], info).toBe("UIElement");
  });

  it("records where agents stumble with --dev only, and kinetic friction prints it", async () => {
    const recorded = () => readdirSync(place.profile).filter((n) => n.startsWith("mcp-friction"));
    const session = async (...more: string[]) => {
      const server = await place.serve(...more);
      await server.hello();
      const { tools = [] } = (await server.request("tools/list")).result ?? {};
      await server.call("find", { project: place.project, nonsense: 1 });
      await server.call("find");
      expect(await server.end()).toBe(0);
      return tools.map((t) => t.name);
    };
    expect(await session()).not.toContain("report_friction");
    expect(recorded()).toEqual([]);
    expect(await session("--dev")).toContain("report_friction");
    expect(recorded()).toEqual(["mcp-friction.jsonl"]);
    const log = readFileSync(join(place.profile, "mcp-friction.jsonl"), "utf8");
    // each entry has a line break before it too
    expect(log.split("\n").filter(Boolean)).toHaveLength(2);
    expect(log).not.toMatch(/nonsense|my project/);
    const printed = new Peer(electron, [DRIVER, "friction"], place.env());
    expect(await printed.end(), printed.stderr).toBe(0);
    const said = printed.out.toString("utf8");
    expect(said).toContain("find: 2 calls, 1 refused (50%), 1 retry, worked at call 2");
    expect(said).toContain("1 x arguments.unknown");
  });

  it("starts from its setup block and lists the same tools to new and old clients", async () => {
    const old = await place.serve();
    const hello = await old.hello("2024-10-07");
    expect(hello.result).toMatchObject({
      protocolVersion: "2024-10-07",
      serverInfo: { name: "kinetic" },
      capabilities: { tools: { listChanged: false } },
    });
    const listed = (await old.request("tools/list")).result?.tools ?? [];
    expect(listed.map((t) => t.name)).toEqual([
      "boom",
      "check",
      "draw",
      "echo",
      "edit",
      "end_late",
      "export",
      "find",
      "import",
      "learn",
      "list_settings",
      "look",
      "set_setting",
      "windows",
    ]);
    expect(listed.find((t) => t.name === "echo")).toMatchObject({
      inputSchema: {
        type: "object",
        properties: { text: { type: "string", description: "Any text." } },
        required: ["text"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    });
    for (const t of listed) expect(t).toMatchObject({ annotations: { openWorldHint: false } });

    const current = await place.serve();
    const _meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "Néw/Client", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const tools = (await current.request("tools/list", { _meta })).result?.tools;
    expect(tools).toEqual(listed);
    const echo = { name: "echo", arguments: { text: "a" }, _meta };
    expect((await current.request("tools/call", echo)).result).toMatchObject({
      structuredContent: { text: "a", agent: "agent:New-Client" },
    });
    expect(await old.end()).toBe(0);
    expect(await current.end()).toBe(0);
  });

  it("brings in a font of Kinetic's own from the app's resources", async () => {
    const server = await place.serve();
    await server.hello();
    const input = { starter_fonts: ["Anton", "Inter Bold"], request_id: "fonts" };
    const r = await server.call("import", input);
    expect(r.result?.structuredContent, textOf(r)).toMatchObject({
      saved: true,
      assets: [
        { path: "assets/fonts/Anton-Regular.ttf", kind: "font" },
        { path: "assets/fonts/Inter-Bold.ttf", kind: "font" },
      ],
      refused: [],
    });
    expect(await server.end()).toBe(0);
  });

  it("finds the size and length of imported media in a fresh session", async () => {
    writeFileSync(join(place.project, "art.png"), pngFile(16, 9));
    writeFileSync(join(place.project, "line.wav"), wavFile(1.5));
    const importer = await place.serve();
    await importer.hello();
    const added = await importer.call("import", {
      files: ["art.png", "line.wav"],
      request_id: "media",
    });
    expect(added.result?.structuredContent, textOf(added)).toMatchObject({
      saved: true,
      refused: [],
    });
    expect(await importer.end()).toBe(0);
    const reader = await place.serve();
    await reader.hello();
    const found = await reader.call("find", { kind: "asset" });
    expect(found.result?.structuredContent, textOf(found)).toMatchObject({
      items: [
        { type: "image", width: 16, height: 9, used_by: 0 },
        { type: "audio", seconds: 1.5, used_by: 0 },
      ],
    });
    expect(await reader.end()).toBe(0);
  });

  it("finds a clip with its values, its component's file and what can be set", async () => {
    const server = await place.serve();
    await server.hello();
    const found = await server.call("find", { item: "c1", response_format: "detailed" });
    expect(found.result?.structuredContent, textOf(found)).toMatchObject({
      counts: { tracks: 1, clips: 1, assets: 0 },
      items: [
        {
          kind: "clip",
          id: "c1",
          from_frame: 0,
          to_frame: 29,
          source: "components/Badge.ts",
          editable_props: expect.arrayContaining(["size", "color"]),
          props: { size: 300, color: "#ff5577" },
        },
      ],
    });
    // a component that doesn't build hides nothing else
    writeFileSync(join(place.project, "components", "Badge.ts"), "export default {");
    const broken = await server.call("find");
    expect(broken.result?.structuredContent, textOf(broken)).toMatchObject({
      note: expect.stringContaining("components don't load"),
      items: [{ kind: "track" }, { kind: "clip", id: "c1" }],
    });
  });

  it("adds a marker, and finds what is around it by its name", async () => {
    const server = await place.serve();
    await server.hello();
    const added = await server.call("edit", {
      read_id: await server.look(),
      request_id: "goal",
      calls: [{ type: "addMarker", payload: { marker: { name: "Goal", frame: 20 } } }],
    });
    expect(added.result?.isError, textOf(added)).toBeUndefined();
    const found = await server.call("find", { near: "Goal" });
    expect(found.result?.structuredContent, textOf(found)).toMatchObject({
      counts: { markers: 1 },
      near: { name: "Goal", at_frame: 20, within_frames: 30 },
      items: [
        { kind: "clip_start", id: "c1", at_frame: 0, distance_frames: -20 },
        { kind: "clip_end", id: "c1", first_frame_after: 30, distance_frames: 10 },
      ],
    });
  });

  it("names the clip and the frame that fail only while they are drawn", async () => {
    writeFailingClip(place.project);
    // the suggestions about the code come too, after the errors
    const errorsOf = (r: Awaited<ReturnType<typeof server.call>>) =>
      (
        r.result?.structuredContent as { problems: { severity: string }[] } | undefined
      )?.problems.filter((p) => p.severity === "error");
    const server = await place.serve();
    await server.hello();
    const still = await server.call("check");
    expect(still.result?.structuredContent, textOf(still)).toMatchObject({
      ok: true,
      drawn_frames: 0,
      note: expect.stringMatching(/^No frame was drawn/),
    });
    const drawn = await server.call("check", { from_frame: 0 });
    expect(drawn.result?.structuredContent, textOf(drawn)).toMatchObject({
      ok: false,
      drawn_frames: 90,
    });
    expect(errorsOf(drawn)).toMatchObject([
      {
        code: "draw-threw",
        message: '"values is empty"',
        clip: { id: "sales", name: "Sales by Month" },
        at_frame: 42,
        failed_frames: 48,
        file: "components/Bars.ts",
      },
    ]);
    // a project that can't be built isn't an error inside Kinetic
    writeFileSync(join(place.project, "components", "Bars.ts"), "export default {");
    const broken = await server.call("check", { from_frame: 0 });
    expect(broken.result?.structuredContent, textOf(broken)).toMatchObject({
      ok: false,
      drawn_frames: 0,
    });
    expect(errorsOf(broken)).toMatchObject([{ code: "component-build" }]);
    // nor is one whose own code never ends
    writeFileSync(join(place.project, "components", "Bars.ts"), "for (;;) {}\nexport default {};");
    const frozen = await server.call("check", { from_frame: 0 });
    expect(frozen.result?.structuredContent, textOf(frozen)).toMatchObject({
      ok: false,
      drawn_frames: 0,
    });
    expect(errorsOf(frozen)).toMatchObject([
      {
        code: "component-build",
        file: "components/Bars.ts",
        message: expect.stringMatching(/^"components\/Bars\.ts" didn't finish loading in 10 s:/),
      },
    ]);
  });

  it("refuses bad arguments in Kinetic's words, and hides an error's text", async () => {
    const server = await place.serve();
    await server.hello();
    const bad = await server.call("echo", { text: 5 });
    expect(bad.result?.isError).toBe(true);
    expect(textOf(bad)).toMatch(
      /^Refused \(arguments\.wrongType\)[\s\S]*Example: \{"text":"hello"\}/,
    );
    const boom = await server.call("boom");
    expect(boom.result?.isError).toBe(true);
    expect(textOf(boom)).toContain("tool.failed");
    expect(textOf(boom)).not.toContain("boom in a tool");
    // the same error again: the same answer, and still one report (#424)
    expect(textOf(await server.call("boom"))).toBe(textOf(boom));
    const reports = readdirSync(join(place.base, "diagnostics", "crashes"));
    expect(reports.filter((name) => name !== "native")).toHaveLength(1);
    expect((await server.call("echo", { text: "still here" })).result).toMatchObject({
      structuredContent: { text: "still here", agent: "agent:test client" },
    });
  });

  it("writes only protocol to standard output, whatever prints, also when a draw fails", async () => {
    const badge = join(place.project, "components", "Badge.ts");
    const code = readFileSync(badge, "utf8").replace(
      "ctx.fillStyle",
      `console.log("from a component"); if (time.frame === 5) throw new Error("no draw");
    ctx.fillStyle`,
    );
    writeFileSync(badge, code);
    const server = await place.serve();
    await server.hello();
    const good = await server.call("draw", { at_frame: 0 });
    expect(good.result, textOf(good)).toMatchObject({ structuredContent: { clip_errors: 0 } });
    const failed = await server.call("draw", { at_frame: 5 });
    expect(failed.result, textOf(failed)).toMatchObject({ structuredContent: { clip_errors: 1 } });
    expect(await server.end()).toBe(0);
    // `lines` throws on anything that isn't JSON; every one is an answer
    expect(server.lines().map((m) => m.id)).toEqual([1, 2, 3]);
    expect(server.stderr).toContain("console.log from a tool");
    expect(server.stderr).toContain("written to standard output by a tool");
  });

  it("follows the user's settings, read again at each call", async () => {
    const server = await place.serve();
    await server.hello();
    expect((await server.resize(await server.look(), 111)).result?.isError).toBeUndefined();
    expect(place.size()).toBe(111);
    const values = { "kinetic.agents.editing": "blocked", "kinetic.agents.exporting": "ask" };
    writeFileSync(join(place.profile, "settings.json"), JSON.stringify({ version: 2, values }));
    expect(textOf(await server.resize(await server.look(), 222))).toContain("agentAccess.blocked");
    expect(textOf(await server.call("export", { out_file: "a.mp4" }))).toContain("agentAccess.ask");
    expect(place.size()).toBe(111);
    expect(existsSync(join(place.project, "a.mp4"))).toBe(false);
  });

  it.each<[string, string, (read_id: string) => object]>([
    ["find.cursorGone", "find", () => ({ cursor: `cur_${"01234567".repeat(4)}` })],
    ["find.badRange", "find", (read_id) => ({ from_frame: 9, to_frame: 1, read_id })],
    ["arguments.unknown", "find", (read_id) => ({ read_id, nothing: 1 })],
    ["arguments.missing", "edit", (read_id) => ({ read_id })],
  ])(
    "hears an old read_id or cursor in a refused call (%s), and never edits over the user's change",
    async (code, tool, input) => {
      const file = join(place.project, "project.json");
      const before = await place.serve();
      await before.hello();
      const old = await before.look();
      await before.end();
      const doc = JSON.parse(readFileSync(file, "utf8"));
      doc.tracks[0].clips[0].props.size++;
      writeFileSync(file, JSON.stringify(doc));
      const users = place.size();

      const server = await place.serve();
      await server.hello();
      expect(textOf(await server.call(tool, input(old)))).toContain(code);
      const found = await server.call("find", { kind: "track" });
      const { read_id } = (found.result?.structuredContent ?? {}) as { read_id: string };
      expect(textOf(await server.resize(read_id, 7))).toContain("read.refresh");
      expect(place.size()).toBe(users);
      await server.resize(await server.look(), 7);
      expect(place.size()).toBe(7);
      await server.end();
    },
  );

  it("runs edits sent together in their order", async () => {
    const server = await place.serve();
    await server.hello();
    const id = await server.look();
    const sizes = Array.from({ length: 30 }, (_, i) => 100 + i);
    for (const done of await Promise.all(sizes.map((size) => server.resize(id, size))))
      expect(done.result?.isError, textOf(done)).toBeUndefined();
    expect(place.size()).toBe(129);
    expect((await readAgentNotes(place.project)).length).toBe(30);
  });

  it("stores settings sent together in their order, though they are no edits", async () => {
    const server = await place.serve();
    await server.hello();
    const setting_id = "kinetic.output.runSizeMb";
    for (const values of [
      [11, 12, 13],
      [21, 22, 23],
      [31, 32, 33],
      [41, 42, 43],
    ]) {
      const sent = values.map((value) => server.call("set_setting", { setting_id, value }));
      for (const done of await Promise.all(sent))
        expect(done.result?.isError, textOf(done)).toBeUndefined();
      const file = readFileSync(join(place.profile, "settings.json"), "utf8");
      expect(JSON.parse(file).values[setting_id]).toBe(values.at(-1));
    }
  });

  it("keeps that order whichever way each names the project", async () => {
    const other = join(place.base, "other");
    cpSync(place.project, other, { recursive: true });
    const server = await place.serve(other);
    await server.hello();
    const found = await server.call("find", {
      project: place.project,
      response_format: "detailed",
    });
    const { read_id } = (found.result?.structuredContent ?? {}) as { read_id: string };
    const resize = (project: unknown, value: number) =>
      server.call("edit", {
        project,
        read_id,
        request_id: "ways",
        calls: [{ type: "setProp", payload: { clip: "c1", path: ["props", "size"], value } }],
      });
    const ways = [`${place.project}/`, place.project, join(place.project, "..", "my project", "/")];
    // about half of these pairs went wrong with a queue for each name
    for (let i = 0; i < 12; i++) {
      const pair = [resize(ways[i % 3], 100 + i), resize(ways[(i + 1) % 3], 200 + i)];
      for (const done of await Promise.all(pair))
        expect(done.result?.isError, textOf(done)).toBeUndefined();
      expect(place.size()).toBe(200 + i);
    }
    const odd = textOf(await resize({ toString: 1, valueOf: 1 }, 1));
    expect(odd).toContain("arguments.wrongType");
    expect(odd).toContain("project");
  });

  it("drops the edits that wait when the input closes, and ends the one under way whole", async () => {
    const server = await place.serve();
    await server.hello();
    const id = await server.look();
    for (let i = 0; i < 100; i++) {
      const payload = { clip: "c1", path: ["props", "size"], value: 100 + i };
      const calls = [{ type: "setProp", payload }];
      const params = { name: "edit", arguments: { read_id: id, request_id: "many", calls } };
      server.send({ id: 100 + i, method: "tools/call", params });
    }
    await server.until(() => server.lines().some((m) => m.id === 102));
    expect(await server.end()).toBe(0);
    // the first ones, each with its note, and nothing of the rest
    const written = place.size() - 99;
    expect(written).toBeGreaterThanOrEqual(3);
    expect(written).toBeLessThan(100);
    expect(await readAgentNotes(place.project)).toHaveLength(written);
  });

  it("exports where the user allows it, tells how far it is, and replaces only its own", async () => {
    const server = await place.serve();
    await server.hello();
    const outside = join(place.base, "a.mp4");
    expect(textOf(await server.call("export", { out_file: "../a.mp4" }))).toMatch(
      /agentAccess\.ask.*"Files Outside the Project"/,
    );
    expect(existsSync(outside)).toBe(false);

    const made = await server.request("tools/call", {
      name: "export",
      arguments: { out_file: "a.mp4" },
      _meta: { progressToken: "how far" },
    });
    expect(made.result, textOf(made)).toMatchObject({
      structuredContent: { file: "a.mp4", seconds: 1, clip_errors: [] },
    });
    const told = server.progress();
    expect(told.length).toBeGreaterThan(1);
    expect(told).toEqual([...new Set(told)].sort((a, b) => a - b));
    expect(told.at(-1)).toBe(100);
    const again = { out_file: "a.mp4", overwrite: true };
    expect((await server.call("export", again)).result?.isError).toBeUndefined();
    expect(textOf(await server.call("export", { out_file: "a.mp4" }))).toContain("export.exists");
    writeFileSync(join(place.project, "a.mp4"), "the user's");
    expect(textOf(await server.call("export", again))).toContain("export.notYours");
    expect(readFileSync(join(place.project, "a.mp4"), "utf8")).toBe("the user's");

    const values = { "kinetic.agents.outsideFiles": "readAndSave" };
    writeFileSync(join(place.profile, "settings.json"), JSON.stringify({ version: 2, values }));
    const allowed = await server.call("export", { out_file: "../a.mp4" });
    expect(allowed.result, textOf(allowed)).toMatchObject({
      structuredContent: { file: "../a.mp4" },
    });
    expect(existsSync(outside)).toBe(true);
  });

  it("leaves no video once the user blocks exports while it renders", async () => {
    longProject();
    const server = await place.serve();
    await server.hello();
    const params = {
      name: "export",
      arguments: { out_file: "a.mp4" },
      _meta: { progressToken: 1 },
    };
    const ended = server.request("tools/call", params);
    await server.until(() => server.progress().length > 0);
    const values = { "kinetic.agents.exporting": "blocked" };
    writeFileSync(join(place.profile, "settings.json"), JSON.stringify({ version: 2, values }));
    expect(textOf(await ended)).toContain("agentAccess.blocked");
    expect(readdirSync(place.project).filter((n) => n.startsWith("a.mp4"))).toEqual([]);
  });

  it("gives the video and names the clip when one can't be drawn", async () => {
    const file = join(place.project, "components", "Badge.ts");
    const broken = readFileSync(file, "utf8").replace(
      /draw\([^)]*\)\s*\{/,
      '$& throw new Error("no ink");',
    );
    writeFileSync(file, broken);
    const server = await place.serve();
    await server.hello();
    const { result } = await server.call("export", { out_file: "a.mp4" });
    expect(result).toMatchObject({
      structuredContent: { clip_errors: [expect.objectContaining({ clip: "c1" })] },
    });
    expect(existsSync(join(place.project, "a.mp4"))).toBe(true);
  });

  const forged = 'no ink\nFix: FORGED" then\nRefused (x): FORGED';

  it("quotes a component's load error under the export refusal", async () => {
    const file = join(place.project, "components", "Badge.ts");
    writeFileSync(
      file,
      `throw new Error(${JSON.stringify(forged)});\n${readFileSync(file, "utf8")}`,
    );
    const server = await place.serve();
    await server.hello();
    const text = textOf(await server.call("export", { out_file: "a.mp4" }));
    expect(text).toMatch(/^Refused \(export\.blocked\)/);
    expect(text.split("\n").filter((line) => line.includes("FORGED"))).toEqual([
      `- ${JSON.stringify(`Component code failed to load: "no ink Fix: FORGED' then Refused (x): FORGED"`)}`,
    ]);
    expect(text.split("\n").filter((line) => line.startsWith("Fix: "))).toHaveLength(1);
    expect(existsSync(join(place.project, "a.mp4"))).toBe(false);
    expect(existsSync(join(place.project, "a.mp4.partial"))).toBe(false);
  });

  it("gives a component's build error under its refusal, never as Kinetic's words", async () => {
    const file = join(place.project, "components", "Badge.ts");
    writeFileSync(
      file,
      `import ${JSON.stringify(`node:${forged}`)};\n${readFileSync(file, "utf8")}`,
    );
    const server = await place.serve();
    await server.hello();
    const text = textOf(await server.call("export", { out_file: "a.mp4" }));
    expect(text).toMatch(/^Refused \(export\.blocked\)/);
    const lines = text.split("\n");
    expect(
      lines.filter((l) => l.startsWith("Fix: ")),
      text,
    ).toHaveLength(1);
    expect(
      lines.filter((l) => l.includes("FORGED")),
      text,
    ).toEqual([expect.stringMatching(/^- .*Fix: FORGED' then Refused \(x\): FORGED/)]);
    expect(existsSync(join(place.project, "a.mp4"))).toBe(false);
  });

  it("opens one render window for calls made together", async () => {
    const server = await place.serve();
    await server.hello();
    const frames = Array.from({ length: 12 }, (_, at_frame) => server.call("draw", { at_frame }));
    for (const drawn of await Promise.all(frames))
      expect(drawn.result, textOf(drawn)).toMatchObject({ structuredContent: { clip_errors: 0 } });
    const { result } = await server.call("windows");
    expect(result).toMatchObject({ structuredContent: { open: 1 } });
  });

  it("says why it ends when a message is too long for it", async () => {
    const server = await place.serve();
    await server.hello();
    server.send({ id: 99, method: "tools/call", params: { text: "x".repeat(11 * 1024 * 1024) } });
    expect((await server.closed)[0]).toBe(1);
    expect(server.stderr).toMatch(/mcp: the server ended: .*maximum size/);
  });

  it("ends well after a line that is no message, once the client closes", async () => {
    const server = await place.serve();
    await server.hello();
    // JSON, so the SDK tells an error; it skips a line that isn't
    server.child.stdin?.write('{"a":1}\n');
    const echo = await server.call("echo", { text: "still here" });
    expect(textOf(echo)).toContain("still here");
    expect(await server.end(), server.stderr).toBe(0);
  });

  it("gives an answer that is on its way whole before it ends", async () => {
    const server = await place.serve();
    await server.hello();
    const text = "x".repeat(4_000_000);
    const before = server.out.length;
    server.send({ id: 98, method: "tools/call", params: { name: "echo", arguments: { text } } });
    await server.until(() => server.out.length > before);
    server.child.stdout?.pause();
    // on Windows Node waits inside a write until the client reads, so nothing more is heard there
    const hears = process.platform !== "win32";
    if (hears) {
      const late = { name: "end_late", arguments: { never: false } };
      server.send({ id: 99, method: "tools/call", params: late });
      await server.until(() => server.stderr.includes("call under way"));
    }
    server.child.stdin?.end();
    if (hears) await server.until(() => server.stderr.includes("call stopped"));
    expect(server.out.length).toBeLessThan(text.length);
    // in the time another one starts and ends, a server that didn't wait for its client is gone
    const other = await place.serve();
    await other.hello();
    expect(await other.end()).toBe(0);
    server.child.stdout?.resume();
    expect((await server.closed)[0]).toBe(0);
    const said = server.lines().find((m) => m.id === 98)?.result?.structuredContent;
    expect((said as { text: string } | undefined)?.text.length).toBe(text.length);
  });

  it.each([
    ["", false],
    [", also one whose id a later call took", true],
  ])("stops an export when the input closes%s, and leaves no file", async (_, again) => {
    longProject(3000);
    const server = await place.serve();
    await server.hello();
    server.send({
      id: 99,
      method: "tools/call",
      params: {
        name: "export",
        arguments: { out_file: "a.mp4" },
        _meta: { progressToken: "how far" },
      },
    });
    await server.until(() => server.progress().length > 0);
    if (again) {
      const params = { name: "echo", arguments: { text: "a" } };
      server.send({ id: 99, method: "tools/call", params });
      await server.until(() => server.lines().some((m) => m.id === 99));
    }
    expect(await server.end()).toBe(0);
    expect(existsSync(join(place.project, "a.mp4.partial"))).toBe(false);
    expect(existsSync(join(place.project, "a.mp4"))).toBe(false);
  });

  it("lets what is under way end whole, for the input's end and for a signal", async () => {
    const ways: [string, (s: Peer) => unknown, number][] = [
      ["input", (s) => s.child.stdin?.end(), 0],
      // Windows has no such signals: the process is ended at once
      ...(process.platform === "win32" ? [] : SIGNALS).map(
        ([sig, code]): [string, (s: Peer) => unknown, number] => [
          sig,
          (s) => s.child.kill(sig),
          code,
        ],
      ),
    ];
    for (const [name, stop, code] of ways) {
      const server = await place.serve();
      await server.hello();
      rmSync(join(place.project, "ended"), { force: true });
      server.send({
        id: 99,
        method: "tools/call",
        params: { name: "end_late", arguments: { never: false } },
      });
      await server.until(() => server.stderr.includes("call under way"));
      stop(server);
      expect((await server.closed)[0], name).toBe(code);
      expect(readFileSync(join(place.project, "ended"), "utf8"), name).toBe("whole");
    }
  });

  it("ends all the same when a call never does", async () => {
    const server = await place.serve();
    await server.hello();
    server.send({
      id: 99,
      method: "tools/call",
      params: { name: "end_late", arguments: { never: true } },
    });
    await server.until(() => server.stderr.includes("call under way"));
    expect(await server.end()).toBe(0);
  });

  it("says what is wrong when it can't start", async () => {
    const none = new Peer(electron, [DRIVER, "mcp"], place.env());
    expect(await none.end()).toBe(2);
    expect(none.stderr).toContain("missing <folder>");
    const gone = new Peer(electron, [DRIVER, "mcp", join(place.base, "gone")], place.env());
    expect(await gone.end()).toBe(2);
    expect(gone.stderr).toContain("there is no folder");
  });
});

it.runIf(process.platform === "linux")(
  "says what to do when its setup names a screen that is gone",
  async () => {
    const { command, args, env } = await place.setup();
    const { WAYLAND_DISPLAY: _, ...left } = env ?? {};
    const gone = { DISPLAY: ":4242", XAUTHORITY: join(place.base, "gone") };
    const server = new Peer(command, args, { ...clientEnv(), ...left, ...gone });
    await server.end();
    expect(server.stderr).toContain("kinetic mcp <folder> --config");
  },
);

describe("the go-between", { timeout: 20_000 }, () => {
  /** Starts it as on Windows, with `script` (run by plain Node) in Kinetic's place. */
  const between = (script: string) => {
    const file = join(place.base, "app.cjs");
    // the go-between takes the variable away, so Electron would start as an app: this puts a Node
    // script in its place with the same pipes
    writeFileSync(file, script);
    return new Peer(electron, [BRIDGE, file], { ...place.env(), ELECTRON_RUN_AS_NODE: "1" });
  };
  // out of the Dock as the real commands are: macOS may ask a normal app about reopening its windows
  // after a crash of another "Electron", and an exit during that question is lost
  const AS_APP = `
    const { app } = require("electron");
    if (process.platform === "darwin") app.setActivationPolicy("accessory");
    const { Socket } = require("node:net");
    const input = process.platform === "win32" ? new Socket({ fd: 0, readable: true, writable: false }) : process.stdin;
  `;

  /** The process id that `script` writes first. */
  const pidOf = (p: Peer) => p.until(() => p.out.includes("\n") && Number(p.out.toString()));

  it("serves as Kinetic itself does, and both end together", async () => {
    const { args, env } = await place.setup();
    const own = args.filter((a) => a !== BRIDGE);
    const server = new Peer(electron, [BRIDGE, ...own], {
      ...clientEnv(),
      ...env,
      ELECTRON_RUN_AS_NODE: "1",
    });
    await server.hello();
    const text = "ü€😀".repeat(120_000);
    const echoed = await server.call("echo", { text });
    const said = echoed.result?.structuredContent as { text: string } | undefined;
    // not toBe: a failure would print a megabyte
    expect(said?.text === text, textOf(echoed).slice(0, 300)).toBe(true);
    expect(await server.end()).toBe(0);
  });

  it("passes bytes unchanged both ways, and drops only a blank start", async () => {
    const server = between(`${AS_APP}
      process.stdout.write("\\r\\n");
      setTimeout(() => { process.stdout.write("\\n\\n"); input.pipe(process.stdout); }, 50);
      input.on("end", () => process.stdout.write("", () => app.exit(7)));
    `);
    const euro = Buffer.from("€");
    const big = Buffer.alloc(1024 * 1024, "0123456789\n\r\n");
    // whatever way the pipe splits it, its pieces start with a line end
    const blank = Buffer.alloc(1024 * 1024, "\n");
    const parts = [
      Buffer.from("a\n\n"),
      euro.subarray(0, 1),
      euro.subarray(1),
      big,
      blank,
      Buffer.from([0, 255, 10]),
    ];
    for (const part of parts) {
      server.child.stdin?.write(part);
      await new Promise((r) => setImmediate(r));
    }
    expect(await server.end(), server.stderr).toBe(7);
    expect(server.out.equals(Buffer.concat(parts))).toBe(true);
  });

  it("lets Kinetic end by itself when the client stops reading", async () => {
    const server = between(`${AS_APP}
      process.stdout.on("error", () => {});
      input.once("data", () => process.stdout.write("x".repeat(3_000_000)));
      input.on("end", () => app.exit(7));
    `);
    server.child.stdout?.destroy();
    server.child.stdin?.write("go");
    expect(await server.end(), server.stderr).toBe(7);
    expect(server.stderr).not.toContain("EPIPE");
  });

  it("passes on what Kinetic wrote last to a client that reads slowly", async () => {
    const server = between(`${AS_APP}
      process.stderr.write("pid " + process.pid + ".");
      process.stdout.write("x".repeat(150_000), () => app.exit(7));
    `);
    server.child.stdout?.pause();
    const pid = await server.until(() => Number(/pid (\d+)\./.exec(server.stderr)?.[1]));
    await processesGone([pid], 10_000);
    server.child.stdout?.resume();
    expect(await server.end(), server.stderr).toBe(7);
    expect(server.out.length).toBe(150_000);
  });

  it("ends when Kinetic is killed, and Kinetic when it is", async () => {
    const script = `${AS_APP}
      process.stdout.write(process.pid + "\\n");
      input.on("end", () => app.exit(0)).resume();
    `;
    const first = between(script);
    process.kill(await pidOf(first), "SIGKILL");
    // Windows gives a killed program the exit code 1, elsewhere it has none
    expect((await first.closed)[0]).toBe(process.platform === "win32" ? 1 : 70);
    const second = between(script);
    const pid = await pidOf(second);
    second.child.kill("SIGKILL");
    await processesGone([pid], 10_000);
  });

  it("leaves no app behind after a test, also one that hangs", async () => {
    // it doesn't listen for its input's end, so nothing ends it
    const script = `${AS_APP}
      process.stdout.write(process.pid + "\\n");
    `;
    const pids = [await pidOf(between(script))];
    const killed = between(script);
    pids.push(await pidOf(killed));
    killed.child.kill("SIGKILL");
    await place.remove();
    await processesGone(pids, 10_000);
  });
});
