import { describe, expect, it } from "vitest";
import { componentHints, drawLiterals } from "../src/index.js";

/** A component file whose draw body is `body`, with `helpers` after it. */
const component = (body: string, helpers = "") => `import { defineComponent, p } from "kinetic";

const LEFT = 96;
const SPEED = 3;
const COLORS = { sky: "#88aaff", size: 12 };

export default defineComponent<{ title: string; items: { label: string }[] }>({
  name: "Card",
  props: {
    title: p.text({ default: "Hello" }),
    color: p.color({ default: "#ff5a36" }),
    size: p.number({ min: 0, max: 400, default: 120 }),
  },
  draw(ctx, props, time, h) {
${body}
  },
});
${helpers}`;

const literals = (body: string, helpers?: string) =>
  drawLiterals(component(body, helpers)).hints.map((h) => `${h.kind} ${h.literal}`);

describe("drawLiterals: the numbers someone would change", () => {
  it("a duration or a speed: what the clock is divided or multiplied by", () => {
    expect(
      literals(`    const a = h.ease("easeOutCubic", time.clipFrame / 18);
    const b = Math.min(1, (time.frame - props.start) / 24);
    const c = Math.sin(time.clipFrame * 0.08) * 6;
    const d = 0.3 * time.frame;`),
    ).toEqual(["number 18", "number 24", "number 0.08", "number 0.3"]);
  });

  it("under another name for the clock too", () => {
    expect(
      literals(`    const now = time.clipFrame - props.start;
    const a = now / 15;
    const b = (now - 4) * 7;`),
    ).toEqual(["number 15", "number 7"]);
  });

  it("under a name for the clock in seconds, taken out of time, or kept from going below 0", () => {
    expect(
      literals(`    const t = time.frame / time.fps;
    const y = Math.sin(t * 6);
    const { frame: n, fps } = time;
    const a = n / 18;
    const s = n / fps, b = s * 7;
    const since = Math.max(0, time.frame - 5);
    const c = since / 14;
    const d = Math.max(0, time.frame - 5) / 16;`),
    ).toEqual(["number 6", "number 18", "number 7", "number 14", "number 16"]);
  });

  it("not under a name for how far something is, or for another value beside the clock", () => {
    expect(
      literals(`    const part = Math.max(0, time.frame - 5) / props.length;
    const x = part * 40;
    const seen = wave(time.frame), other = on ? frame : m;
    const y = seen * 30 + m * 50;
    const age = time.frame - i * 4;
    const kick = age < 0 ? 0 : wave(age), late = age - 5 > 0;
    const z = kick * 16 + late * 17;`),
    ).toEqual([]);
  });

  it("a name for the clock only where it is declared, and not where a helper has the same one", () => {
    const helper = "function outBounce(t) { return 7.5625 * t * t; }";
    const named = "    const t = time.frame / time.fps;";
    expect(literals(`${named}\n    const y = outBounce(t * 6);`, helper)).toEqual(["number 6"]);
    expect(literals(`${named}\n    dots.forEach((d, i) => line(t * 6, i));`)).toEqual(["number 6"]);
    expect(literals(`${named}\n    line(o.t * 7);`)).toEqual([]);
    for (const inner of [
      "const ease = (t: number): number => 7.5625 * t;",
      "const ease = t => 7.5625 * t;",
      "const ease = ({ t }) => { return 7.5625 * t; };",
      "function ease(t) { return 7.5625 * t; }",
      "for (const t of props.items) line(t * 7);",
      "if (on) { const n = 1, t = props.x; line(t * 7); }",
      "if (on) { const { t } = props; line(t * 7); }",
    ])
      expect(literals(`${named}\n    ${inner}`), inner).toEqual([]);
  });

  it("a count: a loop or a list that repeats 10 times or more", () => {
    expect(
      literals(`    for (let i = 0; i < 85; i++) star(i);
    const dots = Array.from({ length: 24 }, (_, i) => i);
    for (let leg = 0; leg < 4; leg++) line(leg);`),
    ).toEqual(["number 85", "number 24"]);
  });

  it("not where a loop that goes in steps ends: that is a place", () => {
    expect(literals("    for (let x = 0; x < 1920; x += 40) line(x);")).toEqual([]);
  });

  it("a size that is one of two", () => {
    expect(
      literals(`    const size = props.items.length > 3 ? 120 : 80;
    const gap = big ? 30 : 20;
    const speed = { slow: 3 };`),
    ).toEqual(["number 120", "number 80"]);
  });

  it("a size, a duration, a speed or a count by its name", () => {
    expect(
      literals(`    const fontSize = 120;
    const fadeFrames: number = 14;
    let wind_speed = -3;
    const starCount = 7;
    const radius = 240;`),
    ).toEqual(["number 120", "number 14", "number 3", "number 7", "number 240"]);
  });

  it("not what places a detail of a drawing", () => {
    expect(
      literals(`    ctx.translate(960, 540);
    ctx.ellipse(941, 815, 443, 59, 0, 0, Math.PI * 2);
    const doorWidth = 22, gap = 17, x = 103 + i * 925;
    ctx.lineWidth = 7;
    ctx.scale(time.width / 1920, time.height / 1080);
    const squash = 1 - 0.16 * Math.sin(t * Math.PI);
    if (time.frame > 90) return;`),
    ).toEqual([]);
  });

  it("not plain numbers, units and what is nearly 0 or 1", () => {
    expect(
      literals(`    const ms = (time.frame / time.fps) * 1000;
    const half = time.clipFrame / 2 + time.clipFrame * 0.25 + time.frame * 360;
    const speed = 0x1f, rate = 1e3, scale = 0.999, size = 1;`),
    ).toEqual([]);
  });

  it("not a function's answer that the clock only goes into", () => {
    expect(literals("    const y = wave(time.frame) * 40 + (wave(f) + x) * 30;")).toEqual([]);
  });
});

