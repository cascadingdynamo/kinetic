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
import { readlink, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileNamed } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { whyNotWrite } from "../../src/main/output-guard.js";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, readlink: vi.fn(real.readlink), stat: vi.fn(real.stat) };
});

let base: string;
let dir: string;
const json = { assets: [{ id: "a", type: "image", path: "media/logo.png" }] };
const write = (file: string, text = "x") => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const why = (file: string, given: unknown = json) => whyNotWrite(file, { dir, json: given });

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
  vi.mocked(readlink).mockRestore();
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
  it("reserves a missing asset's name while its link cannot be read", async () => {
    const asset = { assets: [{ id: "a", type: "image", path: "media/ref.png" }] };
    const reference = join(realpathSync(dir), "media/ref.png");
    symlinkSync("new.png", reference);
    const output = join(dir, "media/new.png");
    expect(await why(output, asset)).not.toBeNull();
    const real = vi.mocked(readlink).getMockImplementation() as typeof readlink;
    let fault = true;
    vi.mocked(readlink).mockImplementation((async (...args: Parameters<typeof readlink>) => {
      if (fault && args[0] === reference) {
        fault = false;
        throw Object.assign(new Error("unavailable"), { code: "EIO" });
      }
      return real(...args);
    }) as typeof readlink);
    expect(await why(output, asset)).toContain("Choose another name");
    expect(fault).toBe(false);
    expect(await why(output, asset)).not.toBeNull();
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
