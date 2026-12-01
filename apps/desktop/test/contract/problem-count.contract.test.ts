/** Contract: the built-in problem count is an extension that uses only the public API. */
import { describe, expect, it } from "vitest";
import { activateExtensions } from "../../src/ui/extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "../../src/ui/extensions/index.js";
import { problemCount } from "../../src/ui/extensions/problem-count/index.js";
import { statusItems } from "../../src/ui/shell/status-items.js";

const fakeDeps = { copyText: async () => {} };

describe("problemCount extension", () => {
  it("registers one right-side status item through the API", () => {
    const r = activateExtensions([problemCount], fakeDeps);
    expect(statusItems("right").map((i) => i.id)).toEqual(["problemCount.status"]);
    expect(statusItems("right")[0]?.order).toBe(100);
    r.deactivate();
    expect(statusItems("right")).toEqual([]);
  });

  it("is in the built-in list", () => {
    expect(BUILT_IN_EXTENSIONS.map((e) => e.id)).toEqual(["problemCount"]);
  });
});
