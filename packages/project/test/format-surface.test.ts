/**
 * Two guards on the project format: it never changes without a new `schemaVersion` and a migration,
 * or a written reason (format-surface.ts), and every number in it is whole frames or listed here
 * with what it is (hard rule 1: an unmarked frame count is missed when the frame rate changes).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { framed } from "../src/frame-marks.js";
import { CURRENT_SCHEMA_VERSION, migrate, migrateText, projectSchema } from "../src/index.js";
import {
  FORMAT_RULE,
  type FormatSnapshot,
  formatSchema,
  nextSnapshot,
  readSnapshot,
  type SchemaNode,
} from "./format-surface.js";

describe("the project format's snapshot", () => {
  it("matches the schema", () => {
    const { schemaVersion, schema } = readSnapshot() as FormatSnapshot;
    expect({ schemaVersion: CURRENT_SCHEMA_VERSION, schema: formatSchema() }, FORMAT_RULE).toEqual({
      schemaVersion,
      schema,
    });
  });

  it("every older version has a migration to the current one, in memory and as text", () => {
    for (let v = 1; v < CURRENT_SCHEMA_VERSION; v++) {
      const why = `schemaVersion ${v} isn't brought to ${CURRENT_SCHEMA_VERSION}: an older project wouldn't open. Add the step to migrate and migrateText (packages/project/src/migrate.ts).`;
      const want = { schemaVersion: CURRENT_SCHEMA_VERSION };
      expect(migrate({ schemaVersion: v }), why).toMatchObject({ json: want });
      const r = migrateText(`{"schemaVersion":${v}}`);
      expect("text" in r && JSON.parse(r.text), why).toEqual(want);
    }
  });

  it("a changed schema is refused without a new version or a reason, and the reason is kept", () => {
    const was = { schemaVersion: 3, noBump: ["a: kept"], schema: formatSchema() };
    const changed = formatSchema(projectSchema.extend({ markers: z.array(z.string()).optional() }));
    expect(() => nextSnapshot(was, 3, changed)).toThrow(FORMAT_RULE);
    expect(() => nextSnapshot(was, 3, changed, " ")).toThrow(FORMAT_RULE);
    expect(nextSnapshot(was, 3, changed, "markers: optional").noBump).toEqual([
      "a: kept",
      "markers: optional",
    ]);
    expect(nextSnapshot(was, 4, changed)).toEqual({
      schemaVersion: 4,
      noBump: [],
      schema: changed,
    });
    expect(nextSnapshot(was, 3, formatSchema())).toBe(was);
  });

  it("a frame mark is part of the format", () => {
    const n = () => z.object({ at: z.number().int() });
    const marked = z.object({ at: framed(z.number().int(), { kind: "point" }) });
    expect(formatSchema(marked)).not.toEqual(formatSchema(n()));
  });
});

/** Numbers of project.json that are not frames, and what each is. */
const NOT_FRAMES: Record<string, string> = {
  schemaVersion: "the format's own number",
  "settings.width": "pixels",
  "settings.height": "pixels",
  "settings.fps": "frames per second: the rate itself",
  "tracks.*.clips.*.volume": "a factor from 0 to 2",
};

/** Dotted paths (`*`: any item or key) of the numbers in `node` without a frame mark. */
function unmarkedNumbers(node: SchemaNode, path: string[] = []): string[] {
  if (node.kind !== undefined) return [];
  if (node.type === "number" || node.type === "integer") return [path.join(".")];
  const under = (n: SchemaNode | undefined, key: string) =>
    n ? unmarkedNumbers(n, [...path, key]) : [];
  return [
    ...new Set([
      ...Object.entries(node.properties ?? {}).flatMap(([k, n]) => under(n, k)),
      ...under(node.additionalProperties, "*"),
      ...under(node.items, "*"),
      ...[...(node.anyOf ?? []), ...(node.oneOf ?? [])].flatMap((n) => unmarkedNumbers(n, path)),
    ]),
  ];
}

describe("numbers in the project format", () => {
  it("are marked as frames, or listed with what they are", () => {
    expect(
      unmarkedNumbers(formatSchema()).sort(),
      "Time is whole frames (hard rule 1), and a frame rate change rescales only marked members. " +
        "Mark the number with framed(...) (packages/project/src/frame-marks.ts), or, if it isn't " +
        "time, add it to NOT_FRAMES in this file with its unit; take out an entry that is gone.",
    ).toEqual(Object.keys(NOT_FRAMES).sort());
  });

  it("finds an unmarked one at any depth: in a list, a record, a union, an optional", () => {
    const schema = z.looseObject({
      start: framed(z.number().int(), { kind: "point" }).optional(),
      fadeIn: z.number().int().optional(),
      markers: z.array(z.object({ at: z.number() })),
      byName: z.record(z.string(), z.number()),
      length: z.union([z.literal("fit"), z.number()]),
    });
    expect(unmarkedNumbers(formatSchema(schema))).toEqual([
      "fadeIn",
      "markers.*.at",
      "byName.*",
      "length",
    ]);
  });
});
