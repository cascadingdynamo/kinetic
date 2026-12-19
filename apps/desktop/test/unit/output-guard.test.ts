/** Which files an output may not replace. The commands that ask: test/integration/cli.test.ts. */
import {
  type BigIntStats,
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileNamed } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportFile } from "../../src/main/mcp/export-file.js";
import { whyNotWrite } from "../../src/main/output-guard.js";

type Step = "stat" | "lstat" | "readlink" | "readFile" | "readdir" | "realpath";
let fault: { step: Step; path: string; skip?: number } | undefined;
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const read =
    (step: Step) =>
    async (...args: unknown[]) => {
      if (fault?.step === step && fault.path === args[0]) {
        if (fault.skip) fault.skip--;
        else {
          fault = undefined;
          throw Object.assign(new Error("unavailable"), { code: "EIO" });
        }
      }
      return (real[step] as (...args: unknown[]) => Promise<unknown>)(...args);
    };
  return {
    ...real,
    stat: vi.fn(read("stat")),
    lstat: read("lstat"),
    readlink: read("readlink"),
    readFile: read("readFile"),
    readdir: read("readdir"),
    realpath: read("realpath"),
  };
});

let base: string;
let dir: string;
const json = { assets: [{ id: "a", type: "image", path: "media/logo.png" }] };
const write = (file: string, text = "x") => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const why = (file: string, given: unknown = json) => whyNotWrite(file, { dir, json: given });

/** An unreadable path must stop this output check. The next check uses the disk again. */
async function interrupted(step: Step, path: string, file: string, given: unknown = json) {
  const before = await why(file, given);
  fault = { step, path };
  const stopped = await why(file, given);
  expect(fault).toBeUndefined();
  expect(stopped).toContain(`cannot write ${fileNamed(file)}: `);
  expect(stopped).toContain("try again");
  expect(stopped).not.toContain("another name");
  expect(await why(file, given)).toEqual(before);
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "kinetic-guard-"));
  dir = join(base, "project");
  write(join(dir, "project.json"), JSON.stringify(json));
  for (const file of [
    "project.json.backup",
    "project.json.backup.1",
    "media/logo.png",
    "components/Ok.ts",
    "components/lib/noise.png",
    "techniques/t/TECHNIQUE.md",
    ".kinetic/prefs.json",
    "shared/colors.ts",
    "renders/old.png",
  ])
    write(join(dir, file));
});
afterEach(() => {
  fault = undefined;
  vi.mocked(stat).mockRestore();
  rmSync(base, { recursive: true, force: true });
});

it.each([
  "project.json",
  "project.json.backup",
  "project.json.backup.1",
  "media/logo.png",
  "media/../media/logo.png",
  "components/Ok.ts",
  "components/lib/noise.png",
  "techniques/t/TECHNIQUE.md",
  ".kinetic/prefs.json",
  // a component may import it
  "shared/colors.ts",
  // not there yet, but Kinetic's own folder
  ".kinetic/new.png",
  ".kinetic/new cut.png", // forces a quoted path on every platform
])("refuses %s", async (file) => {
  const said = await why(join(dir, file));
  expect(said).toContain(`cannot write ${fileNamed(join(dir, file))}: `);
  expect(said).toContain("Choose another name");
});

it.each(["new.png", "media/new.png", "components/new.png", "renders/old.png", "none/new.png"])(
  "allows %s",
  async (file) => expect(await why(join(dir, file))).toBeNull(),
);

// the disks of a Mac and of Windows take these for the same names
it
  .runIf(process.platform === "darwin" || process.platform === "win32")
  .each([
    "Project.JSON",
    "MEDIA/Logo.PNG",
    "Components/OK.TS",
    "Techniques/T/technique.md",
    ".Kinetic/new.png",
  ])("refuses the other spelling %s", async (file) =>
  expect(await why(join(dir, file))).not.toBeNull(),
);

it("refuses a hard link to a file of the project", async () => {
  for (const [i, own] of ["project.json", "media/logo.png", "components/Ok.ts"].entries()) {
    const link = join(base, `${i}.png`);
    linkSync(join(dir, own), link);
    expect(await why(link), own).not.toBeNull();
  }
});

