import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { codeLineHash } from "../../src/shared/code-line-hash.js";

const fx = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

describe("bundleComponents", () => {
  it("bundles the ok fixture into one ESM string", async () => {
    const r = await bundleComponents(fx("ok"));
    expect(r.problems).toEqual([]);
    expect(r.code).not.toBeNull();
    expect(r.code).toContain("__KINETIC__");
    expect(r.code).toContain("circlePath");
    expect(r.code).not.toContain("packages/engine");
    expect(r.code).toMatch(/export\s*\{[^}]*as default/);
  });

  it("default export is the array of component defs (lib excluded)", async () => {
    const r = await bundleComponents(fx("ok"));
    const g = globalThis as unknown as { __KINETIC__?: unknown };
    const engine = await import("@kinetic/engine");
    g.__KINETIC__ = { defineComponent: engine.defineComponent, p: engine.p, ease: engine.ease };
    try {
      const mod = (await import(
        `data:text/javascript;base64,${Buffer.from(r.code ?? "").toString("base64")}`
      )) as { default: { name: string }[] };
      expect(mod.default.map((c) => c.name)).toEqual(["Badge"]);
    } finally {
      delete g.__KINETIC__;
    }
  });

  it("says which file it loads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-bundle-"));
    try {
      mkdirSync(join(dir, "components"));
      for (const name of ["A", "B"])
        writeFileSync(
          join(dir, "components", `${name}.ts`),
          `globalThis.__KINETIC__.seen.push("${name}");\nexport default "${name}";\n`,
        );
      const { code } = await bundleComponents(dir);
      const g = globalThis as unknown as { __KINETIC__?: unknown };
      const seen: unknown[] = [];
      g.__KINETIC__ = { seen, loading: (file?: string) => seen.push(file) };
      try {
        await import(`data:text/javascript;base64,${Buffer.from(code ?? "").toString("base64")}`);
      } finally {
        delete g.__KINETIC__;
      }
      expect(seen).toEqual(["components/A.ts", "A", "components/B.ts", "B"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks Node built-ins with a located component-build problem", async () => {
    const r = await bundleComponents(fx("node-import"));
    expect(r.code).toBeNull();
    expect(r.problems).toHaveLength(1);
    const pr = r.problems[0];
    expect(pr?.code).toBe("component-build");
    expect(pr?.severity).toBe("error");
    expect(pr?.file).toBe("components/Bad.ts");
    expect(pr?.line).toBe(1);
    expect(pr?.message).toBe("'fs' is not available to components");
  });

  it("reports syntax errors with line and column", async () => {
    const r = await bundleComponents(fx("syntax-error"));
    expect(r.code).toBeNull();
    const pr = r.problems[0];
    expect(pr?.code).toBe("component-build");
    expect(pr?.file).toBe("components/Bad.ts");
    expect(pr?.line).toBe(1);
    expect(pr?.column).toBeGreaterThan(0);
    expect(pr?.lineHash).toBe(codeLineHash("export default defineComponent({ name: ;"));
  });

  it("reports a file without a default export", async () => {
    const r = await bundleComponents(fx("no-default"));
    expect(r.code).toBeNull();
    expect(r.problems[0]?.code).toBe("component-build");
    expect(r.problems[0]?.file).toBe("components/Nothing.ts");
  });

  it("does not resolve bare imports from the app's node_modules", async () => {
    const r = await bundleComponents(fx("zod-import"));
    expect(r.code).toBeNull();
    expect(r.problems[0]?.code).toBe("component-build");
    expect(r.problems[0]?.message).toContain("Could not resolve");
  });

  describe("the make-it-a-prop hint", () => {
    const LIVE = `import { defineComponent, p } from "kinetic";
export default defineComponent({
  name: "Live",
  props: { size: p.number({ default: 64 }) },
  draw(ctx, props) {
    ctx.fillStyle = "#ff0000";
    ctx.fillText("LIVE", 0, props.size);
  },
});
`;
    const project = (files: Record<string, string>): string => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-hints-"));
      mkdirSync(join(dir, "components"));
      for (const [name, text] of Object.entries(files))
        writeFileSync(join(dir, "components", name), text);
      return dir;
    };

    it("adds a suggestion per literal in a built component's draw, located in its file", async () => {
      const dir = project({ "Live.ts": LIVE });
      try {
        const r = await bundleComponents(dir);
        expect(r.code).not.toBeNull();
        expect(r.problems.map((p) => [p.severity, p.code, p.file, p.line, p.message])).toEqual([
          [
            "suggestion",
            "literal-in-draw",
            "components/Live.ts",
            6,
            'Live\'s draw uses the fixed color "#ff0000". Make it a prop with p.color() so each clip can set it in the Inspector, or name it in a constant at the top of the file if it never changes',
          ],
          [
            "suggestion",
            "literal-in-draw",
            "components/Live.ts",
            7,
            'Live\'s draw uses the fixed text "LIVE". Make it a prop with p.text() so each clip can set it in the Inspector, or name it in a constant at the top of the file if it never changes',
          ],
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("adds none when the components don't build (the build error is the one to fix)", async () => {
      const dir = project({ "Live.ts": LIVE, "Bad.ts": "export default (;" });
      try {
        const r = await bundleComponents(dir);
        expect(r.code).toBeNull();
        expect(r.problems.every((p) => p.code === "component-build")).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("the ok fixture raises none (the example: clip-content-time.test.ts)", async () => {
      expect((await bundleComponents(fx("ok"))).problems).toEqual([]);
    });
  });
});
