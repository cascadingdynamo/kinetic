/**
 * Ask First over a real `kinetic mcp`: the form an older client and a newer one get, and what their
 * answers do. Every rule of the one use: unit/mcp-approval.test.ts.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Peer, Place, textOf } from "./mcp-peer.js";

let place: Place;
beforeEach(() => {
  place = new Place();
  place.settings({ "kinetic.agents.editing": "ask", "kinetic.agents.exporting": "ask" });
});
afterEach(() => place.remove());

const FORM = {
  message: '"test client" wants to change 1 clip ("Badge") in "my project".',
  requestedSchema: {
    type: "object",
    properties: { choice: { type: "string", enum: ["Allow Once", "Don't Allow"] } },
    required: ["choice"],
  },
};
const choose = (choice: string) => ({ action: "accept", content: { choice } });

describe("an older client", () => {
  const serve = async (capabilities: object, version = "2025-06-18") => {
    const server = await place.serve();
    await server.hello(version, "test client", capabilities);
    return server;
  };
  /** The form the server asks for, the `n`th since it started. */
  const form = (server: Peer, n = 0) =>
    server.until(() => server.lines().filter((m) => m.method === "elicitation/create")[n]);

  it.each([
    ["2025-06-18", { elicitation: {} }],
    ["2025-11-25", { elicitation: { form: {} } }],
  ])("of %s gets the form, and Allow Once edits once", async (version, capabilities) => {
    const server = await serve(capabilities, version);
    const id = await server.look();
    const edit = server.resize(id, 222);
    const asked = await form(server);
    expect(asked.params).toMatchObject(FORM);
    expect(place.size()).toBe(300);
    server.send({ id: asked.id, result: choose("Allow Once") });
    const done = await edit;
    expect(done.result, textOf(done)).toMatchObject({ structuredContent: { applied: 1 } });
    expect(place.size()).toBe(222);

    const next = server.resize(id, 333);
    server.send({ id: (await form(server, 1)).id, result: choose("Don't Allow") });
    expect(textOf(await next)).toContain("approval.declined");
    expect(place.size()).toBe(222);
    expect(await server.end()).toBe(0);
  });

  it.each([[{}], [{ elicitation: { url: {} } }]])(
    "that can show no form (%j) is refused agentAccess.ask",
    async (capabilities) => {
      const server = await serve(capabilities, "2025-11-25");
      expect(textOf(await server.resize(await server.look(), 222))).toContain("agentAccess.ask");
      expect(server.lines().filter((m) => m.method)).toEqual([]);
      expect(place.size()).toBe(300);
    },
  );

  it("that fails to show it has changed nothing, and the server goes on", async () => {
    const server = await serve({ elicitation: {} });
    const edit = server.resize(await server.look(), 222);
    const asked = await form(server);
    server.send({ id: asked.id, error: { code: -32603, message: "no window" } });
    expect((await edit).result).toMatchObject({ isError: true });
    expect(place.size()).toBe(300);
    expect((await server.call("echo", { text: "a" })).result?.isError).toBeUndefined();
  });

  it("holds up no later edit with one whose own capabilities are malformed", async () => {
    place.settings({ "kinetic.agents.editing": "allowed" });
    const server = await serve({ elicitation: {} });
    const id = await server.look();
    const payload = { clip: "c1", path: ["props", "size"], value: 111 };
    const calls = [{ type: "setProp", payload }];
    for (const elicitation of [null, 5])
      await server.request("tools/call", {
        name: "edit",
        arguments: { read_id: id, request_id: "bad", calls },
        _meta: { "io.modelcontextprotocol/clientCapabilities": { elicitation } },
      });
    expect((await server.resize(id, 222)).result?.isError).toBeUndefined();
    expect(place.size()).toBe(222);
  });

  it("gets other edits' forms, and their answers are written, while one stays unanswered", async () => {
    const server = await serve({ elicitation: {} });
    const id = await server.look();
    const first = server.resize(id, 111);
    const open = await form(server);
    for (const [n, size] of [222, 333].entries()) {
      const next = server.resize(id, size);
      server.send({ id: (await form(server, n + 1)).id, result: choose("Allow Once") });
      expect((await next).result?.isError).toBeUndefined();
      expect(place.size()).toBe(size);
    }
    // for a project that is no longer so: asked again, and the next no ends it
    server.send({ id: open.id, result: choose("Allow Once") });
    server.send({ id: (await form(server, 3)).id, result: choose("Don't Allow") });
    expect(textOf(await first)).toContain("approval.declined");
    expect(place.size()).toBe(333);
  });

  it("looks while a question waits: at once, without one of its own, and the yes still counts", async () => {
    const server = await serve({ elicitation: {} });
    const edit = server.resize(await server.look(), 222);
    const asked = await form(server);
    const looked = await server.call("look", { frames: [0] });
    expect(looked.result?.content?.[0], textOf(looked)).toMatchObject({ type: "image" });
    expect(server.lines().filter((m) => m.method)).toHaveLength(1);
    server.send({ id: asked.id, result: choose("Allow Once") });
    expect((await edit).result?.isError).toBeUndefined();
    expect(place.size()).toBe(222);
  });

  /** Sends an export of its own id, so that it can be cancelled. */
  const startExport = (server: Peer, out_file: string, id = 900) =>
    server.send({
      id,
      method: "tools/call",
      params: { name: "export", arguments: { out_file }, _meta: { progressToken: id } },
    });
  const answerTo = (server: Peer, id = 900) =>
    server.until(() => server.lines().find((m) => m.id === id && m.method === undefined));
  /** An edit, a find and a look, each as an agent makes it. */
  const othersGoOn = async (server: Peer, size: number) => {
    expect((await server.resize(await server.look(), size)).result?.isError).toBeUndefined();
    expect(place.size()).toBe(size);
    const looked = await server.call("look", { frames: [0] });
    expect(looked.result?.content?.[0], textOf(looked)).toMatchObject({ type: "image" });
  };

  it("gets one form for an export outside the project, which holds up nothing", async () => {
    place.settings({ "kinetic.agents.exporting": "ask" });
    const server = await serve({ elicitation: {} });
    startExport(server, "../a.mp4");
    const asked = await form(server);
    expect(asked.params?.message).toMatch(
      /^"test client" wants to export "my project" to "a\.mp4" in ".*", a folder outside the project\.$/,
    );
    await othersGoOn(server, 222);
    // the edit changed the project: asked again about what it is now
    server.send({ id: asked.id, result: choose("Allow Once") });
    server.send({ id: (await form(server, 1)).id, result: choose("Allow Once") });
    const done = await answerTo(server);
    expect(done.result, textOf(done)).toMatchObject({ structuredContent: { file: "../a.mp4" } });
    expect(existsSync(join(place.base, "a.mp4"))).toBe(true);
    expect(server.lines().filter((m) => m.method === "elicitation/create")).toHaveLength(2);
  });

  it("can stop an export whose question is open, and one that is drawn, which holds up nothing", async () => {
    place.settings({ "kinetic.agents.exporting": "ask" });
    const file = join(place.project, "project.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.settings.durationFrames = json.tracks[0].clips[0].duration = 3000;
    writeFileSync(file, JSON.stringify(json));
    const server = await serve({ elicitation: {} });
    const cancel = (requestId: number) =>
      server.send({ method: "notifications/cancelled", params: { requestId } });
    const videos = () => readdirSync(place.project).filter((n) => n.startsWith("a.mp4"));

    startExport(server, "a.mp4");
    const open = await form(server);
    cancel(900);
    server.send({ id: open.id, result: choose("Allow Once") });
    await othersGoOn(server, 222);
    expect(server.progress()).toEqual([]);
    expect(videos()).toEqual([]);

    startExport(server, "a.mp4", 901);
    server.send({ id: (await form(server, 1)).id, result: choose("Allow Once") });
    await server.until(() => server.progress().length > 0);
    await othersGoOn(server, 333);
    expect(server.lines().some((m) => m.id === 901 && m.method === undefined)).toBe(false);
    expect(videos()).toEqual(["a.mp4.partial"]);
    cancel(901);
    await othersGoOn(server, 444);
    // only once the stopped one let go of the file can another be drawn to it
    startExport(server, "a.mp4", 902);
    server.send({ id: (await form(server, 2)).id, result: choose("Allow Once") });
    await server.until(() => server.lines().some((m) => m.params?.progressToken === 902));
    expect(await server.end()).toBe(0);
    expect(videos()).toEqual([]);
  });

  it("that goes away with the question open has changed nothing", async () => {
    const server = await serve({ elicitation: {} });
    server.resize(await server.look(), 222).catch(() => {});
    await form(server);
    expect(await server.end()).toBe(0);
    expect(place.size()).toBe(300);
  });
});

