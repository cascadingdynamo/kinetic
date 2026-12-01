import { describe, expect, it } from "vitest";
import { osName } from "../../src/diagnostics/crash-report.js";

describe("osName", () => {
  it("names SteamOS from os-release", () =>
    expect(osName("linux", "7.2.7-valve2", () => 'NAME="SteamOS"\nPRETTY_NAME="SteamOS"\n')).toBe(
      "SteamOS",
    ));
  it("names Ubuntu with its version", () =>
    expect(osName("linux", "6.8", () => "PRETTY_NAME='Ubuntu 24.04 LTS'\n")).toBe(
      "Ubuntu 24.04 LTS",
    ));
  it("falls back to Linux <release> without os-release", () =>
    expect(osName("linux", "6.1.0", () => undefined)).toBe("Linux 6.1.0"));
  it("falls back when os-release has no PRETTY_NAME or the reader throws", () => {
    expect(osName("linux", "6.1.0", () => "NAME=Foo\n")).toBe("Linux 6.1.0");
    expect(
      osName("linux", "6.1.0", () => {
        throw new Error("nope");
      }),
    ).toBe("Linux 6.1.0");
  });
  it("uses the Windows product name", () =>
    expect(osName("win32", "10.0.22631", undefined, "Windows 11 Pro")).toBe("Windows 11 Pro"));
  it("falls back to Windows <release>", () =>
    expect(osName("win32", "10.0.22631", undefined, "")).toBe("Windows 10.0.22631"));
  it("names macOS and unknown platforms", () => {
    expect(osName("darwin", "24.1.0")).toBe("macOS 24.1.0");
    expect(osName("freebsd", "14.0")).toBe("freebsd 14.0");
  });
});
