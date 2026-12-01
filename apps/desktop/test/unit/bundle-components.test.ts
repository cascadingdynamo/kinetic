import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";

const fx = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

describe("bundleComponents", () => {
  it("bundles the ok fixture into one ESM string", async () => {
    const r = await bundleComponents(fx("ok"));
    expect(r.problems).toEqual([]);
    expect(r.code).not.toBeNull();
    expect(r.code).toContain("__VIDEO_APP__");
    expect(r.code).toContain("circlePath");
    expect(r.code).not.toContain("packages/engine");
    expect(r.code).toMatch(/export\s*\{[^}]*as default/);
  });

  it("default export is the array of component defs (lib excluded)", async () => {
    const r = await bundleComponents(fx("ok"));
    const g = globalThis as unknown as { __VIDEO_APP__?: unknown };
    const engine = await import("@video-app/engine");
    g.__VIDEO_APP__ = { defineComponent: engine.defineComponent, p: engine.p, ease: engine.ease };
    try {
      const mod = (await import(
        `data:text/javascript;base64,${Buffer.from(r.code ?? "").toString("base64")}`
      )) as { default: { name: string }[] };
      expect(mod.default.map((c) => c.name)).toEqual(["Badge"]);
    } finally {
      delete g.__VIDEO_APP__;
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
});