it.each([
  ["stat", "renders/alias.png", "media/logo.png"],
  ["readdir", ".", "project.json.backup"],
  ["readdir", "components", "components/Ok.ts"],
  ["readdir", "components/lib", "components/lib/noise.png"],
] as const)("protects a hard link when %s of %s fails", async (step, path, own) => {
  const file = join(dir, "renders/alias.png");
  linkSync(join(dir, own), file);
  expect(await why(file)).not.toBeNull();
  await interrupted(step, join(dir, path), file);
});

it("distinguishes an absent optional folder from one it cannot read", async () => {
  const file = join(dir, "renders/old.png");
  expect(await why(file)).toBeNull();
  await interrupted("readdir", join(dir, "techniques"), file);
  rmSync(join(dir, "techniques"), { recursive: true });
  expect(await why(file)).toBeNull();
});

it("requires a verified location for an existing output", async () => {
  const file = join(dir, "renders/old.png");
  expect(await why(file)).toBeNull();
  await interrupted("realpath", file, file);
});

it("can use the same name once the project folder can be checked", async () => {
  await interrupted("realpath", dir, join(dir, "new.png"));
});

it.each([
  ["readFile", "project.json", 0],
  ["readlink", "project.json", 0],
  ["stat", ".", 0],
  ["lstat", "out.mp4", 0],
  ["lstat", "out.mp4", 1],
] as const)(
  "an agent can retry when %s of %s fails after %i successful reads",
  async (step, path, skip) => {
    const project = realpathSync(dir);
    const occupied = step === "stat" || step === "lstat";
    if (occupied) write(join(project, "out.mp4"));
    const check = () =>
      exportFile(project, "out.mp4", { json, made: new Map(), outside: false, overwrite: false });
    fault = { step, path: join(project, path), skip };
    const stopped = await check();
    expect(fault).toBeUndefined();
    expect(stopped).toMatchObject({
      code: "export.cannotWrite",
      message: expect.stringContaining("cannot check"),
      fix: expect.stringContaining("try again"),
    });
    expect(stopped).not.toHaveProperty("accepted");
    expect(JSON.stringify(stopped)).not.toMatch(/another name|kinetic-guard-/);
    expect(await check()).toMatchObject(
      occupied ? { code: "export.exists", accepted: ["out-2.mp4"] } : { as: "new" },
    );
  },
);

it("skips an alternate name when it cannot check whether the file exists", async () => {
  const project = realpathSync(dir);
  write(join(project, "out.mp4"));
  write(join(project, "out-2.mp4"));
  fault = { step: "lstat", path: join(project, "out-2.mp4") };
  const options = { json, made: new Map(), outside: false, overwrite: false };
  expect(await exportFile(project, "out.mp4", options)).toMatchObject({
    code: "export.exists",
    accepted: ["out-3.mp4"],
  });
  expect(fault).toBeUndefined();
  expect(await exportFile(project, "out-3.mp4", options)).toHaveProperty("as", "new");
});

it("still protects the local folder when the output parent cannot be checked", async () => {
  await interrupted("stat", join(dir, ".kinetic"), join(dir, ".kinetic/new.png"));
});

it("requires a readable current asset list before writing a new output", async () => {
  const file = join(dir, "media/new.png");
  const project = join(dir, "project.json");
  write(project, JSON.stringify({ assets: [{ id: "a", type: "image", path: "media/new.png" }] }));
  expect(await why(file, {})).not.toBeNull();
  await interrupted("readFile", project, file, {});
});

it("waits for a parseable asset list when project.json is being saved", async () => {
  const file = join(dir, "media/new.png");
  const project = join(dir, "project.json");
  write(project, "{");
  expect(await why(file, {})).toContain("try again");
  write(project, "{}");
  expect(await why(file, {})).toBeNull();
});

