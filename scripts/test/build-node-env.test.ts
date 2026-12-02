import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as defines from "../../apps/desktop/build-defines.mjs";
// @ts-expect-error plain .mjs script
import * as stager from "../package/stage.mjs";

const { browserNodeEnv } = defines as {
  browserNodeEnv: (env: Record<string, string | undefined>) => string;
};
const { stageBuildEnv } = stager as {
  stageBuildEnv: (env: Record<string, string | undefined>) => Record<string, string | undefined>;
};

// #40: without a define, esbuild bundled React's development build into the packaged UI.
describe("process.env.NODE_ENV of the browser bundles", () => {
  it("is development for dev and test builds, so React's warnings help the tests", () => {
    expect(browserNodeEnv({})).toBe("development");
    expect(browserNodeEnv({ NODE_ENV: "production" })).toBe("development");
    expect(browserNodeEnv({ KINETIC_PACKAGE_BUILD: "0" })).toBe("development");
  });

  it("is production for the builds npm run package makes", () => {
    expect(browserNodeEnv(stageBuildEnv({ PATH: "/bin" }))).toBe("production");
  });
});
