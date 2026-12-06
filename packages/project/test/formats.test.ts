import { describe, expect, it } from "vitest";
import { aspectLabel, findFormat, VIDEO_FORMATS } from "../src/index.js";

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
  it("matches a known aspect within 1%", () => {
    expect(aspectLabel(2520, 1080)).toBe("21:9");
    expect(aspectLabel(1921, 1080)).toBe("16:9");
  });
  it("shows a decimal when the ratio does not reduce to small numbers", () => {
    expect(aspectLabel(1501, 1007)).toBe("1.49:1");
    expect(aspectLabel(1081, 1920)).toBe("9:16");
  });
  it("gives no label for sizes that are not positive whole numbers", () => {
    expect(aspectLabel(0, 0)).toBe("");
    expect(aspectLabel(1.5, 2)).toBe("");
  });
});
