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

  it("a color template with any channel computed is not a fixed color (N3)", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding templates
    const alpha = "`rgba(255, 90, 54, ${props.alpha})`";
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding templates
    const hex = "`#ff5a${props.blue}`";
    // a template with nothing computed is a written color like a string
    const plain = "`#123456`";
    expect(
      literals(
        `    ctx.fillStyle = ${alpha};\n    ctx.strokeStyle = ${hex};\n    ctx.shadowColor = ${plain};`,
      ),
    ).toEqual([`color ${plain}`]);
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
          'Card\'s draw uses the fixed color "#ff0000". Make it a prop with p.color() so each clip can set it in the Inspector, or name it in a constant at the top of the file if it never changes',
        path: [],
        file: "components/Card.ts",
        line: 13,
        column: 21,
      },
      expect.objectContaining({
        message:
          'Card\'s draw uses the fixed text "LIVE". Make it a prop with p.text() so each clip can set it in the Inspector, or name it in a constant at the top of the file if it never changes',
        line: 14,
        column: 18,
      }),
      expect.objectContaining({
        message:
          "Card's draw uses the fixed number 40. Make it a prop with p.number() so each clip can set it in the Inspector, or name it in a constant at the top of the file if it never changes",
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

describe("drawLiterals: the arithmetic of drawing is left alone (review I3)", () => {
  /** A realistic draw (the review's probe): before these cuts it gave 12 hints. */
  const realistic = `import { defineComponent, p } from "kinetic";
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export default defineComponent({
  props: { color: p.color("#ff5a36"), label: p.text("Hi"), size: p.number(48) },
  draw(ctx, props, env) {
    const t = Math.min(1, env.frame / env.fps);
    const deg = props.angle * Math.PI / 180;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 0.25;
    ctx.fillStyle = props.color;
    ctx.font = \`bold \${props.size}px Inter\`;
    ctx.textAlign = "center";
    const c = Math.round(255 * t);
    ctx.fillStyle = \`rgb(\${c}, \${c}, \${c})\`;
    ctx.fillText(props.label, 0, 0);
    const ms = env.frame / env.fps * 1000;
    const pct = Math.round(t * 100);
    ctx.fillText(\`\${pct}%\`, 0, 0);
    ctx.rotate(deg + Math.PI / 4);
    const e = easeOutCubic(t) * 1e-3;
    if (t > 0.999) ctx.fillStyle = "white";
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.setLineDash([4, 4]);
    const h = 0x1f;
    ctx.scale(-1, 1);
    const r = props.size * 0.6;
    ctx.fillText(props.label.toUpperCase() + " — ", 0, 0);
  },
  bounds(props) { return { x: 0, y: 0, w: 100, h: 100 }; },
});`;

  it("keeps only what a person would tune in a realistic draw", () => {
    expect(drawLiterals(realistic).hints.map((h) => `${h.kind} ${h.literal}`)).toEqual([
      'color "white"',
      'color "rgba(0,0,0,0.35)"',
      "number 4",
      "number 0.6",
    ]);
  });

  it("numbers inside a Math call", () => {
    expect(
      literals("    const a = Math.round(255 * t) + Math.max(12, props.size) + Math.pow(t, 3);"),
    ).toEqual([]);
  });

  it("a Math constant's divisor or multiplier", () => {
    expect(
      literals(
        "    const r = props.size * Math.PI / 180 + Math.PI / 4 + 3 * Math.PI + Math.E * 5;",
      ),
    ).toEqual([]);
  });

  it("hex, binary, octal and exponent forms", () => {
    expect(literals("    const a = 0x1f + 0b101 + 0o17 + 1e-3 + 2.5e3;")).toEqual([]);
  });

  it("unit conversions: 100, 180, 255, 360 and 1000 multiplied or divided", () => {
    expect(
      literals(`    const ms = (time.frame / time.fps) * 1000;
    const pct = t * 100;
    const turn = deg / 360;
    let v = c / 255;
    v *= 180;`),
    ).toEqual([]);
    // the same numbers on their own are settings
    expect(literals("    ctx.lineWidth = 100;\n    ctx.translate(360, 0);")).toEqual([
      "number 100",
      "number 360",
    ]);
  });

  it("tiny epsilons and near-1 clamps, but not a plain fraction near them", () => {
    expect(
      literals("    if (t > 0.999 || d < 0.001 || x > 0.995) return;\n    const e = 0.005;"),
    ).toEqual([]);
    expect(literals("    const a = 0.95 + 0.01;")).toEqual(["number 0.95", "number 0.01"]);
  });

  it("a color template with every channel or only the hue computed is not a fixed color", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding templates
    const computed = "`rgb(${c}, ${c}, ${c})`";
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding templates
    const partly = "`hsl(${h}, 50%, 40%)`";
    expect(literals(`    ctx.fillStyle = ${computed};\n    ctx.strokeStyle = ${partly};`)).toEqual(
      [],
    );
  });
});
