import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as defines from "../../apps/desktop/build-defines.mjs";
// @ts-expect-error plain .mjs script
import * as pkg from "../package/package.mjs";
// @ts-expect-error plain .mjs script
import * as stager from "../package/stage.mjs";

const { strictStrings, buildMode } = defines as {
  strictStrings: (env: Record<string, string | undefined>) => boolean;
  buildMode: (env: Record<string, string | undefined>) => Record<string, unknown>;
};
const { packageBuildEnv } = pkg as { packageBuildEnv: (version: string) => Record<string, string> };
const { stageBuildEnv } = stager as {
  stageBuildEnv: (env: Record<string, string | undefined>) => Record<string, string | undefined>;
};

describe("__KINETIC_STRICT_STRINGS__", () => {
  it("is true for dev and test builds", () => {
    expect(strictStrings({})).toBe(true);
    expect(strictStrings({ NODE_ENV: "production" })).toBe(true);
  });

  it("is false for the builds npm run package makes", () => {
    const env = stageBuildEnv({ ...process.env, ...packageBuildEnv("1.2.3") });
    expect(env.KINETIC_VERSION).toBe("1.2.3");
    expect(strictStrings(env)).toBe(false);
  });
});

describe("buildMode", () => {
  it("records the strings mode, so a dev run rebuilds a lenient package build (#75)", () => {
    expect(buildMode({}).strictStrings).toBe(true);
    const env = stageBuildEnv({ ...process.env, ...packageBuildEnv("1.2.3") });
    expect(buildMode(env).strictStrings).toBe(false);
  });
});
