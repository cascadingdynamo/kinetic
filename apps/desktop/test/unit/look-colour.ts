/**
 * Colour arithmetic for the look guards that measure tokens without a window: a colour is sRGB
 * 0..1 with an alpha, read from a token's value (a hex, `transparent`, a `var()`, a two-part
 * `color-mix(in oklab, …)`).
 */
export type Rgb = [number, number, number];
export type Rgba = [...Rgb, number];

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
};

export function toOklab([r, g, b]: Rgb): Rgb {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const luminance = (c: Rgb) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);

/** The WCAG contrast ratio of two opaque colours. */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `top` painted over the opaque `under`. */
export function over(top: Rgba, under: Rgb): Rgb {
  const a = top[3];
  return [0, 1, 2].map((i) => (top[i] as number) * a + (under[i] as number) * (1 - a)) as Rgb;
}

/** How far apart two colours look (distance in OKLab; about 0.02 is a step the eye finds). */
export function apart(a: Rgb, b: Rgb): number {
  const [x, y] = [toOklab(a), toOklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** A stylesheet's custom properties by name (the first definition of each). */
export function tokensOf(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of css.matchAll(/(--k-[a-z0-9-]+)\s*:\s*([^;]+);/g))
    if (!map.has(m[1] as string)) map.set(m[1] as string, (m[2] as string).replace(/\s+/g, " "));
  return map;
}

/** What a custom property holds where a value is read. */
export type Tokens = (name: string) => string | undefined;

/** `value` with every `var()` written out. */
export function written(value: string, token: Tokens): string {
  return value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    const at = token(name);
    if (at === undefined) throw new Error(`no token ${name}`);
    return written(at, token);
  });
}

/** The colour `value` gives with `token`, or null when it is no colour. */
export function colourOf(value: string, token: Tokens): Rgba | null {
  const v = written(value, token).trim();
  if (v === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const n = Number.parseInt(hex[1] as string, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
  }
  // the first part holds the share: `color-mix(in oklab, A 40%, B)`, and either may be a mix
  const mix = /^color-mix\(in oklab,\s*(.+?)\s+([\d.]+)%,\s*(.+)\)$/.exec(v);
  if (!mix) return null;
  const p = Number(mix[2]) / 100;
  const a = colourOf(mix[1] as string, token);
  const b = colourOf(mix[3] as string, token);
  if (!a || !b) return null;
  // premultiplied, as color-mix() mixes: a transparent part gives only its alpha
  const alpha = a[3] * p + b[3] * (1 - p);
  if (alpha === 0) return [0, 0, 0, 0];
  const [x, y] = [toOklab([a[0], a[1], a[2]]), toOklab([b[0], b[1], b[2]])];
  const mixed = [0, 1, 2].map(
    (i) => ((x[i] as number) * a[3] * p + (y[i] as number) * b[3] * (1 - p)) / alpha,
  ) as Rgb;
  return [...fromOklab(mixed), alpha];
}
