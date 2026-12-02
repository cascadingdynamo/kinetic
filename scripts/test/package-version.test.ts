import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs script without type declarations
import { packageVersion } from "../package/package.mjs";

const version = packageVersion as (
  args: string[],
  env: Record<string, string | undefined>,
  describeTag: () => string,
) => string;

const tag = (t: string) => () => t;
const noTag = () => {
  throw new Error("fatal: No names found");
};

describe("npm run package version", () => {
  it("takes --version first (the release workflow passes the computed version)", () => {
    expect(version(["--version", "1.2.3"], { KINETIC_VERSION: "9.9.9" }, tag("v0.5.0"))).toBe(
      "1.2.3",
    );
  });

  it("then KINETIC_VERSION", () => {
    expect(version([], { KINETIC_VERSION: "2.0.0" }, tag("v0.5.0"))).toBe("2.0.0");
  });

  it("locally defaults to the latest tag without its v", () => {
    expect(version(["--linux"], {}, tag("v0.5.0\n"))).toBe("0.5.0");
  });

  it("falls back to 0.0.0-dev without tags", () => {
    expect(version([], {}, noTag)).toBe("0.0.0-dev");
  });

  it("refuses a version that is not semver", () => {
    expect(() => version(["--version", "v1.2"], {}, noTag)).toThrow(/not a version/);
    expect(() => version(["--version"], {}, noTag)).toThrow(/not a version/);
    expect(() => version([], { KINETIC_VERSION: "1.2.3; rm" }, noTag)).toThrow(/not a version/);
  });
});
