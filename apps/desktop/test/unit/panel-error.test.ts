import { describe, expect, it } from "vitest";
import { panelErrorView } from "../../src/ui/panels/PanelErrorBoundary.js";

describe("panelErrorView", () => {
  it("names the panel and gives the reason on one line", () => {
    expect(panelErrorView("Preview", new Error("boom\nat x"))).toEqual({
      title: "Preview stopped working",
      body: "boom",
    });
  });

  it("clamps a long reason to 200 characters", () => {
    const { body } = panelErrorView("Preview", new Error("a".repeat(500)));
    expect(body.length).toBe(200);
    expect(body.endsWith("…")).toBe(true);
  });

  it("copes with a thrown string and an empty message", () => {
    expect(panelErrorView("X", "plain").body).toBe("plain");
    expect(panelErrorView("X", new Error("")).body).toBe("No details.");
  });

  it("after a failed Try again the title says so, so the retry visibly did something", () => {
    expect(panelErrorView("Preview", new Error("boom"), true).title).toBe(
      "Preview still isn't working",
    );
  });
});
