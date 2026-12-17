import { describe, expect, it } from "vitest";
import {
  BUILTIN_COMPONENTS,
  type DrawItem,
  defaultProps,
  defaultTransform,
  type RenderAssets,
  renderFrame,
} from "../src/index.js";
import { fakeCtx } from "./fake-ctx.js";

const W = 200;
const H = 100;
const bitmap = { width: 40, height: 20 } as unknown as ImageBitmap;
const assets: RenderAssets = {
  images: new Map([["pic", bitmap]]),
  fonts: new Map([["f", "Inter"]]),
};

function run(component: string, props: object) {
  const def = BUILTIN_COMPONENTS.get(component);
  const it: DrawItem = {
    clipId: "c",
    seed: "c",
    component,
    props: { ...defaultProps(def as never), ...props },
    transform: defaultTransform(W, H),
    time: { frame: 0, clipFrame: 0, clipDuration: 10, progress: 0, fps: 30, width: W, height: H },
    propIssues: [],
  };
  const { ctx, calls } = fakeCtx();
  const { errors } = renderFrame(
    { frame: 0, width: W, height: H, background: "#000000", items: [it] },
    ctx,
    BUILTIN_COMPONENTS,
    assets,
  );
  return { calls, errors };
}

describe("built-ins", () => {
  it("registers the five components", () => {
    expect([...BUILTIN_COMPONENTS.keys()].sort()).toEqual([
      "Caption",
      "Gradient",
      "Image",
      "Rect",
      "Text",
    ]);
  });

  it("Rect is centered", () => {
    const { calls, errors } = run("Rect", { w: 40, h: 20, fill: "#ff0000", radius: 3 });
    expect(errors).toEqual([]);
    const r = calls.find((c) => c.op === "roundRect");
    expect(r?.args).toEqual([80, 40, 40, 20, 3]);
    expect(calls.find((c) => c.op === "fill")?.fillStyle).toBe("#ff0000");
  });

  it("Text wraps on word boundaries", () => {
    const { calls, errors } = run("Text", { text: "aaa bbb ccc", font: "f", maxWidth: 70 });
    expect(errors).toEqual([]);
    const lines = calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(lines).toEqual(["aaa bbb", "ccc"]);
  });

  it("Text without a font asset is a missing-asset error (no fallback font)", () => {
    expect(run("Text", { text: "x", font: "" }).errors[0]?.kind).toBe("missing-asset");
    expect(run("Caption", { text: "x", font: "" }).errors[0]?.kind).toBe("missing-asset");
    // it says what isn't set, and how to set it (#495)
    expect(run("Text", { text: "x" }).errors[0]?.message).toBe(
      "No font is set: set one of the project's font assets, or add the font file to them first",
    );
  });

  it("Image fits and requires an asset", () => {
    expect(run("Image", { asset: "" }).errors[0]).toMatchObject({
      kind: "missing-asset",
      message:
        "No image is set: set one of the project's image assets, or add the image file to them first",
    });
    const { calls, errors } = run("Image", { asset: "pic", w: 100, h: 100, fit: "contain" });
    expect(errors).toEqual([]);
    expect(calls.find((c) => c.op === "drawImage")?.args).toEqual([bitmap, 50, 25, 100, 50]);
    const cover = run("Image", { asset: "pic", w: 100, h: 100, fit: "cover" });
    expect(cover.calls.find((c) => c.op === "drawImage")?.args).toEqual([
      bitmap,
      10,
      0,
      20,
      20,
      50,
      0,
      100,
      100,
    ]);
  });

  it("Image with a zero-size bitmap draws nothing (no NaN)", () => {
    const zero = { width: 0, height: 0 } as unknown as ImageBitmap;
    const a: RenderAssets = { images: new Map([["z", zero]]), fonts: new Map() };
    const def = BUILTIN_COMPONENTS.get("Image");
    const { ctx, calls } = fakeCtx();
    const { errors } = renderFrame(
      {
        frame: 0,
        width: W,
        height: H,
        background: "#000000",
        items: [
          {
            clipId: "c",
            seed: "c",
            component: "Image",
            props: { ...defaultProps(def as never), asset: "z" },
            transform: defaultTransform(W, H),
            time: {
              frame: 0,
              clipFrame: 0,
              clipDuration: 1,
              progress: 0,
              fps: 30,
              width: W,
              height: H,
            },
            propIssues: [],
          },
        ],
      },
      ctx,
      BUILTIN_COMPONENTS,
      a,
    );
    expect(errors).toEqual([]);
    expect(calls.some((c) => c.op === "drawImage")).toBe(false);
  });

  it("Gradient fills the full frame", () => {
    const { calls, errors } = run("Gradient", { from: "#000000", to: "#ffffff", angle: 180 });
    expect(errors).toEqual([]);
    expect(calls.filter((c) => c.op === "fillRect").at(-1)?.args).toEqual([0, 0, W, H]);
  });

  it("Caption draws a box and text", () => {
    const { calls, errors } = run("Caption", { text: "hi", font: "f", padding: 5 });
    expect(errors).toEqual([]);
    expect(calls.some((c) => c.op === "roundRect")).toBe(true);
    expect(calls.find((c) => c.op === "fillText")?.args[0]).toBe("hi");
  });
});
