import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/ui/diagnostics.js", () => ({ sendDiag: vi.fn() }));

import type { UiText } from "../../src/shared/strings/index.js";
import {
  type AskRequest,
  getOverlay,
  getPaletteStage,
  openPaletteAsk,
  runFromPaletteList,
  setOverlay,
} from "../../src/ui/commands/overlays.js";
import {
  getCommands,
  isAvailable,
  matchShortcut,
  registerCommand,
  runCommand,
  unavailableReason,
} from "../../src/ui/commands/registry.js";
import { sendDiag } from "../../src/ui/diagnostics.js";
import { holdClose } from "../../src/ui/look/kit/close-guard.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerPanel } from "../../src/ui/panels/registry.js";
import {
  defineBuiltInValueKind,
  defineValueKind,
  defineValueType,
  getValueRequest,
  isDeadAsk,
  registerValueHost,
  requestValue,
  type ValueKind,
  type ValueType,
} from "../../src/ui/values/index.js";
import { standInOverlays } from "./overlay-stand-ins.js";

// the overlays opened here, without the shell's startup
standInOverlays();

const undo: (() => void)[] = [];
const keep = (off: () => void) => {
  undo.push(off);
  return off;
};
let onScreen = new Set<string>();
beforeEach(() => {
  onScreen = new Set();
  keep(setOnScreenQuery((id) => onScreen.has(id)));
  keep(defineValueType(frameType));
});
afterEach(() => {
  for (const off of undo.splice(0).reverse()) off();
  setOverlay(null);
  vi.mocked(sendDiag).mockClear();
  delete (globalThis as { document?: unknown }).document;
});

const title = "Go to Frame…" as UiText<"menu">;
const bad = { what: "Not a frame" as UiText<"errorWhat">, fix: "Type one" as UiText<"errorFix"> };

const frameType: ValueType<number> = {
  id: "frame",
  field: () => ({ min: 0, max: 100, chars: 3, error: bad }),
  format: (v) => String(v),
  hint: () => "Type a frame" as UiText<"description">,
  parse: (text) => {
    const n = Number(text);
    return text.trim() !== "" && Number.isInteger(n) ? { ok: true, value: n } : { ok: false };
  },
};

/** The ask the palette holds, or null while it is not asking. */
function asked(): AskRequest | null {
  const st = getPaletteStage();
  return getOverlay() === "palette" && st.stage === "ask" ? st.ask : null;
}
/** The one value the ask holds (every ask today takes one). */
const askedValue = () => {
  const a = asked();
  return a ? a.values[a.at] : undefined;
};

function kind(over: Partial<ValueKind<number>> = {}): ValueKind<number> {
  return {
    id: "playhead",
    owner: "kinetic",
    home: "preview",
    type: "frame",
    scope: "app",
    current: () => 5,
    ...over,
  };
}

