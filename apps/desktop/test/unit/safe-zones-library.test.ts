/**
 * The zone registry: the built-in sets plus the user's library files, validated. Bad files are
 * named once each in Output.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { SafeZoneFile } from "../../src/shared/bridge.js";
import { BUILTIN_SETS, DEVICES } from "../../src/shared/safe-zones/builtins.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import {
  loadZoneLibrary,
  phonesOf,
  resetZoneLibrary,
  subscribeZoneSets,
  userSetId,
  zoneSet,
  zoneSets,
} from "../../src/ui/safe-zones/library.js";

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const TV = {
  kineticSafeZones: 1,
  name: "TV",
  fit: "contain",
  basis: "estimate",
  summary: "A test set.",
  screens: ["tv"],
  devices: [{ id: "tv", name: "A TV", w: 1920, h: 1080, insets: NO_INSETS, src: "estimate" }],
  regions: [
    {
      id: "bug",
      label: "Channel bug",
      h: null,
      v: { edge: "bottom", near: 0, far: 100 },
      src: "estimate",
    },
  ],
};
const read = (files: SafeZoneFile[]) => async () => files;
const outputText = () => listOutput().map((e) => [e.level, e.source, e.text]);

beforeEach(() => {
  clearOutput();
  resetZoneLibrary();
});

describe("userSetId", () => {
  const id = (file: string, taken = new Set<string>()) => userSetId(file, taken);
  it("is user.<file stem>", () => {
    expect(id("tv-16x9.json")).toBe("user.tv-16x9");
    expect(id("TV.JSON")).toBe("user.TV");
  });
  it("spaces and other marks become dashes; letters and digits of any script stay", () => {
    expect(id("My TV  set.json")).toBe("user.My-TV-set");
    expect(id("Шорты 9×16.json")).toBe("user.Шорты-9-16");
    expect(id("café.json")).toBe("user.café"); // NFC: one é
    expect(id("a‮b.json")).toBe("user.a-b"); // no text-direction controls
    expect(id("  -x- .json")).toBe("user.x");
  });
  it("a stem with nothing usable left is 'set'", () => {
    expect(id("???.json")).toBe("user.set");
    expect(id(".json")).toBe("user.set");
  });
  it("is at most 64 characters after 'user.'", () => {
    const long = id(`${"a".repeat(300)}.json`);
    expect(long).toBe(`user.${"a".repeat(64)}`);
  });
  it("a cut never leaves half of a letter outside the BMP", () => {
    const astral = id(`a${"𝒜".repeat(40)}.json`);
    expect(astral).toBe(`user.a${"𝒜".repeat(31)}`);
    const taken = new Set([astral]);
    expect(userSetId(`a${"𝒜".repeat(40)}.json`, taken)).toBe(`user.a${"𝒜".repeat(30)}-2`);
  });
  it("two files that clean up to the same id get -2, -3 (taken ids are skipped)", () => {
    const taken = new Set<string>();
    expect(userSetId("my set.json", taken)).toBe("user.my-set");
    expect(userSetId("my-set.json", taken)).toBe("user.my-set-2");
    expect(userSetId("my_set.json", taken)).toBe("user.my_set");
    expect(userSetId("my?set.json", taken)).toBe("user.my-set-3");
    expect([...taken]).toEqual(["user.my-set", "user.my-set-2", "user.my_set", "user.my-set-3"]);
  });
});

describe("the zone registry", () => {
  it("holds the built-ins before anything is loaded", () => {
    expect(zoneSets().map((s) => s.id)).toEqual(BUILTIN_SETS.map((s) => s.id));
    expect(zoneSet("reels")).toBe(BUILTIN_SETS.find((s) => s.id === "reels"));
  });

  it("adds the valid user sets after the built-ins, with ids user.<stem>", async () => {
    await loadZoneLibrary(read([{ file: "tv.json", json: TV }]));
    expect(zoneSets().map((s) => s.id)).toEqual([...BUILTIN_SETS.map((s) => s.id), "user.tv"]);
    expect(zoneSet("user.tv")).toMatchObject({ id: "user.tv", name: "TV" });
    expect(outputText()).toEqual([]);
  });

  it("a bad file is skipped and named in Output: Couldn't read safe zones from <file>: <reason>", async () => {
    await loadZoneLibrary(
      read([
        { file: "tv.json", json: TV },
        {
          file: "broken.json",
          error: "It isn't valid JSON: the first mistake is on line 3, column 1.",
        },
        { file: "odd.json", json: { name: "x" } },
      ]),
    );
    expect(zoneSets().map((s) => s.id)).toContain("user.tv");
    expect(zoneSets().map((s) => s.id)).not.toContain("user.odd");
    expect(outputText()).toEqual([
      [
        "error",
        "Safe zones",
        "Couldn't read safe zones from broken.json: It isn't valid JSON: the first mistake is on line 3, column 1.",
      ],
      [
        "error",
        "Safe zones",
        expect.stringMatching(
          /^Couldn't read safe zones from odd\.json: This isn't a Kinetic safe-zone file/,
        ),
      ],
    ]);
  });

  it("a reload names a bad file again only when its reason changed", async () => {
    const bad: SafeZoneFile = { file: "broken.json", error: "The file is empty." };
    await loadZoneLibrary(read([bad]));
    await loadZoneLibrary(read([bad]));
    expect(listOutput()).toHaveLength(1);
    await loadZoneLibrary(read([{ file: "broken.json", error: "It's a folder, not a file." }]));
    expect(listOutput()).toHaveLength(2);
  });

  it("a set's id doesn't move when another file with the same cleaned name breaks", async () => {
    await loadZoneLibrary(
      read([
        { file: "my set.json", error: "The file is empty." },
        { file: "my-set.json", json: TV },
      ]),
    );
    expect(zoneSet("user.my-set-2")).toMatchObject({ name: "TV" });
    expect(zoneSet("user.my-set")).toBeUndefined();
  });

  it("a reload replaces the user sets (a removed file's set goes)", async () => {
    await loadZoneLibrary(read([{ file: "tv.json", json: TV }]));
    await loadZoneLibrary(read([]));
    expect(zoneSet("user.tv")).toBeUndefined();
  });

  it("tells subscribers when the sets change", async () => {
    let calls = 0;
    const off = subscribeZoneSets(() => calls++);
    await loadZoneLibrary(read([{ file: "tv.json", json: TV }]));
    off();
    await loadZoneLibrary(read([]));
    expect(calls).toBe(1);
  });

  it("a folder that can't be read is one Output line; the built-ins stay", async () => {
    const failing = async () => {
      throw new Error(
        "Error invoking remote method 'library:safeZones': Error: It's a file, not a folder.",
      );
    };
    await loadZoneLibrary(failing);
    await loadZoneLibrary(failing);
    expect(outputText()).toEqual([
      ["error", "Safe zones", "Couldn't read the safe-zones folder: It's a file, not a folder."],
    ]);
    expect(zoneSets()).toHaveLength(BUILTIN_SETS.length);
  });

  it("file names in Output are kept on one line", async () => {
    await loadZoneLibrary(read([{ file: "a\nb.json", error: "The file is empty." }]));
    expect(listOutput()[0]?.text).toBe(
      "Couldn't read safe zones from a?b.json: The file is empty.",
    );
  });
});

describe("phones are looked up per set", () => {
  it("a user set's own device wins inside that set only, even with a built-in id", async () => {
    const builtinId = DEVICES[0]?.id as string;
    const own = {
      id: builtinId,
      name: "My own phone",
      w: 400,
      h: 800,
      insets: NO_INSETS,
      src: "estimate",
    };
    await loadZoneLibrary(
      read([{ file: "mine.json", json: { ...TV, screens: [builtinId], devices: [own] } }]),
    );
    expect(phonesOf(zoneSet("user.mine") as never).map((d) => d.name)).toEqual(["My own phone"]);
    const builtinUser = BUILTIN_SETS.find((s) => s.screens.includes(builtinId));
    expect(builtinUser).toBeDefined();
    expect(phonesOf(builtinUser as never).find((d) => d.id === builtinId)?.name).toBe(
      DEVICES[0]?.name,
    );
  });
});
