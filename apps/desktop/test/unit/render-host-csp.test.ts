import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RENDER_HOST_CSP } from "../../src/host/csp.js";

const html = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "host", "host.html"),
  "utf8",
);

describe("render host CSP", () => {
  it("host.html's meta tag carries the same policy as the response header", () => {
    const meta = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1];
    expect(meta).toBe(RENDER_HOST_CSP);
  });

  it("allows no network and no remote scripts", () => {
    expect(RENDER_HOST_CSP).toContain("connect-src 'none'");
    expect(RENDER_HOST_CSP).toContain("default-src 'none'");
    expect(RENDER_HOST_CSP).toMatch(/script-src 'self' blob: 'wasm-unsafe-eval';/);
  });
});
