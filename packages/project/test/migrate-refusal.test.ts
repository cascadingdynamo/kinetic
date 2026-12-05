/**
 * migrateText checks its edited text against migrate() before returning it. This file breaks the
 * text edit on purpose (a wrong id written) to prove that a mismatch is refused, never returned.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/json-edit.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/json-edit.js")>();
  return {
    ...real,
    readJsonText: (text: string) => {
      const doc = real.readJsonText(text);
      return {
        ...doc,
        insertFirst: (obj: Parameters<typeof doc.insertFirst>[0], key: string, value: string) =>
          doc.insertFirst(obj, key, `${value}_wrong`),
      };
    },
  };
});

const { migrateText } = await import("../src/index.js");

describe("migrateText refuses text that does not match the upgrade", () => {
  it("returns an upgrade-mismatch problem and no text", () => {
    const text = JSON.stringify({
      schemaVersion: 1,
      tracks: [{ clips: [{ props: { a: { keyframes: [{ frame: 0 }] } } }] }],
    });
    const r = migrateText(text, () => "k_0");
    expect(r).toEqual({
      problem: expect.objectContaining({ code: "upgrade-mismatch", severity: "error", path: [] }),
    });
    expect("text" in r).toBe(false);
  });
});