// Windows lets only some users make links
it.skipIf(process.platform === "win32")(
  "refuses a link, whichever side of it is given",
  async () => {
    symlinkSync(join(dir, "project.json"), join(base, "out.png"));
    expect(await why(join(base, "out.png"))).not.toBeNull();
    symlinkSync(dir, join(base, "same"));
    expect(await why(join(base, "same", "components", "Ok.ts"))).not.toBeNull();
    expect(await why(join(base, "same", ".kinetic", "new.png"))).not.toBeNull();
    // the component is a link, and the output its file
    write(join(base, "Real.ts"));
    symlinkSync(join(base, "Real.ts"), join(dir, "components", "Linked.ts"));
    expect(await why(join(base, "Real.ts"))).not.toBeNull();
  },
);

it("knows an asset that project.json has named since it was read, and one it has lost since", async () => {
  expect(await why(join(dir, "renders/old.png"), {})).toBeNull();
  write(
    join(dir, "project.json"),
    JSON.stringify({ assets: [{ id: "b", type: "image", path: "renders/old.png" }] }),
  );
  expect(await why(join(dir, "renders/old.png"))).not.toBeNull();
  expect(await why(join(dir, "media/logo.png"))).not.toBeNull();
});

it("never looks at an asset outside the project, and still refuses its name", async () => {
  const there = join(base, "Movies", "there.png");
  const gone = join(base, "Movies", "gone.png");
  write(there);
  const assets = [there, gone, "../Movies/there.png", "../Movies/gone.png"].map((path, i) => ({
    id: `${i}`,
    type: "image",
    path,
  }));
  for (const path of [...assets.map((a) => a.path), "/elsewhere/x.png"]) {
    const named = { assets: [{ id: "o", type: "image", path }] };
    vi.mocked(stat).mockClear();
    expect(await why(join(dir, "renders/old.png"), named)).toBeNull();
    expect(await why(join(dir, "renders/new.png"), named)).toBeNull();
    const asked = vi.mocked(stat).mock.calls.map(([p]) => String(p));
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((p) => /Movies|elsewhere/.test(p))).toEqual([]);
  }
  expect(await why(there, { assets: assets.slice(0, 1) })).not.toBeNull();
  expect(await why(there, { assets: assets.slice(2, 3) })).not.toBeNull();
  expect(await why(join(base, "Movies", "free.png"), { assets })).toBeNull();
});

it("refuses a new file where a missing asset belongs, in any spelling", async () => {
  const gone = { assets: [{ id: "g", type: "image", path: "media/Caf\u00e9.png" }] };
  for (const name of ["Caf\u00e9.png", "caf\u00e9.PNG", "Cafe\u0301.png"])
    expect(await why(join(dir, "media", name), gone), name).toContain("Choose another name");
  expect(await why(join(dir, "media", "Cafe.png"), gone)).toBeNull();
});

