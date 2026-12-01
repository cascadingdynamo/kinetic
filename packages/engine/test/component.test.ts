import { describe, expect, it } from "vitest";
import { defineComponent } from "../src/component.js";
import { p } from "../src/props.js";

describe("defineComponent", () => {
  it("rejects non-PascalCase", () => {
    expect(() => defineComponent({ name: "barChart", props: {}, draw: () => {} })).toThrow(
      /PascalCase/,
    );
  });
  it("accepts PascalCase", () => {
    const c = defineComponent({ name: "BarChart", props: { n: p.number() }, draw: () => {} });
    expect(c.name).toBe("BarChart");
  });

  it("rejects a prop that is not a prop definition, naming component and prop", () => {
    expect(() =>
      // biome-ignore lint/suspicious/noExplicitAny: deliberately malformed props
      defineComponent({ name: "Title", props: { title: p.text as any }, draw: () => {} }),
    ).toThrow(
      'Component "Title": prop "title" is not a prop definition (did you write p.text instead of p.text()?)',
    );
    expect(() =>
      // biome-ignore lint/suspicious/noExplicitAny: deliberately malformed props
      defineComponent({ name: "Title", props: { n: 5 as any }, draw: () => {} }),
    ).toThrow('Component "Title": prop "n" is not a prop definition');
    expect(() =>
      defineComponent({
        name: "Title",
        // biome-ignore lint/suspicious/noExplicitAny: deliberately malformed nested props
        props: { rows: p.list(p.object({ w: {} as any })) },
        draw: () => {},
      }),
    ).toThrow('Component "Title": prop "rows" is not a prop definition (item.w: ');
    // biome-ignore lint/suspicious/noExplicitAny: deliberately malformed props
    expect(() => defineComponent({ name: "Title", props: null as any, draw: () => {} })).toThrow(
      'Component "Title": props must be an object',
    );
  });
});
