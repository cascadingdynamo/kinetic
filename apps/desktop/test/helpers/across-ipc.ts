/**
 * An error as the window gets it after `ipcRenderer.invoke` when main's handler threw `sent`:
 * Electron sends the error's `toString()` (`<name>: <message>`, so a class with its own `name`
 * keeps it) and the renderer wraps it in a new plain `Error`. The one place tests build that
 * text: `ipc-unwrap.test.ts` refuses a hand-written wrapper anywhere else, and app-checks'
 * integration test checks this against a real round trip.
 */
export function acrossIpc(sent: unknown, channel = "test:channel"): Error {
  return new Error(`Error invoking remote method '${channel}': ${String(sent)}`);
}