describe("requestValue", () => {
  it("opens the home in place when its panel is on screen", () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    onScreen.add("preview");
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("home");
    expect(open).toHaveBeenCalledTimes(1);
    expect(asked()).toBeNull();
  });

  it("hands the home the request: its commit applies with the command's own apply and title", () => {
    keep(defineBuiltInValueKind(kind()));
    let got: { title: string; apply(v: number): void } | null = null;
    keep(
      registerValueHost<number>("playhead", {
        panelId: "preview",
        open: (req) => {
          got = req;
        },
      }),
    );
    onScreen.add("preview");
    const apply = vi.fn();
    expect(requestValue("playhead", { title, apply })).toBe("home");
    const req = got as { title: string; apply(v: number): void } | null;
    expect(req?.title).toBe(title);
    req?.apply(12);
    expect(apply).toHaveBeenCalledWith(12);
  });

  it("an app value whose home is not on screen: the palette asks, with no list to go back to", () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    const apply = vi.fn();
    expect(requestValue("playhead", { title, apply })).toBe("ask");
    expect(open).not.toHaveBeenCalled();
    const st = getPaletteStage();
    expect(st.stage === "ask" ? st.back : "not asking").toBeNull();
    const ask = asked();
    expect(ask?.title).toBe(title);
    expect(ask?.values.length).toBe(1);
    expect(ask?.at).toBe(0);
    expect(askedValue()?.kindId).toBe("playhead");
    askedValue()?.apply(7);
    expect(apply).toHaveBeenCalledWith(7);
  });

  it("asks in the palette when no host is registered, even with the home panel on screen", () => {
    keep(defineBuiltInValueKind(kind()));
    onScreen.add("preview");
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
  });

  it("answers none and opens nothing when there is no current value (no project)", () => {
    keep(defineBuiltInValueKind(kind({ current: () => null })));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    onScreen.add("preview");
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("none");
    expect(open).not.toHaveBeenCalled();
    expect(asked()).toBeNull();
  });

  it("never looks at focus: the same layout gives the same answer", () => {
    keep(defineBuiltInValueKind(kind()));
    keep(registerValueHost("playhead", { panelId: "preview", open: () => {} }));
    const doc = { activeElement: { tagName: "INPUT" } as unknown };
    (globalThis as { document?: unknown }).document = doc;
    const first = requestValue("playhead", { title, apply: () => {} });
    setOverlay(null);
    doc.activeElement = { tagName: "BUTTON" };
    expect(requestValue("playhead", { title, apply: () => {} })).toBe(first);
    onScreen.add("preview");
    doc.activeElement = { tagName: "INPUT" };
    const third = requestValue("playhead", { title, apply: () => {} });
    doc.activeElement = { tagName: "BUTTON" };
    expect(requestValue("playhead", { title, apply: () => {} })).toBe(third);
    expect(third).toBe("home");
  });

  it("reads the on-screen state once per request", () => {
    keep(defineBuiltInValueKind(kind()));
    keep(registerValueHost("playhead", { panelId: "preview", open: () => {} }));
    const query = vi.fn(() => true);
    keep(setOnScreenQuery(query));
    requestValue("playhead", { title, apply: () => {} });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("never calls a host whose dispose ran", () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    const off = registerValueHost("playhead", { panelId: "preview", open });
    off();
    onScreen.add("preview");
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
    expect(open).not.toHaveBeenCalled();
  });

  it("uses the latest host; an older one is used again once the newer is disposed", () => {
    keep(defineBuiltInValueKind(kind()));
    const a = vi.fn();
    const b = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open: a }));
    const offB = registerValueHost("playhead", { panelId: "preview", open: b });
    onScreen.add("preview");
    requestValue("playhead", { title, apply: () => {} });
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
    offB();
    offB(); // twice is harmless
    requestValue("playhead", { title, apply: () => {} });
    expect(a).toHaveBeenCalledTimes(1);
  });

  it("falls back to the palette's ask when the host's open throws, and logs it once", () => {
    keep(defineBuiltInValueKind(kind()));
    keep(
      registerValueHost("playhead", {
        panelId: "preview",
        open: () => {
          throw new Error("broken");
        },
      }),
    );
    onScreen.add("preview");
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
    setOverlay(null);
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
    expect(vi.mocked(sendDiag)).toHaveBeenCalledTimes(1);
  });

  it("falls back to the palette's ask when the on-screen query throws", () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    keep(
      setOnScreenQuery(() => {
        throw new Error("no dock");
      }),
    );
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
    expect(open).not.toHaveBeenCalled();
  });

  it("a second request while the palette asks replaces the first, never stacks", () => {
    keep(defineBuiltInValueKind(kind()));
    const first = vi.fn();
    const second = vi.fn();
    const other = "Set In Point…" as UiText<"menu">;
    requestValue("playhead", { title, apply: first });
    expect(requestValue("playhead", { title: other, apply: second })).toBe("ask");
    expect(asked()?.title).toBe(other);
    askedValue()?.apply(3);
    expect(second).toHaveBeenCalledWith(3);
    expect(first).not.toHaveBeenCalled();
  });

  it("the request goes when the palette closes or another overlay takes its place", () => {
    keep(defineBuiltInValueKind(kind()));
    requestValue("playhead", { title, apply: () => {} });
    setOverlay("shortcuts");
    expect(asked()).toBeNull();
    expect(getPaletteStage().stage).toBe("list");
    requestValue("playhead", { title, apply: () => {} });
    setOverlay(null);
    expect(asked()).toBeNull();
    // opened again, the palette shows its list
    setOverlay("palette");
    expect(getPaletteStage().stage).toBe("list");
  });

  it("an unknown kind throws", () => {
    expect(() => requestValue("nope", { title, apply: () => {} })).toThrow(/nope/);
  });
});

