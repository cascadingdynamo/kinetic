import { describe, expect, it } from "vitest";
import { jsonTextWithin } from "../../src/main/store-json.js";

describe("JSON within a file's read limit", () => {
  it("counts UTF-8, escapes and the final newline at both size boundaries", () => {
    const value = { "a:b": ["é👋", '",:[]{}\\', {}, [], { x: true }], b: [0, 1] };
    const pretty = `${JSON.stringify(value, null, 2)}\n`;
    const compact = `${JSON.stringify(value)}\n`;
    const large = Buffer.byteLength(pretty);
    const small = Buffer.byteLength(compact);
    expect(jsonTextWithin(value, large)).toBe(pretty);
    expect(jsonTextWithin(value, large - 1)).toBe(compact);
    expect(jsonTextWithin(value, small)).toBe(compact);
    expect(jsonTextWithin(value, small - 1)).toBeUndefined();
  });
});
