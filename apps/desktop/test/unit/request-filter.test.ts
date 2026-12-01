import { describe, expect, it } from "vitest";
import { requestScheme } from "../../src/main/request-filter.js";

const HOST = ["kinetic-host", "blob", "data"];

describe("render host request filter", () => {
  it("allows only the app's scheme, blob: and data:", () => {
    expect(requestScheme("kinetic-host://host/host.html", HOST)).toEqual({
      scheme: "kinetic-host:",
      allowed: true,
    });
    expect(requestScheme("blob:kinetic-host://host/1234", HOST).allowed).toBe(true);
    expect(requestScheme("data:text/plain,x", HOST).allowed).toBe(true);
  });

  it("blocks file:, the network and unparsable URLs", () => {
    expect(requestScheme("file:///etc/hostname", HOST)).toEqual({
      scheme: "file:",
      allowed: false,
    });
    expect(requestScheme("http://127.0.0.1:1/x", HOST).allowed).toBe(false);
    expect(requestScheme("https://example.com/", HOST).allowed).toBe(false);
    expect(requestScheme("ws://example.com/", HOST).allowed).toBe(false);
    expect(requestScheme("not a url", HOST)).toEqual({ scheme: "invalid:", allowed: false });
  });

  it("takes the allowed schemes as a list: the UI window allows its own scheme, not the host's", () => {
    const ui = ["kinetic-ui", "blob", "data"];
    expect(requestScheme("kinetic-ui://app/index.html", ui).allowed).toBe(true);
    expect(requestScheme("kinetic-host://host/host.html", ui).allowed).toBe(false);
    expect(requestScheme("kinetic-ui://app/index.html", HOST).allowed).toBe(false);
  });
});
