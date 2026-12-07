import { describe, expect, it } from "vitest";
import { componentHints, drawLiterals } from "../src/index.js";

/** A component file whose draw body is `body`, with `props` in its props object. */
const component = (body: string, props = "") => `import { defineComponent, p } from "kinetic";

const LEFT = 96;

export default defineComponent<{ title: string; items: { label: string }[] }>({
  name: "Card",
  props: {
    title: p.text({ default: "Hello" }),
    color: p.color({ default: "#ff5a36" }),
    size: p.number({ min: 0, max: 400, default: 120 }),${props}
  },
  draw(ctx, props, time, h) {
${body}
  },
});
`;

const literals = (body: string, props = "") =>
  drawLiterals(component(body, props)).hints.map((h) => `${h.kind} ${h.literal}`);

describe("drawLiterals: what is a hint", () => {
  it("flags colors, drawn text and numbers other than the plain ones", () => {
    expect(
      literals(`    ctx.fillStyle = "#ff0000";
    ctx.fillText("LIVE", 40, 0);
    ctx.translate(0, -140 * time.progress);`),
    ).toEqual(['color "#ff0000"', 'text "LIVE"', "number 40", "number 140"]);
  });

  it("knows every color form, named colors too, but not transparent ones", () => {
    expect(
      literals(`    ctx.fillStyle = "#fff";
    ctx.fillStyle = 'rgba(255, 90, 54, 0.5)';
    ctx.fillStyle = "hsl(10 50% 50%)";
    ctx.fillStyle = "white";
    ctx.fillStyle = \`#123456\`;
    ctx.fillStyle = "transparent";
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillStyle = "#00000000";`),
    ).toEqual([
      'color "#fff"',
      "color 'rgba(255, 90, 54, 0.5)'",
      'color "hsl(10 50% 50%)"',
      'color "white"',
      "color `#123456`",
    ]);
  });

  it("flags a template that starts as a color", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding a template
    const tpl = "`rgba(255, 90, 54, ${props.alpha})`";
    expect(literals(`    ctx.fillStyle = ${tpl};`)).toEqual([`color ${tpl}`]);
  });

  it("leaves 0, 1, 2, -1 and simple fractions alone", () => {
    expect(
      literals(`    const a = 0 + 1 - 2 + -1 + -2 + 0.5 + .25 + 0.75 + 1.5 + 1e0;
    const b = 1 / 3 + 2 / 3 + 3 / 4 + time.width / 2;`),
    ).toEqual([]);
  });

  it("flags numbers that only look plain", () => {
    expect(literals("    const a = 0.3 + 3 + 1 / 5 + 2.5;")).toEqual([
      "number 0.3",
      "number 3",
      "number 5",
      "number 2.5",
    ]);
  });

  it("an array after a keyword is values, not an index", () => {
    expect(literals("    const [a] = (() => { return [12, 0]; })();")).toEqual(["number 12"]);
  });

  it("reports each literal once per component, at its first place", () => {
    const { hints } = drawLiterals(
      component("    ctx.fillRect(0, 0, 50, 50);\n    ctx.lineWidth = 50;"),
    );
    expect(hints).toEqual([{ kind: "number", literal: "50", line: 13, column: 24 }]);
  });
});

