import { describe, expect, it } from "vitest";
import { aspectLabel, describeSize, findFormat, VIDEO_FORMATS } from "../src/index.js";

describe("VIDEO_FORMATS", () => {
  it("lists the 11 named formats with unique ids and sizes", () => {
    expect(VIDEO_FORMATS).toHaveLength(11);
    expect(new Set(VIDEO_FORMATS.map((f) => f.id)).size).toBe(11);
    expect(new Set(VIDEO_FORMATS.map((f) => `${f.width}x${f.height}`)).size).toBe(11);
  });
  it("only lists even sizes, so every format exports", () => {
    for (const f of VIDEO_FORMATS) {
      expect(f.width % 2).toBe(0);
      expect(f.height % 2).toBe(0);
    }
  });
});

describe("findFormat", () => {
  it("finds a named size", () => {
    expect(findFormat(1080, 1920)?.id).toBe("1080p-vertical");
    expect(findFormat(3840, 2160)?.name).toBe("4K UHD");
  });
  it("returns undefined for an unknown size", () => {
    expect(findFormat(1000, 700)).toBeUndefined();
  });
});

describe("aspectLabel", () => {
  it("uses the known aspect", () => {
    expect(aspectLabel(1080, 1350)).toBe("4:5");
  });
  it("maps a same-ratio size to the known aspect", () => {
    expect(aspectLabel(3200, 1800)).toBe("16:9");
    expect(aspectLabel(540, 960)).toBe("9:16");
  });
  it("reduces an unknown ratio", () => {
    expect(aspectLabel(1000, 600)).toBe("5:3");
  });
});

describe("describeSize", () => {
  it("describes a known vertical size", () => {
    expect(describeSize(1080, 1920)).toBe("1080 × 1920 · 9:16 vertical");
  });
  it("describes a known landscape size", () => {
    expect(describeSize(1920, 1080)).toBe("1920 × 1080 · 16:9");
  });
  it("describes a same-ratio size", () => {
    expect(describeSize(540, 960)).toBe("540 × 960 · 9:16 vertical");
  });
  it("describes an unknown size", () => {
    expect(describeSize(1000, 700)).toBe("1000 × 700 · 10:7");
  });
});
