import type { ResolvableProject } from "@video-app/engine";
import { describe, expectTypeOf, it } from "vitest";
import type { Project } from "../src/index.js";

describe("ResolvableProject", () => {
  it("is satisfied by Project", () => {
    expectTypeOf<Project>().toExtend<ResolvableProject>();
  });
});
