/** Sounds on disks that don't answer hold up neither those on another one nor main's other files. */
import { execFileSync } from "node:child_process";
import {
  closeSync,
  constants,
  mkdirSync,
  openSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import * as fsp from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inTurn } from "../../src/main/disk-turns.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { audioFilesOf } from "../../src/main/sound-files.js";
import { exportSounds, WaveformFiles } from "../../src/main/waveform-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { wavFile } from "../helpers/sound-bytes.js";
import { timelineProject } from "../integration/timeline-project.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

/** The files that were opened on a disk that is gone. Each open waits for a pipe nobody writes to, so
    it keeps one of Node's four real threads, as such a disk does. */
const dead = vi.hoisted(() => ({ pipe: "", stat: false, opened: [] as string[] }));
/** What was done on the disks, in order: a look at a file, or a read of a part of one. */
const done = vi.hoisted(() => [] as ("look" | "read")[]);
/** While `on`, each read waits here until the test lets it go. `came` is told of each. */
const held = vi.hoisted(() => ({
  on: false,
  reads: [] as { length: number; go: () => void }[],
  came: () => {},
}));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof fsp>();
  /** The disk a file is on, by its folder: 0 is a good one. */
  const disk = (path: unknown) => Number(/dead(\d)[\\/]/.exec(String(path))?.[1] ?? 0);
  const open = async (path: string, ...how: []) => {
    if (disk(path) === 0) {
      const handle = await fs.open(path, ...how);
      const read = handle.read.bind(handle) as (...how: unknown[]) => unknown;
      const noted = async (...how: unknown[]) => {
        done.push("read");
        if (held.on)
          await new Promise<void>((go) => {
            held.reads.push({ length: how[2] as number, go });
            held.came();
          });
        return read(...how);
      };
      return Object.assign(handle, { read: noted });
    }
    dead.opened.push(path);
    return fs.open(dead.pipe, "r");
  };
  return {
    ...fs,
    open,
    stat: async (path: string, options: { bigint: true }) => {
      if (path.endsWith(".wav")) done.push("look");
      if (dead.stat && disk(path) > 0) await (await open(path)).close();
      const s = await fs.stat(path, options);
      s.dev += BigInt(disk(path));
      return s;
    },
  };
});

let root: string;
beforeEach(() => {
  root = realTempDir("kinetic-disks-");
  Object.assign(dead, { pipe: join(root, "pipe"), stat: false, opened: [] });
});
afterEach(() => {
  vi.useRealTimers();
  Object.assign(held, { on: false, reads: [] });
  rmSync(root, { recursive: true, force: true });
});

const file = (folder: string, name: string, samples = 100) => {
  mkdirSync(join(root, folder), { recursive: true });
  const path = join(root, folder, name);
  writeFileSync(path, wavFile(samples));
  return path;
};
/** A project whose sounds are at these paths in its folder. */
const project = (name: string, paths: string[]) => {
  const dir = join(root, name);
  const assets = paths.map((path, i) => ({ id: `s${i}`, type: "audio", path }));
  mkdirSync(join(dir, "components"), { recursive: true });
  for (const path of paths) file(join(name, dirname(path)), basename(path));
  writeFileSync(join(dir, "project.json"), JSON.stringify({ ...timelineProject([]), assets }));
  return dir;
};
const load = async (files: WaveformFiles, paths: string[]) =>
  Object.values(await files.refresh(new Map(paths.map((path) => [path, path]))));

// Windows has no such pipes; which thread waits for what is the same there
it.skipIf(process.platform === "win32").each([1, 2, 4])(
  "%i disks that don't answer leave a thread for other files, and up to two one for other sounds",
  async (disks) => {
    execFileSync("mkfifo", [dead.pipe]);
    const paths = Array.from({ length: disks }, (_, d) =>
      Array.from({ length: 5 }, (_, i) => file(`dead${d + 1}`, `${i}.wav`)),
    ).flat();
    const good = file("good", "good.wav");
    const dir = project("project", ["new/1.wav"]);
    // two projects or exports share the disks
    const both = [new WaveformFiles(), new WaveformFiles()];
    const tokens: string[][] = [];
    for (const files of both) tokens.push(await load(files, [good, ...paths]));
    dead.stat = true;
    const lost = both.flatMap((files, n) =>
      paths.flatMap((path, i) => {
        const token = tokens[n]?.[i + 1];
        return [
          files.piece(root, token, 0, 10),
          files.key(token),
          files.bytes(token),
          load(new WaveformFiles(), [path]),
        ];
      }),
    );
    try {
      await vi.waitFor(() => expect(dead.opened).toHaveLength(Math.min(disks, 3)));
      for (const [n, files] of both.entries()) {
        expect((await fsp.readFile(good)).length).toBe(244);
        expect((await loadProjectFolder(dir)).problems).toEqual([]);
        if (disks > 2) continue;
        const token = tokens[n]?.[0];
        expect(await files.piece(root, token, 0, 4)).toMatchObject({
          bytes: new Uint8Array(Buffer.from("RIFF")),
        });
        expect(await files.key(token)).toHaveProperty("hash");
        expect(await files.bytes(token)).toHaveLength(244);
      }
      expect(dead.opened.map((path) => basename(dirname(path))).sort()).toEqual(
        ["dead1", "dead2", "dead3"].slice(0, disks),
      );
    } finally {
      // someone writes to the pipe now: every open ends
      const writer = openSync(dead.pipe, constants.O_RDWR | constants.O_NONBLOCK);
      await Promise.allSettled(lost);
      closeSync(writer);
    }
  },
);

