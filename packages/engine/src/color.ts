export type Rgba = [number, number, number, number];

const HEX = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;

/** Parse `#RRGGBB` or `#RRGGBBAA` (case-insensitive); null otherwise. */
export function parseColor(s: string): Rgba | null {
  const m = HEX.exec(s);
  if (!m) return null;
  const rgb = m[1] as string;
  return [
    Number.parseInt(rgb.slice(0, 2), 16),
    Number.parseInt(rgb.slice(2, 4), 16),
    Number.parseInt(rgb.slice(4, 6), 16),
    m[2] === undefined ? 255 : Number.parseInt(m[2], 16),
  ];
}

const hex2 = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");

/** Lowercase `#rrggbb`, or `#rrggbbaa` when alpha < 255. */
export function formatColor(c: Rgba): string {
  const base = `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`;
  return c[3] < 255 ? base + hex2(c[3]) : base;
}

/** Per-channel linear interpolation, rounding half up. Throws on an unparseable input. */
export function lerpColor(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca) throw new Error(`lerpColor: invalid color ${JSON.stringify(a)}`);
  if (!cb) throw new Error(`lerpColor: invalid color ${JSON.stringify(b)}`);
  const ch = (i: 0 | 1 | 2 | 3) => Math.floor(ca[i] + (cb[i] - ca[i]) * t + 0.5);
  return formatColor([ch(0), ch(1), ch(2), ch(3)]);
}
