import { expect, it } from "vitest";
import { assetName } from "../../src/shared/clip-name.js";

it.each([
  [{ id: "a_1", path: "assets/fonts/Inter-Bold.ttf" }, "Inter-Bold.ttf"],
  [{ id: "a_1", path: "logo.png" }, "logo.png"],
  [{ id: "a_1", path: "assets/" }, "a_1"],
  [{ id: "a_1", path: 5 }, "a_1"],
  [{ id: "a_1" }, "a_1"],
])("names the asset %o %s", (asset, name) => {
  expect(assetName(asset)).toBe(name);
});
