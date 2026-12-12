/**
 * The component table main runs the app's operations with (spec §4.1): the page's Preview worker
 * describes the components it loaded and the page publishes that to main. Null until the first
 * publish of the open project, after any component build error, and after another project opens.
 */
import { defineComponent, p } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { PageComponentTable } from "../../src/main/page-component-table.js";
import { componentsBuilt, describeComponents } from "../../src/worker/describe-components.js";

const Box = defineComponent({ name: "Box", props: { size: p.number({ min: 0 }) }, draw() {} });
const info = describeComponents(new Map([["Box", Box]]));

describe("PageComponentTable", () => {
  it("keeps the source of a valid component whose nested prop exceeds the description depth", () => {
    const t = new PageComponentTable();
    t.open("/p");
    let nested = p.number();
    for (let i = 0; i < 9; i++) nested = p.list(nested);
    const deep = defineComponent({ name: "Deep", props: { nested }, draw() {} });
    t.publish(
      "/p",
      describeComponents(new Map([["Deep", deep]]), new Map([["Deep", "components/Deep.ts"]])),
    );
    expect(t.get()?.has("Deep")).toBe(false);
    expect(t.file("Deep")).toBe("components/Deep.ts");
  });

  it("is null until the open project's page publishes", () => {
    const t = new PageComponentTable();
    expect(t.get()).toBeNull();
    t.open("/p");
    expect(t.get()).toBeNull();
    t.publish("/p", info);
    expect([...(t.get()?.keys() ?? [])]).toEqual(["Box"]);
    expect(t.get()?.get("Box")?.props.size?.kind).toBe("number");
  });

  it("keeps good files discoverable on a partial build without authorizing prop edits", () => {
    const t = new PageComponentTable();
    t.open("/p");
    t.publish(
      "/p",
      describeComponents(new Map([["Box", Box]]), new Map([["Box", "components/B.ts"]])),
      false,
    );
    expect(t.get()).toBeNull();
    expect(t.file("Box")).toBe("components/B.ts");
    t.open("/q");
    expect(t.file("Box")).toBeUndefined();
  });

  it("is null after a publish that says the components didn't build", () => {
    const t = new PageComponentTable();
    t.open("/p");
    t.publish("/p", info);
    t.publish("/p", null);
    expect(t.get()).toBeNull();
  });

  it("ignores a publish for another folder, and garbage", () => {
    const t = new PageComponentTable();
    t.open("/p");
    t.publish("/q", info);
    expect(t.get()).toBeNull();
    t.publish("/p", "nonsense");
    expect(t.get()).toBeNull();
    t.publish(42, info);
    expect(t.get()).toBeNull();
  });

  it("starts empty again when another project opens, or the project closes", () => {
    const t = new PageComponentTable();
    t.open("/p");
    t.publish("/p", info);
    t.open("/p");
    expect(t.get()).toBeNull();
    t.publish("/p", info);
    t.open(undefined);
    expect(t.get()).toBeNull();
    t.publish("/p", info);
    expect(t.get()).toBeNull();
  });
});

describe("componentsBuilt", () => {
  const problem = (code: string, severity: "error" | "warning" = "error") =>
    ({ severity, code, message: "m", path: [] }) as unknown as Problem;
  it("is false after any component-build error, true otherwise", () => {
    expect(componentsBuilt([])).toBe(true);
    expect(componentsBuilt([problem("invalid-prop")])).toBe(true);
    expect(componentsBuilt([problem("component-build", "warning")])).toBe(true);
    expect(componentsBuilt([problem("invalid-prop"), problem("component-build")])).toBe(false);
  });
});
