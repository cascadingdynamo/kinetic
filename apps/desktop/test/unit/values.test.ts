import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/ui/diagnostics.js", () => ({ sendDiag: vi.fn() }));

import type { UiText } from "../../src/shared/strings/index.js";
import { getValueBox, setOverlay } from "../../src/ui/commands/overlays.js";
import { sendDiag } from "../../src/ui/diagnostics.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import {
  defineBuiltInValueKind,
  defineValueKind,
  defineValueType,
  fieldParse,
  getValueRequest,
  registerValueHost,
  requestValue,
  type ValueKind,
  type ValueType,
} from "../../src/ui/values/index.js";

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
  field: () => ({ min: 0, max: 100, digits: 3, error: bad }),
  format: (v) => String(v),
  hint: () => "Type a frame" as UiText<"description">,
  parse: (text) => {
    const n = Number(text);
    return text.trim() !== "" && Number.isInteger(n) ? { ok: true, value: n } : { ok: false };
  },
};

function kind(over: Partial<ValueKind<number>> = {}): ValueKind<number> {
  return {
    id: "playhead",
    owner: "kinetic",
    home: "preview",
    type: "frame",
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
    expect(getValueBox()).toBeNull();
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

  it("opens the quick box when the home is registered but not on screen", () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    const apply = vi.fn();
    expect(requestValue("playhead", { title, apply })).toBe("box");
    expect(open).not.toHaveBeenCalled();
    const box = getValueBox();
    expect(box?.kindId).toBe("playhead");
    expect(box?.title).toBe(title);
    box?.apply(7);
    expect(apply).toHaveBeenCalledWith(7);
  });

  it("opens the quick box when no host is registered, even with the home panel on screen", () => {
    keep(defineBuiltInValueKind(kind()));
    onScreen.add("preview");
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("box");
  });

  it("answers none and opens nothing when there is no current value (no project)", () => {
    keep(defineBuiltInValueKind(kind({ current: () => null })));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    onScreen.add("preview");
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("none");
    expect(open).not.toHaveBeenCalled();
    expect(getValueBox()).toBeNull();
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
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("box");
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

  it("falls back to the box when the host's open throws, and logs it once", () => {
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
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("box");
    setOverlay(null);
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("box");
    expect(vi.mocked(sendDiag)).toHaveBeenCalledTimes(1);
  });

  it("falls back to the box when the on-screen query throws", () => {
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("playhead", { panelId: "preview", open }));
    keep(
      setOnScreenQuery(() => {
        throw new Error("no dock");
      }),
    );
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("box");
    expect(open).not.toHaveBeenCalled();
  });

  it("a second request while the box is open replaces the first, never stacks", () => {
    keep(defineBuiltInValueKind(kind()));
    const first = vi.fn();
    const second = vi.fn();
    const other = "Set In Point…" as UiText<"menu">;
    requestValue("playhead", { title, apply: first });
    expect(requestValue("playhead", { title: other, apply: second })).toBe("box");
    const box = getValueBox();
    expect(box?.title).toBe(other);
    box?.apply(3);
    expect(second).toHaveBeenCalledWith(3);
    expect(first).not.toHaveBeenCalled();
  });

  it("the request goes when the box closes or another overlay takes its place", () => {
    keep(defineBuiltInValueKind(kind()));
    requestValue("playhead", { title, apply: () => {} });
    setOverlay("palette");
    expect(getValueBox()).toBeNull();
    requestValue("playhead", { title, apply: () => {} });
    setOverlay(null);
    expect(getValueBox()).toBeNull();
  });

  it("an unknown kind throws", () => {
    expect(() => requestValue("nope", { title, apply: () => {} })).toThrow(/nope/);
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
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("box");
  });

  it("removing a value type removes its kinds, their hosts and their open box", () => {
    const offType = keep(defineValueType({ ...frameType, id: "count" }));
    keep(defineBuiltInValueKind(kind({ id: "clips", type: "count" })));
    keep(defineBuiltInValueKind(kind()));
    const open = vi.fn();
    keep(registerValueHost("clips", { panelId: "preview", open }));
    expect(requestValue("clips", { title, apply: () => {} })).toBe("box");
    expect(getValueRequest()?.kind.id).toBe("clips");
    offType();
    expect(getValueBox()).toBeNull();
    expect(() => requestValue("clips", { title, apply: () => {} })).toThrow(/clips/);
    // a kind of another type stays
    expect(requestValue("playhead", { title, apply: () => {} })).toBe("box");
    // the id is free again, with no host left over
    keep(defineValueType({ ...frameType, id: "count" }));
    keep(defineBuiltInValueKind(kind({ id: "clips", type: "count" })));
    onScreen.add("preview");
    expect(requestValue("clips", { title, apply: () => {} })).toBe("box");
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