describe("drawLiterals: colors and text", () => {
  it("a color that is assigned, in every form, also one of two", () => {
    expect(
      literals(`    ctx.fillStyle = "#fff";
    ctx.strokeStyle = 'rgba(255, 90, 54, 0.5)';
    ctx.shadowColor = \`#123456\`;
    const accent = "hsl(10 50% 50%)";
    ctx.fillStyle = props.on ? "white" : "tomato";`),
    ).toEqual([
      'color "#fff"',
      "color 'rgba(255, 90, 54, 0.5)'",
      "color `#123456`",
      'color "hsl(10 50% 50%)"',
      'color "white"',
      'color "tomato"',
    ]);
  });

  it("not a transparent or computed color, nor the many given to gradients and helpers", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding templates
    const computed = "`rgba(255, 90, 54, ${props.alpha})`";
    expect(
      literals(`    ctx.fillStyle = "transparent";
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillStyle = "#00000000";
    ctx.fillStyle = ${computed};
    glow.addColorStop(0, "#ffcc00");
    dot(40, 30, 8, "#ff331093");
    const gloss = ["#658900", "#83a100"];`),
    ).toEqual([]);
  });

  it("drawn text, but no other string and no text that is worked out", () => {
    expect(
      literals(`    ctx.fillText("LIVE", 40, 0);
    ctx.fillText(props.title, 0, 0);
    ctx.fillText(props.title + "!", 0, 0);
    ctx.fillText(" ", 0, 0);
    ctx.measureText("Wide");
    ctx.textAlign = "center";`),
    ).toEqual(['text "LIVE"']);
  });
});