// the first look at a folder can't say which disk it is on, so the project's load tells
it.skipIf(process.platform === "win32")(
  "a disk that doesn't answer keeps one thread, however many of its folders are new, in a load too",
  async () => {
    execFileSync("mkfifo", [dead.pipe]);
    const lost = ["a", "b", "c", "d"].map((folder) =>
      project(`p${folder}`, [`dead1/${folder}/1.wav`]),
    );
    const good = project("good", ["new/1.wav"]);
    const loaded = await Promise.all(lost.map((dir) => loadProjectFolder(dir)));
    dead.stat = true;
    const hung: Promise<unknown>[] = [
      ...loaded.map((p) => new WaveformFiles().refresh(audioFilesOf(p))),
      ...lost.map((dir) => loadProjectFolder(dir)),
    ];
    try {
      await vi.waitFor(() => expect(dead.opened).toHaveLength(1));
      const p = await loadProjectFolder(good);
      expect(p.problems).toEqual([]);
      const files = new WaveformFiles();
      const { s0 } = await files.refresh(audioFilesOf(p));
      expect(await files.key(s0)).toHaveProperty("hash");
      expect(dead.opened).toHaveLength(1);
    } finally {
      const writer = openSync(dead.pipe, constants.O_RDWR | constants.O_NONBLOCK);
      await Promise.allSettled(hung);
      closeSync(writer);
    }
  },
);

it("a project's load waits for no more than what is being read, whatever waveforms are", async () => {
  const long = ["1", "2", "3"].map((name) => {
    const path = file("good", `${name}.wav`);
    truncateSync(path, 200_000_000);
    return path;
  });
  const dir = project(
    "project",
    Array.from({ length: 30 }, (_, i) => `audio${i % 3}/${i}.wav`),
  );
  const load = async () => {
    const p = await loadProjectFolder(dir);
    await new WaveformFiles().refresh(audioFilesOf(p));
  };
  // files written just now are looked at twice: this ends once the last one is old enough
  await new WaveformFiles().refresh(new Map([["last", join(dir, "project.json")]]));
  const waves = new WaveformFiles();
  const tokens = Object.values(await waves.refresh(new Map(long.map((path) => [path, path]))));
  done.length = 0;
  const keys = tokens.map((token) => waves.key(token));
  await vi.waitFor(() => expect(done).toContain("read"));
  await load();
  waves.close();
  // nobody waited for the waveforms: they were still being read
  expect(await Promise.all(keys)).toEqual([null, null, null]);
  const looks = done.slice(done.indexOf("look"), done.lastIndexOf("look") + 1);
  expect(looks.filter((what) => what === "look")).toHaveLength(60);
  // one may begin between the loader's looks at all files and the waveforms' own
  expect(looks.filter((what) => what === "read").length).toBeLessThanOrEqual(1);
});

it("loads that follow each other without a rest let one waiting piece in after each", async () => {
  const order: string[] = [];
  const three = async (what: "load" | "piece") => {
    for (let i = 0; i < 3; i++) {
      const read = async () => {
        order.push(what);
        await new Promise(setImmediate);
      };
      await inTurn("busy", what === "piece", read, what === "load");
    }
  };
  await Promise.all([three("load"), three("load"), three("piece")]);
  expect(order.join(" ")).toBe("load piece load piece load piece load load load");
});