describe("a value kind's scope, and where it is asked (#132)", () => {
  /** Registers a command that asks for `kindId`; its run requests the value. */
  function asking(id: string, kindId: string, extra: object = {}) {
    const apply = vi.fn();
    keep(
      registerCommand({
        id,
        title,
        category: "Playback",
        asks: kindId,
        run: () => {
          requestValue(kindId, { title, apply });
        },
        ...extra,
      }),
    );
    const c = getCommands().find((x) => x.id === id);
    if (!c) throw new Error("not registered");
    return { c, apply };
  }

  it("a kind without a scope fails to define, naming the kind", () => {
    const { scope: _, ...unscoped } = kind();
    expect(() => defineBuiltInValueKind(unscoped as ValueKind<number>)).toThrow(/playhead/);
    expect(() =>
      defineValueKind({
        ...(unscoped as ValueKind<number>),
        id: "acme.speed",
        owner: "acme",
        home: "acme.panel",
      }),
    ).toThrow(/acme\.speed/);
    expect(() => defineBuiltInValueKind(kind({ scope: "element" as unknown as "app" }))).toThrow(
      /playhead/,
    );
  });

  it("run from the palette, an app value asks in the palette even with its home on screen", async () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    onScreen.add("preview");
    asking("test.goTo", "playhead");
    await runCommand("test.goTo", { via: "palette" });
    expect(open).not.toHaveBeenCalled();
    expect(askedValue()?.kindId).toBe("playhead");
  });

  it("run from the palette's list, Back returns to that list as it was", async () => {
    keep(defineBuiltInValueKind(kind()));
    asking("test.goTo", "playhead");
    setOverlay("palette");
    await runFromPaletteList({ query: "go to", index: 3 }, () =>
      runCommand("test.goTo", { via: "palette" }),
    );
    const st = getPaletteStage();
    expect(st.stage === "ask" ? st.back : "not asking").toEqual({ query: "go to", index: 3 });
  });

  it("run from the palette, a project value with its home on screen edits there", async () => {
    keep(defineBuiltInValueKind(kind({ id: "clipStart", scope: "project" })));
    const open = vi.fn();
    keep(registerValueHost("clipStart", { panelId: "preview", open }));
    onScreen.add("preview");
    asking("test.clipStart", "clipStart");
    await runCommand("test.clipStart", { via: "palette" });
    expect(open).toHaveBeenCalledTimes(1);
    expect(asked()).toBeNull();
    // and its answer, asked directly
    expect(requestValue("clipStart", { title, apply: () => {} })).toBe("home");
  });

  it("Project and element values whose panel is closed are unavailable.", () => {
    keep(defineBuiltInValueKind(kind({ id: "clipStart", scope: "project" })));
    const open = vi.fn();
    keep(registerValueHost("clipStart", { panelId: "preview", open }));
    expect(requestValue("clipStart", { title, apply: () => {} })).toBe("none");
    expect(open).not.toHaveBeenCalled();
    expect(asked()).toBeNull();
    expect(getOverlay()).toBeNull();
  });

  it("a command asking for a project value whose home is off screen is dimmed with its reason; its key does nothing", async () => {
    keep(
      registerPanel({
        id: "preview",
        title: "Preview",
        component: () => null,
        defaultPlacement: "right",
      }),
    );
    keep(defineBuiltInValueKind(kind({ id: "clipStart", scope: "project" })));
    keep(registerValueHost("clipStart", { panelId: "preview", open: () => {} }));
    const { c } = asking("test.clipStart", "clipStart", { shortcut: "Shift+J" });
    const press = {
      key: "J",
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      target: {},
      preventDefault: () => {},
    } as unknown as KeyboardEvent;
    expect(isAvailable(c)).toBe(false);
    expect(unavailableReason(c)).toBe("Needs the Preview panel on screen");
    expect(matchShortcut(press)).toBeUndefined();
    onScreen.add("preview");
    expect(isAvailable(c)).toBe(true);
    expect(unavailableReason(c)).toBeUndefined();
    expect(matchShortcut(press)?.id).toBe("test.clipStart");
  });

  it("a held question keeps its overlay: the home does not open behind it, and the answer is none", () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    onScreen.add("preview");
    setOverlay("shortcuts");
    const release = keep(holdClose(() => {}));
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("none");
    expect(open).not.toHaveBeenCalled();
    expect(getOverlay()).toBe("shortcuts");
    release();
  });

  it("a held question keeps its overlay: the palette does not ask in its place, and the answer is none", () => {
    keep(defineBuiltInValueKind(kind()));
    setOverlay("shortcuts");
    const release = keep(holdClose(() => {}));
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("none");
    expect(getOverlay()).toBe("shortcuts");
    expect(asked()).toBeNull();
    release();
  });

  it("a command's when runs once to say why it is unavailable", () => {
    keep(
      registerPanel({
        id: "preview",
        title: "Preview",
        component: () => null,
        defaultPlacement: "right",
      }),
    );
    keep(defineBuiltInValueKind(kind({ id: "clipStart", scope: "project" })));
    keep(registerValueHost("clipStart", { panelId: "preview", open: () => {} }));
    let on = true;
    const when = vi.fn(() => on);
    const { c } = asking("test.clipStart", "clipStart", { when });
    expect(unavailableReason(c)).toBe("Needs the Preview panel on screen");
    expect(when).toHaveBeenCalledTimes(1);
    // home on screen, `when` false: nothing to say, and `when` asked once
    onScreen.add("preview");
    on = false;
    when.mockClear();
    expect(unavailableReason(c)).toBeUndefined();
    expect(when).toHaveBeenCalledTimes(1);
  });

  it("a command asking for an app value is available with its home off screen", () => {
    keep(defineBuiltInValueKind(kind()));
    const { c } = asking("test.goTo", "playhead");
    expect(isAvailable(c)).toBe(true);
    expect(unavailableReason(c)).toBeUndefined();
  });
});

