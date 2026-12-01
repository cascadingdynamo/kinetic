import { describe, expect, it } from "vitest";
import { requestScheme } from "../../src/main/request-filter.js";

describe("render host request filter", () => {
  it("allows only the app's scheme, blob: and data:", () => {
    expect(requestScheme("kinetic-host://host/host.html")).toEqual({
      scheme: "kinetic-host:",
      allowed: true,
    });
    expect(requestScheme("blob:kinetic-host://host/1234").allowed).toBe(true);
    expect(requestScheme("data:text/plain,x").allowed).toBe(true);
  });

  it("blocks file:, the network and unparsable URLs", () => {
    expect(requestScheme("file:///etc/hostname")).toEqual({ scheme: "file:", allowed: false });
    expect(requestScheme("http://127.0.0.1:1/x").allowed).toBe(false);
    expect(requestScheme("https://example.com/").allowed).toBe(false);
    expect(requestScheme("ws://example.com/").allowed).toBe(false);
    expect(requestScheme("not a url")).toEqual({ scheme: "invalid:", allowed: false });
  });
});
