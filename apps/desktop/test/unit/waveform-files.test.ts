import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WaveformFiles } from "../../src/main/waveform-files.js";

vi.mock("../../src/shared/waveform-limits.js", () => ({
  MAX_WAVEFORM_MB: 1,
  MAX_WAVEFORM_MINUTES: 2,
}));

let dir: string;
let path: string;
let files: WaveformFiles;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-waves-"));
  path = join(dir, "sound.wav");
  files = new WaveformFiles();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function load() {
  const sources = await files.refresh(
    new Map([
      ["tone", path],
      ["same", path],
    ]),
  );
  expect(sources.same).toBe(sources.tone);
  return sources.tone as string;
}

describe("waveform identity in main", () => {
  it("reuses the file across project loads and never sends changed bytes under its old key", async () => {
    const bytes = Buffer.alloc(140_000, 9);
    writeFileSync(path, bytes);
    const first = await load();
    expect(await files.key(first)).toEqual({
      hash: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(await load()).toBe(first);
    expect(bytes.equals((await files.bytes(first)) ?? new Uint8Array())).toBe(true);
    writeFileSync(path, "different");
    expect(await files.bytes(first)).toBeNull();
    const next = await load();
    expect(next).not.toBe(first);
    expect(await files.key(first)).toBeNull();
    files.close();
    expect(await files.key(next)).toBeNull();
  });

  it("hashes and reads exactly the shared byte limit", async () => {
    writeFileSync(path, "");
    truncateSync(path, 1_000_000);
    const source = await load();
    expect(await files.key(source)).toHaveProperty("hash");
    expect((await files.bytes(source))?.byteLength).toBe(1_000_000);
  });

  it("reports an oversized file before hashing or reading bytes", async () => {
    writeFileSync(path, "");
    truncateSync(path, 1_000_001);
    const source = await load();
    expect(await files.key(source)).toEqual({ reason: "size" });
    expect(await files.bytes(source)).toBeNull();
  });

  /** Runs `meanwhile` with what each read of a file gives, before the file's reader has it. */
  async function whileReading(meanwhile: (bytes: Uint8Array) => void) {
    const handle = await open(path);
    const proto = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const { read } = proto;
    return vi.spyOn(proto, "read").mockImplementation(async function (
      this: FileHandle,
      ...asked: unknown[]
    ) {
      const answer = await (read as (...a: unknown[]) => Promise<never>).apply(this, asked);
      meanwhile(asked[0] as Uint8Array);
      return answer;
    });
  }

  it("gives nothing of a file that is written to, or whose project closes, while it is read", async () => {
    writeFileSync(path, "sound");
    const source = await load();
    let spy = await whileReading(() => appendFileSync(path, "more"));
    expect(await files.key(source)).toEqual({ reason: "read" });
    spy.mockRestore();
    const next = await load();
    spy = await whileReading(() => files.close());
    expect(await files.key(next)).toBeNull();
    spy.mockRestore();
  });

  it("gives no bytes that differ from the hash, even if the file looks the same", async () => {
    writeFileSync(path, "sound");
    const source = await load();
    expect(await files.key(source)).toHaveProperty("hash");
    const spy = await whileReading((bytes) => bytes.fill(1));
    expect(await files.bytes(source)).toBeNull();
    spy.mockRestore();
  });

  it("reports a file that went unreadable but keeps a missing asset quiet", async () => {
    writeFileSync(path, "sound");
    const source = await load();
    rmSync(path);
    expect(await files.key(source)).toEqual({ reason: "read" });
    expect(await files.key("absent")).toBeNull();
  });
});
