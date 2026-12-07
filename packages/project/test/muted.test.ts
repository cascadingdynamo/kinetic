/**
 * Muted checks (#15): `mutedReason` says whether one finding is muted for its clip in
 * project.json's `checks.muted`, and `markMuted` marks the agents' list with it (marked, never
 * dropped). Errors are never muted: muting can't make a broken clip draw.
 */
import { describe, expect, it } from "vitest";
import { canMute, markMuted, mutedReason, type Problem } from "../src/index.js";

const doc = {
  checks: {
    muted: [
      { check: "unknown-prop", clip: "c1", reason: "kept for the next version" },
      { check: "acme.contrast", clip: "c2", reason: "dark on purpose" },
    ],
  },
};

const warning = (code: Problem["code"], clipId?: string): Problem => ({
  severity: "warning",
  code,
  message: "m",
  path: [],
  ...(clipId !== undefined ? { clipId } : {}),
});

describe("mutedReason", () => {
  it("gives the reason of a warning or suggestion muted for its clip", () => {
    expect(mutedReason(doc, { severity: "warning", code: "unknown-prop", clip: "c1" })).toBe(
      "kept for the next version",
    );
    expect(mutedReason(doc, { severity: "suggestion", code: "acme.contrast", clip: "c2" })).toBe(
      "dark on purpose",
    );
  });

  it("is undefined for another clip, another check, no clip or no code", () => {
    expect(mutedReason(doc, { severity: "warning", code: "unknown-prop", clip: "c2" })).toBe(
      undefined,
    );
    expect(mutedReason(doc, { severity: "warning", code: "clip-overlap", clip: "c1" })).toBe(
      undefined,
    );
    expect(mutedReason(doc, { severity: "warning", code: "unknown-prop" })).toBe(undefined);
    expect(mutedReason(doc, { severity: "warning", clip: "c1" })).toBe(undefined);
  });

  it("canMute: a warning or suggestion with a check id and a clip", () => {
    expect(canMute({ severity: "warning", code: "a", clip: "c1" })).toBe(true);
    expect(canMute({ severity: "suggestion", code: "a", clip: "c1" })).toBe(true);
    expect(canMute({ severity: "error", code: "a", clip: "c1" })).toBe(false);
    expect(canMute({ severity: "warning", clip: "c1" })).toBe(false);
    expect(canMute({ severity: "warning", code: "a" })).toBe(false);
  });

  it("never mutes an error", () => {
    expect(mutedReason(doc, { severity: "error", code: "unknown-prop", clip: "c1" })).toBe(
      undefined,
    );
  });

  it("reads a document without checks, or with a broken checks member, as nothing muted", () => {
    const f = { severity: "warning", code: "unknown-prop", clip: "c1" } as const;
    expect(mutedReason({}, f)).toBe(undefined);
    expect(mutedReason(null, f)).toBe(undefined);
    expect(mutedReason({ checks: 3 }, f)).toBe(undefined);
    expect(mutedReason({ checks: { muted: {} } }, f)).toBe(undefined);
    expect(mutedReason({ checks: { muted: [null, { check: "unknown-prop" }] } }, f)).toBe(
      undefined,
    );
  });
});

describe("markMuted", () => {
  it("marks muted findings with their reason and keeps every finding, in order", () => {
    const list = [
      warning("unknown-prop", "c1"),
      warning("unknown-prop", "c2"),
      warning("odd-size"),
    ];
    const out = markMuted(list, doc);
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ ...list[0], muted: { reason: "kept for the next version" } });
    expect(out[1]).toEqual(list[1]);
    expect(out[2]).toEqual(list[2]);
  });

  it("returns the same array when nothing is muted", () => {
    const list = [warning("unknown-prop", "c3")];
    expect(markMuted(list, doc)).toBe(list);
    expect(markMuted(list, {})).toBe(list);
  });
});
