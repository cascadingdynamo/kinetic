/** `kinetic mcp` beside the open app: one profile, one project, two processes. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";
import { type Peer, Place, textOf } from "./mcp-peer.js";

let place: Place;
let app: AppHarness | undefined;
beforeEach(() => {
  place = new Place();
  // in the current format, so that Undo can give the same bytes back
  const file = join(place.project, "project.json");
  const current = migrateText(readFileSync(file, "utf8"));
  if ("problem" in current) throw new Error(current.problem.message);
  writeFileSync(file, `${JSON.stringify(JSON.parse(current.text), null, 2)}\n`);
});
afterEach(async () => {
  await app?.quit();
  app = undefined;
  await place.remove();
});

const ENTRIES = "window.__kineticTest.history.entries()";
const bytes = () => readFileSync(join(place.project, "project.json"));
async function open(): Promise<[AppHarness, Peer]> {
  app = await launchApp({ size: [1280, 800], folder: place.project, userDataDir: place.profile });
  await app.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await app.whenSettled();
  const server = await place.serve();
  await server.hello();
  return [app, server];
}

it("one edit is one History entry, and one Undo takes back a whole request of one server", async () => {
  const original = bytes();
  const [a, first] = await open();
  const entries = async () => {
    await a.whenSettled();
    return (await a.ui(ENTRIES)) as { by: string; title?: string; done: boolean }[];
  };
  const landed = (n: number) => a.waitFor(`${ENTRIES}.length === ${n}`, { label: `${n} entries` });
  const second = await place.serve();
  await second.hello();
  const changed = await second.resize(await second.look(), 111, "same");
  expect(changed.result?.isError, textOf(changed)).toBeUndefined();
  await landed(1);
  const others = bytes();

  const read_id = await first.look();
  const request = { read_id, request_id: "same" };
  const calls = [
    { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 222 } },
    { type: "setClipMeta", payload: { clip: "c1", name: "Badge one" } },
    { type: "updateSettings", payload: { background: "#000000" } },
  ];
  const several = await first.call("edit", { ...request, label: "Three things", calls });
  expect(several.result?.isError, textOf(several)).toBeUndefined();
  await landed(2);
  expect((await entries())[1]).toMatchObject({ by: "agent:test client", title: "Three things" });
  const again = await first.resize(read_id, 333, "same");
  expect(again.result?.isError, textOf(again)).toBeUndefined();
  await landed(3);
  await entries();

  await a.ui("window.__kineticTest.history.undo('others')");
  expect((await entries()).map((e) => e.done)).toEqual([true, false, false]);
  expect(bytes().equals(others)).toBe(true);
  await a.ui("window.__kineticTest.history.undo('others')");
  await entries();
  expect(bytes().equals(original)).toBe(true);
});

it("an edit that lands while the app saves and quits is kept, and so is the app's own", async () => {
  const [a, server] = await open();
  const id = await server.look();
  // the app's write, the agent's and the quit at once, the app's first: it is asked, not awaited
  await a.ui(
    `void window.__kineticTest.history.applyBatch([{ type: "setClipMeta", payload: { clip: "c1", name: "Mine" } }], { by: "you" })`,
  );
  const edited = server.resize(id, 123);
  await a.quit();
  app = undefined;
  const done = await edited;
  expect(done.result?.isError, textOf(done)).toBeUndefined();
  expect(JSON.parse(bytes().toString("utf8")).tracks[0].clips[0]).toMatchObject({
    name: "Mine",
    props: { size: 123 },
  });
  // and the server goes on without the app
  expect((await server.resize(id, 124)).result?.isError).toBeUndefined();
  expect(await server.end()).toBe(0);
});
