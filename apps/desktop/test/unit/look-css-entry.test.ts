import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const uiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "ui");
const read = (rel: string) => readFileSync(join(uiDir, rel), "utf8");

describe("panel stylesheets travel with their panels", () => {
  it("the look entry imports no panel stylesheet", () => {
    expect(read("look/index.css")).not.toMatch(/panels\//);
  });
  it("each panel stylesheet is imported by its panel module", () => {
    expect(read("panels/Problems.tsx")).toMatch(/import "\.\/problems\.css"/);
    expect(read("panels/preview/PreviewPanel.tsx")).toMatch(/import "\.\/preview\.css"/);
  });
});