// Windows lets only some users make links
describe.skipIf(process.platform === "win32")("with links", () => {
  it.each([
    ["loaded", "stat"],
    ["saved", "stat"],
    ["saved", "readFile"],
  ] as const)("protects a link in the %s asset list when %s fails", async (source, step) => {
    const asset = { assets: [{ id: "a", type: "image", path: "media/ref.png" }] };
    const reference = join(dir, "media/ref.png");
    const file = join(dir, "media/old.png");
    write(file);
    symlinkSync("old.png", reference);
    const given = source === "loaded" ? asset : {};
    const project = join(dir, "project.json");
    if (source === "saved") write(project, JSON.stringify(asset));
    expect(await why(file, given)).not.toBeNull();
    await interrupted(step, step === "stat" ? reference : project, file, given);
  });

  it("refuses a dangling output when its entry cannot be checked", async () => {
    const file = join(dir, "renders/alias.png");
    symlinkSync("new.png", file);
    await interrupted("lstat", file, file);
  });

  it("reserves a missing asset's name while its link or parent cannot be read", async () => {
    const asset = { assets: [{ id: "a", type: "image", path: "media/ref.png" }] };
    const reference = join(realpathSync(dir), "media/ref.png");
    symlinkSync("new.png", reference);
    const output = join(dir, "media/new.png");
    expect(await why(output, asset)).not.toBeNull();
    await interrupted("readlink", reference, output, asset);
    await interrupted("stat", dirname(output), output, asset);
    expect(await why(join(dir, "media/other.png"), asset)).toBeNull();
  });

  it("reserves a missing asset's name through links, also when the project changes", async () => {
    const reference = join(dir, "media/ref.png");
    const asset = { assets: [{ id: "a", type: "image", path: "media/ref.png" }] };
    const output = join(dir, "media/new.png");
    expect(await why(output)).toBeNull();
    symlinkSync("alias.png", reference);
    symlinkSync("new.png", join(dir, "media/alias.png"));
    write(join(dir, "project.json"), JSON.stringify(asset));
    expect(await why(output)).not.toBeNull();
    expect(await why(join(dir, "media/other.png"))).toBeNull();
    rmSync(reference);
    const external = join(base, "renders/new.png");
    mkdirSync(dirname(external));
    symlinkSync(external, reference);
    expect(await why(external)).not.toBeNull();
    expect(await why(join(base, "renders/other.png"))).toBeNull();
  });

  it("checks link identity again for a replacement after a project folder changes", async () => {
    const file = join(dir, "renders/old.png");
    expect(await why(file)).toBeNull();
    const alias = join(base, "alias");
    linkSync(file, alias);
    symlinkSync(alias, join(dir, "components/ref.png"));
    expect(await why(file)).not.toBeNull();
    expect(await why(join(dir, "renders/other.png"))).toBeNull();
  });

  it("refuses the project's own files when a link names its folder in another way", async () => {
    const other = join(base, "other");
    symlinkSync(dir, other);
    const folder = realpathSync(dir);
    write(join(dir, "pics", "a.png"));
    write(join(dir, "pics", "b.png"));
    symlinkSync("b.png", join(dir, "pics", "c.png"));
    write(join(base, "Movies", "d.png"));
    symlinkSync(join(other, "pics"), join(dir, "media", "far"));
    symlinkSync(join(other, "pics", "c.png"), join(dir, "components", "logo.png"));
    symlinkSync(join(other, "..", "Movies"), join(dir, "out"));
    const json = {
      assets: ["media/far/a.png", "out/d.png"].map((path) => ({ id: path, type: "image", path })),
    };
    const said = (file: string) => whyNotWrite(file, { dir: folder, json });
    for (const file of ["pics/a.png", "pics/b.png", "../Movies/d.png"])
      expect(await said(join(folder, file)), file).not.toBeNull();
    expect(await said(join(folder, "pics/new.png"))).toBeNull();
  });

  it("doesn't go round in folders that link to each other", async () => {
    symlinkSync(join(dir, "techniques"), join(dir, "components", "round"));
    symlinkSync(join(dir, "components"), join(dir, "techniques", "round"));
    symlinkSync(dir, join(dir, "components", "all"));
    expect(await why(join(dir, "components/Ok.ts"))).not.toBeNull();
    expect(await why(join(dir, "renders/old.png"))).toBeNull();
  }, 2_000);

  it("refuses a link to a file that isn't there", async () => {
    symlinkSync(join(dir, "media", "new.png"), join(base, "out.png"));
    expect(await why(join(base, "out.png"))).toContain("Choose another name");
  });

  it("still knows the other files when a folder can't be read, and those in it by name", async () => {
    const locked = join(dir, "components", "lib");
    linkSync(join(dir, "components", "Ok.ts"), join(base, "hard.png"));
    symlinkSync(join(locked, "noise.png"), join(base, "soft.png"));
    chmodSync(locked, 0o300);
    try {
      for (const file of [
        join(base, "hard.png"),
        join(locked, "noise.png"),
        join(base, "soft.png"),
      ])
        expect(await why(file), file).not.toBeNull();
    } finally {
      chmodSync(locked, 0o700);
    }
  });
});

it("goes by the path on a drive that gives every file the id 0", async () => {
  const real = vi.mocked(stat).getMockImplementation() as typeof stat;
  vi.mocked(stat).mockImplementation((async (...args: Parameters<typeof stat>) =>
    Object.assign((await real(...args)) as unknown as BigIntStats, { ino: 0n })) as typeof stat);
  expect(await why(join(dir, "media/logo.png"))).not.toBeNull();
  expect(await why(join(dir, "components/lib/noise.png"))).not.toBeNull();
  expect(await why(join(dir, "renders/old.png"))).toBeNull();
  expect(await why(join(dir, "renders/new.png"))).toBeNull();
});
