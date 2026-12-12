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
  userSetIds,
  whenZoneLibraryLoaded,
  zoneLibraryLoaded,
  zoneSet,
  zoneSets,
} from "../../src/ui/safe-zones/library.js";
import { acrossIpc } from "../helpers/across-ipc.js";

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

describe("userSetIds", () => {
  const id = (file: string) => userSetIds([file])[0];
  const HASHED = /^user\.(.+)-[0-9a-f]{6}$/;
  it("is user.<file stem>", () => {
    expect(id("tv-16x9.json")).toBe("user.tv-16x9");
    expect(id("TV.JSON")).toBe("user.TV");
  });
  it("spaces and other marks become dashes; letters and digits of any script stay", () => {
    expect(id("My TV  set.json")).toBe("user.My-TV-set");
    expect(id("Шорты 9×16.json")).toBe("user.Шорты-9-16");
    expect(id("cafe\u0301.json")).toBe("user.caf\u00e9"); // NFC: one é
    expect(id("a\u202Eb.json")).toBe("user.a-b"); // no text-direction controls
    expect(id("  -x- .json")).toBe("user.x");
  });
  it("a stem with nothing usable left is 'set'", () => {
    expect(id("???.json")).toBe("user.set");
    expect(id(".json")).toBe("user.set");
  });
  it("is at most 64 characters after 'user.'", () => {
    expect(id(`${"a".repeat(300)}.json`)).toBe(`user.${"a".repeat(64)}`);
  });
  it("a cut never leaves half of a letter outside the BMP", () => {
    expect(id(`a${"𝒜".repeat(40)}.json`)).toBe(`user.a${"𝒜".repeat(31)}`);
    const [x, y] = userSetIds([`x y${"𝒜".repeat(40)}.json`, `x?y${"𝒜".repeat(40)}.json`]);
    for (const v of [x, y]) {
      expect(v).toMatch(HASHED);
      expect((v as string).length - "user.".length).toBeLessThanOrEqual(64);
      expect(v).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });

  it("a clean name keeps its own id whatever else is in the folder, in either order", () => {
    expect(userSetIds(["a-b.json"])).toEqual(["user.a-b"]);
    const [spaced, clean] = userSetIds(["a b.json", "a-b.json"]);
    const [clean2, spaced2] = userSetIds(["a-b.json", "a b.json"]);
    expect(clean).toBe("user.a-b");
    expect(clean2).toBe("user.a-b");
    // The name that needed cleaning moves aside, with a suffix from its own name only.
    expect(spaced).toMatch(/^user\.a-b-[0-9a-f]{6}$/);
    expect(spaced2).toBe(spaced);
  });

  it("a name that needs cleaning keeps the plain cleaned id when nothing collides", () => {
    expect(userSetIds(["my set.json", "other.json"])).toEqual(["user.my-set", "user.other"]);
  });

  it("names that clean up the same both take a suffix from their own name, in any order", () => {
    const a = userSetIds(["my set.json", "my?set.json"]);
    const b = userSetIds(["my?set.json", "my set.json"]);
    expect(a[0]).toMatch(/^user\.my-set-[0-9a-f]{6}$/);
    expect(a[1]).toMatch(/^user\.my-set-[0-9a-f]{6}$/);
    expect(a[0]).not.toBe(a[1]);
    expect(b).toEqual([a[1], a[0]]);
  });

  it("every id is unique, even for a .json and a .JSON of one stem", () => {
    const ids = userSetIds(["a.json", "a.JSON", "a b.json", "a?b.json", "a-b.json"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe("user.a");
    expect(ids[4]).toBe("user.a-b");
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
    expect(zoneSet("user.my-set")).toMatchObject({ name: "TV" });
    await loadZoneLibrary(read([{ file: "my-set.json", json: TV }]));
    expect(zoneSet("user.my-set")).toMatchObject({ name: "TV" });
  });

  it("a reload replaces the user sets (a removed file's set goes)", async () => {
    await loadZoneLibrary(read([{ file: "tv.json", json: TV }]));
    await loadZoneLibrary(read([]));
    expect(zoneSet("user.tv")).toBeUndefined();
  });

  it("two loads at once can't interleave: the newer one's result stands", async () => {
    let release: (f: SafeZoneFile[]) => void = () => {};
    const slow = () => new Promise<SafeZoneFile[]>((r) => (release = r));
    const first = loadZoneLibrary(slow);
    await loadZoneLibrary(read([]));
    release([
      { file: "tv.json", json: TV },
      { file: "stale.json", error: "The file is empty." },
    ]);
    await first;
    expect(zoneSet("user.tv")).toBeUndefined();
    expect(listOutput()).toHaveLength(0);
  });

  it("an older read still lands while the newer one is out (the launch read is not thrown away)", async () => {
    let release: (f: SafeZoneFile[]) => void = () => {};
    const slow = () => new Promise<SafeZoneFile[]>((r) => (release = r));
    const launch = loadZoneLibrary(read([{ file: "tv.json", json: TV }]));
    const reopen = loadZoneLibrary(slow);
    await launch;
    expect(zoneSet("user.tv")?.name).toBe("TV");
    release([{ file: "tv.json", json: TV }]);
    await reopen;
    expect(zoneSet("user.tv")?.name).toBe("TV");
  });

  it("says when the first read has finished, failed reads too", async () => {
    expect(zoneLibraryLoaded()).toBe(false);
    let loaded = false;
    void whenZoneLibraryLoaded().then(() => {
      loaded = true;
    });
    await loadZoneLibrary(async () => {
      throw new Error("no folder");
    });
    expect(zoneLibraryLoaded()).toBe(true);
    await Promise.resolve();
    expect(loaded).toBe(true);
    await whenZoneLibraryLoaded();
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
      throw acrossIpc(new Error("It's a file, not a folder."), "library:safeZones");
    };
    await loadZoneLibrary(failing);
    await loadZoneLibrary(failing);
    expect(outputText()).toEqual([
      ["error", "Safe zones", "Couldn't read the safe zones folder: It's a file, not a folder."],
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
