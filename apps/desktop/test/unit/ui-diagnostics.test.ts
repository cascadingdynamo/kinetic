import { describe, expect, it } from "vitest";
import { installUiDiagnostics } from "../../src/ui/diagnostics.js";
import type { DiagMessage } from "../../src/worker/protocol.js";

function setup() {
  const target = new EventTarget();
  const sent: DiagMessage[] = [];
  const off = installUiDiagnostics(target, (m) => sent.push(m));
  return { target, sent, off };
}

const errorEvent = (message: string, error?: Error) =>
  Object.assign(new Event("error"), { message, error });
const rejection = (reason: unknown) => Object.assign(new Event("unhandledrejection"), { reason });

describe("window error forwarding", () => {
  it("sends a window error as a ui exception, with its stack", () => {
    const { target, sent } = setup();
    const err = new Error("kaboom");
    target.dispatchEvent(errorEvent("Uncaught Error: kaboom", err));
    expect(sent).toEqual([
      {
        type: "crash",
        payload: { kind: "exception", proc: "ui", message: "kaboom", stack: err.stack },
      },
    ]);
  });

  it("falls back to the event's message when there is no error object", () => {
    const { target, sent } = setup();
    target.dispatchEvent(errorEvent("Script error."));
    expect(sent).toEqual([
      { type: "crash", payload: { kind: "exception", proc: "ui", message: "Script error." } },
    ]);
  });

  it("sends an unhandled rejection as a ui rejection", () => {
    const { target, sent } = setup();
    target.dispatchEvent(rejection(new Error("nope")));
    target.dispatchEvent(rejection("plain text"));
    expect(
      sent.map((m) => (m.type === "crash" ? [m.payload.kind, m.payload.message] : [])),
    ).toEqual([
      ["rejection", "nope"],
      ["rejection", "plain text"],
    ]);
  });

  it("stops forwarding once removed", () => {
    const { target, sent, off } = setup();
    off();
    target.dispatchEvent(errorEvent("late"));
    expect(sent).toEqual([]);
  });

  it("never throws when sending fails", () => {
    const target = new EventTarget();
    installUiDiagnostics(target, () => {
      throw new Error("bridge gone");
    });
    expect(() => target.dispatchEvent(errorEvent("x"))).not.toThrow();
  });
});
