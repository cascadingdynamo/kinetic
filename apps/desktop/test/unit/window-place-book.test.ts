/**
 * Main's one map of the remember:"state" windows' places (main/window-place.ts, `placeBook`):
 * written whole on every save, so places saved together (every ending) all keep. Real files, so
 * apart from window-place.test.ts's fake timers.
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { StateStore } from "../../src/main/state.js";
import { placeBook, type SavedPlace } from "../../src/main/window-place.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

describe("placeBook: every remember:state window's place, kept in one map", () => {
  const p = (width: number): SavedPlace => ({ width, height: 400 });

  it("each save writes the whole map, so two saves in one tick both survive", () => {
    const writes: Record<string, SavedPlace>[] = [];
    const book = placeBook({ initial: { old: p(300) }, write: (all) => writes.push(all) });
    book.save("settings", p(500));
    book.save("code", p(600));
    expect(writes.at(-1)).toEqual({ old: p(300), settings: p(500), code: p(600) });
    expect(book.get("settings")).toEqual(p(500));
    expect(book.all()).toEqual({ old: p(300), settings: p(500), code: p(600) });
    // what it hands out is a copy: a writer can't change the book
    (writes.at(-1) as Record<string, SavedPlace>).old = p(1);
    expect(book.get("old")).toEqual(p(300));
  });

  it("on the real state store: two places saved while a write is pending are both on disk", async () => {
    const dir = realTempDir("kinetic-places-");
    try {
      const { store } = await StateStore.load(dir);
      const book = placeBook({
        initial: store.get().windows,
        write: (windows) => void store.update({ windows }),
      });
      book.save("settings", p(500));
      book.save("code", p(600));
      await store.update({});
      const disk = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as {
        windows?: Record<string, SavedPlace>;
      };
      expect(disk.windows).toEqual({ settings: p(500), code: p(600) });
      expect(store.get().windows).toEqual({ settings: p(500), code: p(600) });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