describe("drawLiterals: false positives it leaves alone", () => {
  it("nothing inside p.*() calls: the props object and a p call in draw", () => {
    expect(
      literals(
        "    const x = p.number({ default: 42 });",
        '\n    tint: p.color({ default: "red" }),',
      ),
    ).toEqual([]);
  });

  it("array indices and loop bounds", () => {
    expect(
      literals(`    const first = props.items[3];
    const deep = rows[0][5]?.[7];
    for (let i = 0; i < 12; i += 3) ctx.fillRect(i, 0, 1, 1);`),
    ).toEqual([]);
  });

  it("comments, regular expressions and strings that aren't colors or drawn text", () => {
    expect(
      literals(`    // fill with "#ff0000" at 40 px
    /* ctx.fillText("LIVE", 0, 0); 99 */
    ctx.textAlign = "center";
    const e = h.ease("easeOutCubic", time.progress);
    if (props.mode === "bottom-up") return;
    const r = /#fff 40/.test(props.title);
    ctx.font = "bold";`),
    ).toEqual([]);
  });

  it("template literals: their text and the code inside them", () => {
    const src =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding templates
      '    ctx.font = `330px "${h.font(props.font)}"`;\n    ctx.fillText(`${Math.round(props.v * 100)}%`, 0, 0);';
    expect(literals(src)).toEqual([]);
  });

  it("drawn text that isn't a literal, and a literal that isn't the drawn text", () => {
    expect(
      literals(`    ctx.fillText(props.title, 0, 0);
    ctx.fillText(String(props.n), 0, 0);
    ctx.fillText(props.title + "!", 0, 0);
    ctx.fillText(" ", 0, 0);
    ctx.measureText("Wide");`),
    ).toEqual([]);
  });

  it("random seeds", () => {
    expect(literals("    const j = time.random(since + 100) * 2 - 1;")).toEqual([]);
  });

  it("anything outside draw, such as a named constant at the top", () => {
    expect(literals("    ctx.fillRect(LEFT, 0, 1, 1);")).toEqual([]);
  });

  it("a file without a component, or without a draw it can find", () => {
    expect(drawLiterals("export const x = 40;").hints).toEqual([]);
    expect(drawLiterals('defineComponent({ name: "A", draw: drawIt });').hints).toEqual([]);
  });
});

describe("drawLiterals: the shapes of draw", () => {
  it("draw as a method with types, a function and an arrow", () => {
    const shapes = [
      "draw(ctx: CanvasRenderingContext2D, props: P): void { ctx.lineWidth = 7; }",
      "draw: function (ctx) { ctx.lineWidth = 7; }",
      "draw: (ctx) => { ctx.lineWidth = 7; }",
    ];
    for (const d of shapes) {
      const src = `defineComponent({ name: "A", props: { w: p.number({ default: 9 }) }, ${d} });`;
      expect(
        drawLiterals(src).hints.map((h) => h.literal),
        d,
      ).toEqual(["7"]);
    }
  });

  it("a nested object with its own draw key is not the component's draw", () => {
    const src = `defineComponent({ name: "A", props: { x: { draw() { return 9; } } }, draw(ctx) { ctx.lineWidth = 7; } });`;
    expect(drawLiterals(src).hints.map((h) => h.literal)).toEqual(["7"]);
  });
});

describe("componentHints", () => {
  it("gives suggestion-level problems naming the literal, the component and the fix", () => {
    const problems = componentHints(
      component('    ctx.fillStyle = "#ff0000";\n    ctx.fillText("LIVE", 40, 0);'),
      "components/Card.ts",
    );
    expect(problems).toEqual([
      {
        severity: "suggestion",
        code: "literal-in-draw",
        message:
          'Card\'s draw uses the fixed color "#ff0000". Make it a prop with p.color() so each clip can set it in the Inspector',
        path: [],
        file: "components/Card.ts",
        line: 13,
        column: 21,
      },
      expect.objectContaining({
        message:
          'Card\'s draw uses the fixed text "LIVE". Make it a prop with p.text() so each clip can set it in the Inspector',
        line: 14,
        column: 18,
      }),
      expect.objectContaining({
        message:
          "Card's draw uses the fixed number 40. Make it a prop with p.number() so each clip can set it in the Inspector",
      }),
    ]);
  });

  it("names the component by its file when it has no name", () => {
    const [p] = componentHints(
      "defineComponent({ draw(ctx) { ctx.lineWidth = 7; } });",
      "components/Glow.ts",
    );
    expect(p?.message).toMatch(/^Glow's draw/);
  });
});
