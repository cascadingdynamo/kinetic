/** Which files an output may not replace. The commands that ask: test/integration/cli.test.ts. */
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { whyNotWrite } from "../../src/main/output-guard.js";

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
afterEach(() => rmSync(base, { recursive: true, force: true }));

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
])("refuses %s", async (file) => {
  const said = await why(join(dir, file));
  expect(said).toContain(`cannot write ${join(dir, file)}: `);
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

it("refuses a new file where a missing asset belongs, in any spelling", async () => {
  const gone = { assets: [{ id: "g", type: "image", path: "media/Caf\u00e9.png" }] };
  for (const name of ["Caf\u00e9.png", "caf\u00e9.PNG", "Cafe\u0301.png"])
    expect(await why(join(dir, "media", name), gone), name).toContain("Choose another name");
  expect(await why(join(dir, "media", "Cafe.png"), gone)).toBeNull();
});
