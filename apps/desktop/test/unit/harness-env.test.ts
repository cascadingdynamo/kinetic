/** The environment the integration harness gives a process it starts (`envWith`). */
import { expect, it } from "vitest";
import { envWith } from "../integration/electron-harness.js";

// as a vitest worker on Windows inherits it: each name, and its upper-case copy
const inherited = {
  Path: "C:/bin",
  PATH: "C:/bin",
  npm_lifecycle_event: "test:integration",
  NPM_LIFECYCLE_EVENT: "test:integration",
};

it("on Windows an override, or a removal, replaces the name in every case", () => {
  expect(envWith(inherited, { npm_lifecycle_event: "cli" }, "win32")).toEqual({
    Path: "C:/bin",
    PATH: "C:/bin",
    npm_lifecycle_event: "cli",
  });
  expect(envWith(inherited, { npm_lifecycle_event: undefined, path: "D:/" }, "win32")).toEqual({
    path: "D:/",
  });
});

it("elsewhere names that differ by case are two variables", () => {
  expect(envWith(inherited, { npm_lifecycle_event: undefined, Path: "/b" }, "linux")).toEqual({
    Path: "/b",
    PATH: "C:/bin",
    NPM_LIFECYCLE_EVENT: "test:integration",
  });
});
