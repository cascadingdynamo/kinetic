/** `kinetic mcp` beside the open app: one profile, one project, two processes. */
import { afterEach, beforeEach, expect, it } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";
import { Place, textOf } from "./mcp-peer.js";

let place: Place;
let app: AppHarness | undefined;
beforeEach(() => {
  place = new Place();
});
afterEach(async () => {
  await app?.quit();
  app = undefined;
  await place.remove();
});

it("serves and edits a project the app has open", async () => {
  app = await launchApp({ size: [1280, 800], folder: place.project, userDataDir: place.profile });
  const server = await place.serve();
  await server.hello();
  const edited = await server.call("edit", { size: 123 });
  expect(edited.result?.isError, textOf(edited)).toBeUndefined();
  expect(await server.end()).toBe(0);
  await app.whenSettled();
  expect(place.size()).toBe(123);
});