describe("drawLiterals: where a value is", () => {
  const body = `    const size = 64;
    ctx.fillStyle = "#ff0000";
    for (let i = 0; i < 30; i++) ctx.fillText("LIVE", i, time.clipFrame / 12);`;
  const all = ["number 64", 'color "#ff0000"', "number 30", 'text "LIVE"', "number 12"];

  it("counts the same in draw, in a helper it calls, and in a file that is no component", () => {
    const helper = `(ctx, props, time) {\n${body}\n}`;
    expect(literals(body)).toEqual(all);
    expect(literals("    paint(ctx, props, time);", `function paint${helper}`)).toEqual(all);
    expect(drawLiterals(`export function paint${helper}`)).toMatchObject({
      component: undefined,
      hints: all.map((x) => ({ literal: x.slice(x.indexOf(" ") + 1) })),
    });
  });

  it("not at the file's top level, where a constant has a name on purpose", () => {
    expect(literals("    ctx.fillRect(LEFT, time.frame / SPEED, 1, 1);")).toEqual([]);
    expect(drawLiterals('export const size = 40;\nexport const ink = "#140e2b";').hints).toEqual(
      [],
    );
  });

  it("not in comments, regular expressions and templates", () => {
    const template =
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text holding templates
      "ctx.font = `${time.frame * 12}px x`;";
    expect(
      literals(`    // const size = 40
    /* ctx.fillText("LIVE", 0, 0); */
    const r = /size = 40/.test(props.title);
    ${template}`),
    ).toEqual([]);
  });

  it("each once, at its first place", () => {
    const { hints } = drawLiterals("{\n  const size = 50;\n  const speed = 50;\n}");
    expect(hints).toEqual([{ kind: "number", literal: "50", line: 2, column: 16 }]);
  });
});

describe("componentHints", () => {
  const places = (n: number) =>
    Array.from({ length: n }, (_, i) => `    const a${i}Size = ${i + 3};`).join("\n");

  it("gives one suggestion for a file: the count, the first few, every place and the fix", () => {
    const source = component(
      `${places(3)}\n    ctx.fillStyle = "#ff0000";\n    ctx.fillText("LIVE", 0, 0);`,
    );
    const first = source.split("\n").findIndex((l) => l.includes("a0Size")) + 1;
    expect(componentHints(source, "components/Card.ts")).toEqual([
      {
        severity: "suggestion",
        code: "literal-in-draw",
        message: `Card has 5 fixed values clips can't change: 3 (line ${first}), 4 (line ${first + 1}), 5 (line ${first + 2}) and 2 more. Make each a prop, or keep it as a named constant at the top of the file`,
        path: [],
        file: "components/Card.ts",
        line: first,
        column: 20,
        places: [
          { what: "number 3", line: first, column: 20 },
          { what: "number 4", line: first + 1, column: 20 },
          { what: "number 5", line: first + 2, column: 20 },
          { what: 'color "#ff0000"', line: first + 3, column: 21 },
          { what: 'text "LIVE"', line: first + 4, column: 18 },
        ],
      },
    ]);
  });

  it("says one or two of them as such, and nothing about none", () => {
    const message = (n: number) =>
      componentHints(component(places(n)), "components/Card.ts")[0]?.message;
    expect(message(0)).toBeUndefined();
    expect(message(1)).toMatch(
      /^Card has 1 fixed value clips can't change: 3 \(line \d+\)\. Make it a prop, or keep it /,
    );
    expect(message(2)).toMatch(/: 3 \(line \d+\) and 4 \(line \d+\)\. Make each/);
  });

  it("names a file without a component's name by itself, a shared one by its place", () => {
    const name = (file: string) =>
      componentHints("function f() { const size = 7; }", file)[0]?.message.split(" has ")[0];
    expect(name("components/Glow.ts")).toBe("Glow");
    expect(name("components/lib/draw.ts")).toBe('"lib/draw.ts"');
  });

  it("cuts a long text short", () => {
    const [p] = componentHints(
      component(`    ctx.fillText("${"long ".repeat(50)}", 0, 0);`),
      "components/Card.ts",
    );
    expect(p?.places?.[0]?.what.length).toBeLessThan(50);
    expect(p?.message.length).toBeLessThan(250);
  });
});
