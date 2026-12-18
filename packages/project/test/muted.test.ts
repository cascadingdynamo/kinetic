/**
 * Muted checks (#15): `mutedReason` says whether one finding is muted for its clip in
 * project.json's `checks.muted`, and `markMuted` marks the agents' list with it (marked, never
 * dropped). Errors are never muted: muting can't make a broken clip draw.
 */
import { say } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  canMute,
  checkIdOf,
  goneClipTargets,
  idleMutes,
  MUTED_CLIP_GONE,
  markMuted,
  mutedReason,
  muteTargetOf,
  type Problem,
} from "../src/index.js";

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
  message: say`m`,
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

describe("mute targets (fix round 1)", () => {
  const files = {
    checks: {
      muted: [{ check: "offscreen", clip: "c1", reason: "flies in" }],
      mutedFiles: [
        { check: "literal-in-draw", file: "components/Title.ts", reason: "the brand red" },
      ],
    },
  };
  const hint = {
    severity: "suggestion",
    code: "literal-in-draw",
    file: "components/Title.ts",
  } as const;

  it("a suggestion about a component file is muted for that file", () => {
    expect(muteTargetOf(hint)).toEqual({ check: "literal-in-draw", file: "components/Title.ts" });
    expect(mutedReason(files, hint)).toBe("the brand red");
    expect(mutedReason(files, { ...hint, file: "components/Other.ts" })).toBe(undefined);
  });

  it("only a suggestion is muted by file; a clip wins over a file", () => {
    expect(canMute({ ...hint, severity: "warning" })).toBe(false);
    expect(muteTargetOf({ ...hint, clip: "c1" })).toEqual({ check: "literal-in-draw", clip: "c1" });
  });

  it("an extension's check is named <source>/<code>, so a built-in code doesn't mute it", () => {
    const ext = {
      severity: "warning",
      code: "offscreen",
      clip: "c1",
      source: "acme.zones",
    } as const;
    expect(checkIdOf(ext)).toBe("acme.zones/offscreen");
    expect(mutedReason(files, ext)).toBe(undefined);
    expect(
      mutedReason(
        { checks: { muted: [{ check: "acme.zones/offscreen", clip: "c1", reason: "r" }] } },
        ext,
      ),
    ).toBe("r");
    // and the built-in one is not muted by the extension's entry
    expect(
      mutedReason(
        { checks: { muted: [{ check: "acme.zones/offscreen", clip: "c1", reason: "r" }] } },
        { severity: "warning", code: "offscreen", clip: "c1" },
      ),
    ).toBe(undefined);
  });

  it("the finding about a clip that is gone can't be muted; its targets are that clip's entries", () => {
    const gone = { severity: "warning", code: MUTED_CLIP_GONE, clip: "c9" } as const;
    expect(canMute(gone)).toBe(false);
    const d = {
      checks: {
        muted: [
          { check: "offscreen", clip: "c9", reason: "a" },
          { check: "offscreen", clip: "c1", reason: "b" },
          { check: "tiny-text", clip: "c9", reason: "c" },
        ],
      },
    };
    expect(goneClipTargets(d, gone)).toEqual([
      { check: "offscreen", clip: "c9" },
      { check: "tiny-text", clip: "c9" },
    ]);
    expect(goneClipTargets(d, { severity: "warning", code: "offscreen", clip: "c9" })).toEqual([]);
  });

  it("idleMutes: the entries no finding matches, not those of a clip that is gone", () => {
    const d = {
      checks: {
        muted: [
          { check: "offscreen", clip: "c1", reason: "a" },
          { check: "tiny-text", clip: "c2", reason: "b" },
          { check: "offscreen", clip: "c9", reason: "c" },
        ],
        mutedFiles: [{ check: "literal-in-draw", file: "components/Title.ts", reason: "d" }],
      },
    };
    const findings = [
      { severity: "warning", code: "offscreen", clip: "c1" },
      { severity: "warning", code: MUTED_CLIP_GONE, clip: "c9" },
    ] as const;
    expect(idleMutes(d, findings)).toEqual([
      { target: { check: "tiny-text", clip: "c2" }, reason: "b" },
      { target: { check: "literal-in-draw", file: "components/Title.ts" }, reason: "d" },
    ]);
  });

  it("markMuted marks a hint muted for its file", () => {
    const p: Problem = {
      severity: "suggestion",
      code: "literal-in-draw",
      message: say`m`,
      path: [],
      file: "components/Title.ts",
    };
    expect(markMuted([p], files)[0]?.muted).toEqual({ reason: "the brand red" });
  });
});