describe("an export, while a disk is dead", () => {
  /** A read on the disk of dead1/ that gives nothing until the answer is called. */
  const hang = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    void inTurn(String(statSync(root, { bigint: true }).dev + 1n), true, () => promise);
    return resolve;
  };

  it("looks its sounds up all the same, and calls those on that disk slow", async () => {
    const p = await loadProjectFolder(project("p", ["dead1/a.wav", "dead1/b.wav", "good/c.wav"]));
    const back = hang();
    const sounds = await exportSounds(p, 90);
    back();
    for (const id of ["s0", "s1"])
      expect(await sounds.piece(id, 0, 4, 30_000)).toEqual({ reason: "slow" });
    expect(await sounds.piece("s2", 0, 4, 30_000)).toHaveProperty("bytes");
    expect(await sounds.piece("s3", 0, 4, 30_000)).toEqual({ reason: "missing" });
  });

  it("reads the project all the same: a sound is slow, a picture can't be read", async () => {
    const dir = project("p", ["dead1/a.wav", "good/b.wav"]);
    const file = join(dir, "project.json");
    const json = JSON.parse(await fsp.readFile(file, "utf8"));
    json.assets.push({ id: "photo", type: "image", path: "dead1/a.wav" });
    writeFileSync(file, JSON.stringify(json));
    await loadProjectFolder(dir);
    const back = hang();
    const p = await loadProjectFolder(dir, { limit: 90 });
    back();
    expect([...p.assetFiles.keys()]).toEqual(["s1"]);
    expect(p.problems).toMatchObject([
      { code: "unreadable-asset-file", message: expect.stringContaining('"photo"') },
    ]);
    const sounds = await exportSounds(p, 30_000);
    expect(await sounds.piece("s0", 0, 4, 30_000)).toEqual({ reason: "slow" });
  });
});

it("a long file that is read for its waveform lets pieces of others through", async () => {
  const [long, short] = [file("good", "long.wav", 4_000_000), file("good", "short.wav")];
  const files = new WaveformFiles();
  const [a, b] = await load(files, [long, short]);
  let read = false;
  const key = files.key(a).then((k) => {
    read = true;
    return k;
  });
  expect(await files.piece(root, b, 0, 4)).toHaveProperty("bytes");
  expect(read).toBe(false);
  expect(await key).toHaveProperty("hash");
});

describe("a file that is slow to read", () => {
  const MB = 1_048_576;
  /** The next read, once it waits. */
  const next = async () => {
    if (held.reads.length === 0)
      await new Promise<void>((came) => {
        held.came = came;
      });
    return held.reads.shift() as (typeof held.reads)[number];
  };
  /** Moves time only while no file step is under way: a read that is held hasn't begun. */
  const time = fakeTimeIo();
  /** Two sounds of an export, with their opening checks done. */
  const opened = async () => {
    const paths = ["a", "b"].map((name) => file("good", `${name}.wav`, MB));
    const sounds = await exportSounds(
      {
        dir: root,
        json: { assets: paths.map((path, i) => ({ id: `s${i}`, type: "audio", path })) },
        problems: [],
        assetFiles: new Map(paths.map((path, i) => [`s${i}`, path])),
      } as never,
      30_000,
    );
    for (const id of ["s0", "s1"])
      expect(await sounds.piece(id, 0, 4, 30_000)).toHaveProperty("bytes");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    held.on = true;
    return { sounds, paths };
  };

  it("is read for an export as long as each read gives something within 30 s", async () => {
    const { sounds } = await opened();
    const piece = sounds.piece("s0", 0, MB, 30_000);
    // it waits its turn behind the first, whose disk goes on giving
    const behind = sounds.piece("s1", 0, 4, 30_000);
    let read = 0;
    for (; read < MB; ) {
      const { length, go } = await next();
      expect(length).toBeLessThanOrEqual(65_536);
      read += length;
      await time.advance(28_000);
      go();
    }
    expect(await piece).toHaveProperty("bytes");
    (await next()).go();
    expect(await behind).toHaveProperty("bytes");
  });

  it("is given up by an export once it has given nothing for 30 s, with all on that disk", async () => {
    const { sounds } = await opened();
    let said: unknown;
    const piece = sounds.piece("s0", 0, MB, 30_000).then((answer) => {
      said = answer;
    });
    (await next()).go();
    const { go } = await next();
    await time.advance(29_000);
    await time.settle();
    expect(said).toBeUndefined();
    await time.advance(2000);
    await piece;
    expect(said).toEqual({ reason: "slow" });
    // no other wait of 30 s for a disk that is known to be silent
    expect(await sounds.piece("s1", 0, 4, 30_000)).toEqual({ reason: "slow" });
    held.on = false;
    go();
    await time.settle();
    // it is back
    vi.useRealTimers();
    expect(await sounds.piece("s1", 0, 4, 30_000)).toHaveProperty("bytes");
  });

  it("is waited for by the Preview without an end, and read in whole pieces, as before", async () => {
    const { paths } = await opened();
    held.on = false;
    const files = new WaveformFiles();
    const [token] = await load(files, paths);
    await files.piece(root, token, 0, 4);
    held.on = true;
    let over = false;
    const piece = files.piece(root, token, 0, MB).finally(() => {
      over = true;
    });
    const { length, go } = await next();
    expect(length).toBe(MB);
    await time.advance(600_000);
    await time.settle();
    expect(over).toBe(false);
    go();
    expect(await piece).toHaveProperty("bytes");
  });
});
