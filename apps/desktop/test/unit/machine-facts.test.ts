/** Machine facts (ADR 0012): the shared names and rule, main's reader, and the UI's one door. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { installOf, machineFactsFrom, osOf, windowPlaceOf } from "../../src/main/machine-facts.js";
import {
  FACT_NAMES,
  FACT_PROFILES,
  FALLBACK_FACTS,
  type FactName,
  factNames,
  factsArg,
  factsFromArgv,
  type MachineFacts,
  meets,
} from "../../src/shared/machine-facts.js";
import { machineFacts } from "../../src/ui/machine-facts.js";

afterEach(() => vi.unstubAllGlobals());

const ubuntu: MachineFacts = {
  os: "linux",
  install: "appimage",
  sandbox: "off",
  windowPlace: "system",
};

describe("fact names", () => {
  it("are <fact>:<value> for every declared value", () => {
    expect(FACT_NAMES).toEqual([
      "os:linux",
      "os:windows",
      "os:mac",
      "install:dev",
      "install:appimage",
      "install:deb",
      "install:installer",
      "install:portable",
      "sandbox:on",
      "sandbox:off",
      "windowPlace:app",
      "windowPlace:system",
    ]);
    expect(factNames(ubuntu)).toEqual([
      "os:linux",
      "install:appimage",
      "sandbox:off",
      "windowPlace:system",
    ]);
  });

  it("the fallback is each fact's first value, frozen", () => {
    expect(FALLBACK_FACTS).toEqual({
      os: "linux",
      install: "dev",
      sandbox: "on",
      windowPlace: "app",
    });
    expect(Object.isFrozen(FALLBACK_FACTS)).toBe(true);
  });

  it("the profiles are Windows, Ubuntu-based and Arch-based", () => {
    expect(Object.keys(FACT_PROFILES)).toEqual(["windows", "ubuntu-based", "arch-based"]);
    expect(FACT_PROFILES["ubuntu-based"]).toEqual(ubuntu);
  });
});

describe("meets", () => {
  it("nothing required always meets", () => {
    expect(meets(undefined, ubuntu)).toBe(true);
    expect(meets([], ubuntu)).toBe(true);
  });

  it("every fact named must hold", () => {
    expect(meets(["sandbox:off"], ubuntu)).toBe(true);
    expect(meets(["sandbox:on"], ubuntu)).toBe(false);
    expect(meets(["os:linux", "sandbox:off"], ubuntu)).toBe(true);
    expect(meets(["os:linux", "sandbox:on"], ubuntu)).toBe(false);
    expect(meets(["os:windows", "sandbox:off"], ubuntu)).toBe(false);
  });

  it("two values of one fact mean either", () => {
    expect(meets(["install:appimage", "install:deb"], ubuntu)).toBe(true);
    expect(meets(["install:deb", "install:appimage"], { ...ubuntu, install: "deb" })).toBe(true);
    expect(meets(["install:installer", "install:portable"], ubuntu)).toBe(false);
    expect(meets(["os:windows", "os:linux", "sandbox:on"], ubuntu)).toBe(false);
  });

  it("an unknown name never meets, so a typo hides instead of shows", () => {
    expect(meets(["sandbox:of" as FactName], ubuntu)).toBe(false);
    expect(meets(["os:linux", "gpu:yes" as FactName], ubuntu)).toBe(false);
  });

  it("the profiles answer as their facts say", () => {
    const shows = (req: FactName[]) =>
      Object.entries(FACT_PROFILES)
        .filter(([, f]) => meets(req, f))
        .map(([n]) => n);
    expect(shows(["sandbox:off"])).toEqual(["ubuntu-based"]);
    expect(shows(["os:linux"])).toEqual(["ubuntu-based", "arch-based"]);
    expect(shows(["os:windows"])).toEqual(["windows"]);
  });
});

describe("the facts argument", () => {
  it("round-trips every profile", () => {
    for (const f of Object.values(FACT_PROFILES)) {
      expect(factsFromArgv(["x", factsArg(f), "--kinetic-version=1"])).toEqual(f);
    }
    expect(factsArg(ubuntu)).toBe(
      "--kinetic-facts=os:linux,install:appimage,sandbox:off,windowPlace:system",
    );
  });

  it("is frozen when read", () => {
    expect(Object.isFrozen(factsFromArgv([factsArg(ubuntu)]))).toBe(true);
  });

  it("a missing argument, fact or unknown value takes the fallback", () => {
    expect(factsFromArgv(["x"])).toEqual(FALLBACK_FACTS);
    expect(factsFromArgv(["--kinetic-facts=sandbox:off"])).toEqual({
      ...FALLBACK_FACTS,
      sandbox: "off",
    });
    expect(factsFromArgv(["--kinetic-facts=os:beos,install:deb,__proto__:x"])).toEqual({
      ...FALLBACK_FACTS,
      install: "deb",
    });
  });
});

describe("main's reader", () => {
  const env = (e: Record<string, string> = {}) => e as NodeJS.ProcessEnv;

  it("names the OS", () => {
    expect(osOf("win32")).toBe("windows");
    expect(osOf("linux")).toBe("linux");
    expect(osOf("darwin")).toBe("mac");
    expect(osOf("freebsd")).toBe("linux");
  });

  it("not packaged is dev, whatever the environment says", () => {
    expect(installOf({ platform: "linux", isPackaged: false, env: env({ APPIMAGE: "/a" }) })).toBe(
      "dev",
    );
    expect(installOf({ platform: "win32", isPackaged: false, env: env() })).toBe("dev");
  });

  it("Linux: APPIMAGE set is the AppImage, else the .deb", () => {
    expect(installOf({ platform: "linux", isPackaged: true, env: env({ APPIMAGE: "/k" }) })).toBe(
      "appimage",
    );
    expect(installOf({ platform: "linux", isPackaged: true, env: env() })).toBe("deb");
  });

  it("Windows: PORTABLE_EXECUTABLE_DIR set is portable, else the installer", () => {
    expect(
      installOf({
        platform: "win32",
        isPackaged: true,
        env: env({ PORTABLE_EXECUTABLE_DIR: "C:\\k" }),
      }),
    ).toBe("portable");
    expect(installOf({ platform: "win32", isPackaged: true, env: env() })).toBe("installer");
    // APPIMAGE means nothing on Windows
    expect(installOf({ platform: "win32", isPackaged: true, env: env({ APPIMAGE: "/k" }) })).toBe(
      "installer",
    );
  });

  it("window placement: Wayland's compositor places windows, everything else lets the app", () => {
    const wayland = env({ WAYLAND_DISPLAY: "wayland-0" });
    // Electron picks Wayland by itself where a Wayland display is there
    expect(windowPlaceOf({ platform: "linux", env: wayland })).toBe("system");
    expect(windowPlaceOf({ platform: "linux", env: env({ DISPLAY: ":0" }) })).toBe("app");
    // asked for X11 (XWayland) with --ozone-platform: the app places its windows
    expect(windowPlaceOf({ platform: "linux", env: wayland, ozonePlatform: "x11" })).toBe("app");
    // Electron 45 reads neither ELECTRON_OZONE_PLATFORM_HINT nor --ozone-platform-hint (gone
    // since Electron 38; neither name is in its binary): Wayland still, whatever they say
    expect(
      windowPlaceOf({
        platform: "linux",
        env: env({ WAYLAND_DISPLAY: "w", ELECTRON_OZONE_PLATFORM_HINT: "x11" }),
      }),
    ).toBe("system");
    // asked for Wayland where there is a Wayland display
    expect(windowPlaceOf({ platform: "linux", env: wayland, ozonePlatform: "wayland" })).toBe(
      "system",
    );
    expect(windowPlaceOf({ platform: "win32", env: wayland })).toBe("app");
  });

  it("puts the facts together, frozen", () => {
    const f = machineFactsFrom({
      platform: "linux",
      isPackaged: true,
      env: env({ APPIMAGE: "/k", WAYLAND_DISPLAY: "wayland-0" }),
      sandboxOff: true,
    });
    expect(f).toEqual(ubuntu);
    expect(Object.isFrozen(f)).toBe(true);
    expect(
      machineFactsFrom({ platform: "win32", isPackaged: true, env: env(), sandboxOff: false }),
    ).toEqual(FACT_PROFILES.windows);
  });
});

describe("machineFacts() in the UI", () => {
  it("reads the bridge's facts, frozen, the same object every time", () => {
    vi.stubGlobal("window", { kinetic: { app: { facts: { ...ubuntu } } } });
    const a = machineFacts();
    expect(a).toEqual(ubuntu);
    expect(Object.isFrozen(a)).toBe(true);
    expect(machineFacts()).toBe(a);
  });

  it("takes the fallback without a bridge, or for a value it doesn't know", () => {
    expect(machineFacts()).toEqual(FALLBACK_FACTS);
    vi.stubGlobal("window", {});
    expect(machineFacts()).toEqual(FALLBACK_FACTS);
    vi.stubGlobal("window", { kinetic: { app: { facts: { os: "beos", sandbox: "off" } } } });
    expect(machineFacts()).toEqual({ ...FALLBACK_FACTS, sandbox: "off" });
  });
});