describe("an ask with nothing left to ask for (#132)", () => {
  it("an ask whose value cannot be resolved is a dead ask: the palette closes it", () => {
    keep(defineBuiltInValueKind(kind()));
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
    expect(isDeadAsk()).toBe(false);
    // an ask for a kind nobody defined (opened past requestValue): nothing to draw
    openPaletteAsk({ title, values: [{ kindId: "test.gone", apply: () => {} }], at: 0 }, null);
    expect(getValueRequest()).toBeNull();
    expect(isDeadAsk()).toBe(true);
    setOverlay(null);
    expect(isDeadAsk()).toBe(false);
  });

  it("the value's type going away mid-ask closes the palette", () => {
    const offType = defineValueType({ ...frameType, id: "test.frame" });
    keep(defineBuiltInValueKind(kind({ id: "count", type: "test.frame" })));
    expect(requestValue("count", { title, apply: () => {} })).toBe("ask");
    offType();
    expect(getOverlay()).toBeNull();
    expect(isDeadAsk()).toBe(false);
  });
});

describe("value kinds", () => {
  it("rejects a duplicate kind id", () => {
    keep(defineBuiltInValueKind(kind()));
    expect(() => defineBuiltInValueKind(kind())).toThrow(/already/);
    keep(defineValueKind(kind({ id: "acme.speed", owner: "acme", home: "acme.panel" })));
    expect(() =>
      defineValueKind(kind({ id: "acme.speed", owner: "acme", home: "acme.panel" })),
    ).toThrow(/already/);
  });

  it("an extension kind's id and home must both be its owner's", () => {
    expect(() =>
      defineValueKind(kind({ id: "acme.speed", owner: "acme", home: "other.panel" })),
    ).toThrow(/home/);
    expect(() =>
      defineValueKind(kind({ id: "acme.speed", owner: "acme", home: "preview" })),
    ).toThrow(/home/);
    expect(() =>
      defineValueKind(kind({ id: "other.speed", owner: "acme", home: "acme.panel" })),
    ).toThrow(/acme\./);
  });

  it("a dot-less (built-in) id only through defineBuiltInValueKind", () => {
    expect(() => defineValueKind(kind({ id: "speed", owner: "acme", home: "acme.panel" }))).toThrow(
      /built-in/,
    );
    expect(() => defineBuiltInValueKind(kind({ id: "acme.speed" }))).toThrow(/built-in/);
    expect(() => defineBuiltInValueKind(kind({ home: "acme.panel" }))).toThrow(/home/);
  });

  it("dispose frees the id; an old dispose never removes a newer kind", () => {
    const off = defineBuiltInValueKind(kind());
    off();
    keep(defineBuiltInValueKind(kind()));
    off();
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
  });

  it("removing a value type removes its kinds, their hosts and their open box", () => {
    const offType = keep(defineValueType({ ...frameType, id: "count" }));
    keep(defineBuiltInValueKind(kind({ id: "clips", type: "count" })));
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("clips", { panelId: "preview", open }));
    expect(requestValue("clips", { title, apply: () => {} })).toBe("ask");
    expect(getValueRequest()?.kind.id).toBe("clips");
    offType();
    expect(asked()).toBeNull();
    expect(() => requestValue("clips", { title, apply: () => {} })).toThrow(/clips/);
    // a kind of another type stays
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("ask");
    // the id is free again, with no host left over
    keep(defineValueType({ ...frameType, id: "count" }));
    keep(defineBuiltInValueKind(kind({ id: "clips", type: "count" })));
    onScreen.add("preview");
    expect(requestValue("clips", { title, apply: () => {} })).toBe("ask");
    expect(open).not.toHaveBeenCalled();
  });

  it("a host must be for a known kind and sit in that kind's home", () => {
    expect(() => registerValueHost("playhead", { panelId: "preview", open: () => {} })).toThrow(
      /playhead/,
    );
    keep(defineBuiltInValueKind(kind()));
    expect(() => registerValueHost("playhead", { panelId: "timeline", open: () => {} })).toThrow(
      /home/,
    );
  });
});
