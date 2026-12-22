/** Sounds on a disk that doesn't answer don't hold up those on another one. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type * as Fs from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { WaveformFiles } from "../../src/main/waveform-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { wavFile } from "../helpers/sound-bytes.js";

/** Opens of files whose name starts with "dead", none of which ends. */
const opened = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof Fs>();
  const dead = (path: unknown) => /dead\d+\.wav$/.test(String(path));
  return {
    ...fs,
    // on a disk of its own
    stat: async (path: string, options: { bigint: true }) => {
      const s = await fs.stat(path, options);
      if (dead(path)) s.dev += 1n;
      return s;
    },
    open: (path: string, ...how: []) => {
      if (!dead(path)) return fs.open(path, ...how);
      opened.push(path);
      return new Promise(() => {});
    },
  };
});

const root = realTempDir("kinetic-disks-");
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("a disk that doesn't answer keeps three asks, and a sound on another one is read", async () => {
  mkdirSync(root, { recursive: true });
  const names = [...Array.from({ length: 20 }, (_, i) => `dead${i}`), "good"];
  const paths = new Map(names.map((name) => [name, join(root, `${name}.wav`)]));
  for (const path of paths.values()) writeFileSync(path, wavFile(100));
  // two projects or exports share the disks
  const [one, two] = [new WaveformFiles(), new WaveformFiles()];
  const [tokens, others] = [await one.refresh(paths), await two.refresh(paths)];
  for (const name of names.slice(0, 20)) {
    void one.piece(root, tokens[name], 0, 10);
    void two.piece(root, others[name], 0, 10);
  }
  for (const [files, token] of [
    [one, tokens.good],
    [two, others.good],
  ] as const)
    expect(await files.piece(root, token, 0, 4)).toMatchObject({
      bytes: new Uint8Array(Buffer.from("RIFF")),
    });
  expect(opened).toHaveLength(3);
});
