/** What main sends of a project's files: each file's bytes and the hash that names them, made once
    while a payload still holds the same bytes. */
import { createHash } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildLoadPayload } from "../../src/main/load-payload.js";
import type { LoadedProject } from "../../src/main/project-folder.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

let dir = "";
const digest = vi.spyOn(crypto.subtle, "digest");
beforeEach(() => {
  dir = realTempDir("kinetic-load-payload-");
  digest.mockClear();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = () => join(dir, "a.png");
async function assets(ids = ["a"]) {
  const loaded: LoadedProject = {
    dir,
    projectFile: join(dir, "project.json"),
    bytes: null,
    json: { assets: ids.map((id) => ({ id, type: "image", path: "a.png" })) },
    componentCode: "",
    componentFiles: [],
    assetFiles: new Map(ids.map((id) => [id, file()])),
    problems: [],
  };
  return (await buildLoadPayload(loaded))?.assets ?? [];
}
const sha256 = (words: string) => createHash("sha256").update(words).digest("hex");

it("hashes a file once while its bytes stay the same, and keeps one copy of them", async () => {
  writeFileSync(file(), "cat");
  const [first] = await assets();
  expect(first).toMatchObject({ id: "a", kind: "image", contentHash: sha256("cat") });
  writeFileSync(file(), "cat"); // saved again, the same
  for (let i = 0; i < 5; i++) {
    const [again] = await assets();
    expect(again?.bytes).toBe(first?.bytes);
    expect(again?.contentHash).toBe(first?.contentHash);
  }
  expect(digest).toHaveBeenCalledOnce();
});

it("sees other bytes under the same name, of the same length too", async () => {
  writeFileSync(file(), "cat");
  const [cat] = await assets();
  writeFileSync(file(), "dog");
  const [dog] = await assets();
  expect(dog?.contentHash).toBe(sha256("dog"));
  expect(Buffer.from(dog?.bytes ?? []).toString()).toBe("dog");
  expect(Buffer.from(cat?.bytes ?? []).toString()).toBe("cat");
});

it.each(["", "cat"])(
  "sends the file's bytes alone, with no memory around them (%j)",
  async (words) => {
    writeFileSync(file(), words);
    const [a] = await assets();
    expect(a?.bytes.constructor).toBe(Uint8Array);
    expect(a?.bytes.buffer.byteLength).toBe(words.length);
  },
);