describe("a newer client", () => {
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test client", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
  };
  const call = async (server: Peer, name: string, args: object, more: object = {}) => {
    const m = await server.request("tools/call", { name, arguments: args, _meta, ...more });
    // never a protocol error: an agent can't act on one
    expect(m.error).toBeUndefined();
    return m;
  };
  /** The call sent again with the answer, as the client does. */
  const answered = (asked: Awaited<ReturnType<typeof call>>, choice = "Allow Once") => ({
    requestState: asked.result?.requestState as string,
    inputResponses: { approval: choose(choice) },
  });
  const args = async (server: Peer) => {
    const found = await call(server, "find", { response_format: "detailed" });
    const { read_id } = (found.result?.structuredContent ?? {}) as { read_id: string };
    return (value: number) => ({
      read_id,
      request_id: "r1",
      calls: [{ type: "setProp", payload: { clip: "c1", path: ["props", "size"], value } }],
    });
  };
  const ASKS = { resultType: "input_required" };

  it("gets the form as the call's answer; the same yes sent again writes nothing", async () => {
    const file = join(place.project, "project.json");
    const was = readFileSync(file);
    const server = await place.serve();
    let to = await args(server);
    const asked = await call(server, "edit", to(222));
    expect(asked.result).toMatchObject({
      ...ASKS,
      inputRequests: { approval: { method: "elicitation/create", params: FORM } },
    });
    expect(place.size()).toBe(300);
    const reply = answered(asked);
    const done = await call(server, "edit", to(222), reply);
    expect(done.result, textOf(done)).toMatchObject({ structuredContent: { applied: 1 } });
    expect(place.size()).toBe(222);
    // the user takes it back: that yes writes nothing over it, and needs another look first
    writeFileSync(file, was);
    const again = await call(server, "edit", to(222), reply);
    expect(textOf(again)).toContain("conflict.changedSince");
    to = await args(server);
    expect((await call(server, "edit", to(222), reply)).result).toMatchObject(ASKS);
    const bent = { ...reply, requestState: `${reply.requestState}x` };
    expect((await call(server, "edit", to(222), bent)).result).toMatchObject(ASKS);
    const no = answered(await call(server, "edit", to(333)), "Don't Allow");
    expect(textOf(await call(server, "edit", to(333), no))).toContain("approval.declined");
    expect(place.size()).toBe(300);
  });

  it("sets a setting once, as `kinetic settings` would store it, and never an Agents row", async () => {
    const file = join(place.profile, "settings.json");
    const was = readFileSync(file, "utf8");
    const server = await place.serve();
    const input = { setting_id: "kinetic.project.snapshotsKept", value: 5 };
    const asked = await call(server, "set_setting", input);
    expect(asked.result).toMatchObject({
      ...ASKS,
      inputRequests: {
        approval: {
          params: {
            message: '"test client" wants to set "Snapshots Kept" from 30 to 5 in "my project".',
          },
        },
      },
    });
    const prefs = join(place.project, ".kinetic", "prefs.json");
    expect(existsSync(prefs)).toBe(false);
    const done = await call(server, "set_setting", input, answered(asked));
    expect(done.result?.structuredContent, textOf(done)).toMatchObject({ old_value: 30 });
    expect(JSON.parse(readFileSync(prefs, "utf8")).values).toEqual({ [input.setting_id]: 5 });
    expect((await call(server, "set_setting", input, answered(asked))).result).toMatchObject(ASKS);
    const row = { setting_id: "kinetic.agents.editing", value: "allowed" };
    const no = await call(server, "set_setting", row, answered(asked));
    expect(textOf(no)).toContain("setting.blocked");
    const listed = await call(server, "list_settings", { query: "agents" });
    expect(textOf(listed)).toContain('"no_value":"blocked"');
    expect(readFileSync(file, "utf8")).toBe(was);
  });

  it("exports once, and a yes doesn't outlive the server", async () => {
    const server = await place.serve();
    const asked = await call(server, "export", { out_file: "a.mp4" });
    expect(asked.result).toMatchObject(ASKS);
    const other = await place.serve();
    const late = await call(other, "export", { out_file: "a.mp4" }, answered(asked));
    expect(late.result).toMatchObject(ASKS);
    expect(existsSync(join(place.project, "a.mp4"))).toBe(false);
    const done = await call(server, "export", { out_file: "a.mp4" }, answered(asked));
    expect(done.result?.isError, textOf(done)).toBeUndefined();
    expect(existsSync(join(place.project, "a.mp4"))).toBe(true);
  });
});
