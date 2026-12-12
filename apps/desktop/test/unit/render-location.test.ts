import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { codeLineHash } from "../../src/shared/code-line-hash.js";
import { renderLocator } from "../../src/worker/render-location.js";

it("tracks a real bundled throw to the imported helper, including UTF-8 and CRLF", async () => {
  const dir = mkdtempSync(join(tmpdir(), "loc-"));
  const line = '  throw new Error("déjà");';
  try {
    mkdirSync(join(dir, "components/lib"), { recursive: true });
    writeFileSync(
      join(dir, "components/lib/é.ts"),
      `export function fail(): never {\r\n${line}\r\n}`,
    );
    writeFileSync(
      join(dir, "components/Test.ts"),
      'import { fail } from "./lib/é"; export default { draw() { fail(); } };',
    );
    const { code } = await bundleComponents(dir);
    if (!code) throw new Error("fixture did not build");
    const url = `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
    const mod = await import(url);
    const locate = renderLocator(code, url);
    let thrown: unknown;
    try {
      mod.default[0].draw();
    } catch (error) {
      thrown = error;
    }
    expect(locate(thrown)).toEqual({
      file: "components/lib/é.ts",
      line: 2,
      column: 9,
      lineHash: codeLineHash(line),
    });
    expect(renderLocator(code, "blob:other")(thrown)).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function bundle(file: string, mappings: unknown = "AAAA"): string {
  const map = JSON.stringify({
    version: 3,
    sources: [file, "components/User.ts"],
    names: [],
    mappings,
    sourcesContent: ["boom", "fail()"],
  });
  return `boom\n//# sourceMappingURL=data:application/json;base64,${btoa(map)}\n`;
}

const error = Object.assign(new Error(), { stack: "Error\n    at draw (blob:current:1:1)" });

it("locates a caller below a bundled dependency or unmapped frame", () => {
  const failure = Object.assign(new Error(), {
    stack: "Error\n    at fail (blob:current:1:1)\n    at draw (blob:current:2:1)",
  });
  for (const mappings of ["AAAA;ACAA", ";ACAA", "A;ACAA"]) {
    const locate = renderLocator(bundle("node_modules/lib/index.js", mappings), "blob:current");
    expect(locate(failure)).toEqual({
      file: "components/User.ts",
      line: 1,
      column: 1,
      lineHash: codeLineHash("fail()"),
    });
  }
});

it("rejects non-numeric coordinates from malformed decoded mappings", () => {
  for (const segment of [
    [0, 0, 0, "bad"],
    [0, 0, "0", 0],
    [0, "0", 0, 0],
  ]) {
    const locate = renderLocator(bundle("components/A.ts", [[segment]]), "blob:current");
    expect(locate(error)).toBeUndefined();
  }
});

it("accepts only project code paths without normalizing traversal", () => {
  for (const file of [
    "../x.ts",
    "components/lib%2Fx.ts",
    "components/%2E%2E/components/x.ts",
    "components/../components/x.ts",
    "/components/x.ts",
    "node_modules/x.ts",
    "components/CON.ts",
  ]) {
    expect(renderLocator(bundle(file), "blob:current")(error)).toBeUndefined();
  }
});

it("finds an anonymous call below engine frames and decodes escaped filename punctuation", () => {
  const locate = renderLocator(bundle("components/A%23B.ts"), "blob:current");
  const failure = Object.assign(new Error(), {
    stack: "Error\n    at helper (app.js:3:1)\n    at blob:current:1:1",
  });
  expect(locate(failure)?.file).toBe("components/A#B.ts");
});

it("leaves untraceable failures unlocated", () => {
  const locate = renderLocator(bundle("components/A.ts"), "blob:current");
  expect(locate("no stack")).toBeUndefined();
  expect(
    locate(
      Object.defineProperty(new Error(), "stack", {
        get() {
          throw new Error("stack unavailable");
        },
      }),
    ),
  ).toBeUndefined();
  expect(renderLocator("bad map", "blob:current")(error)).toBeUndefined();
  expect(
    renderLocator("//# sourceMappingURL=data:application/json;base64,!", "blob:current")(error),
  ).toBeUndefined();
  expect(locate(error)?.file).toBe("components/A.ts");
});
