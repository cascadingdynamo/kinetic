/**
 * The heavy lock's boundary between test files (#176, scripts/lock-gate.mjs): before a file
 * runs, it asks the integration runner (over the socket in KINETIC_LOCK_GATE) whether it may
 * start. The runner may first hold it back while it gives the lock way to waiting work (after
 * the files already running have ended), or tell it to stop because the hold is 10 min past its
 * estimate; the file then fails with that reason, and nothing of it runs. It also holds the file
 * back while its test app does not fit the memory available now (#217). The connection stays
 * open while the file runs: its close tells the runner the file has ended. Without the variable
 * (CI, Windows) this does nothing.
 */
import { connect } from "node:net";
import { afterAll } from "vitest";

const path = process.env.KINETIC_LOCK_GATE;
if (path) {
  const sock = connect(path);
  const answer = await new Promise<string>((resolve) => {
    let buf = "";
    sock.on("data", (d) => {
      buf += d;
      const i = buf.indexOf("\n");
      if (i >= 0) resolve(buf.slice(0, i));
    });
    // no runner to ask (it is gone or never listened): run, as without a gate
    sock.on("error", () => resolve("go"));
    sock.on("close", () => resolve("go"));
    sock.write("start\n");
  });
  if (answer.startsWith("stop ")) {
    sock.destroy();
    throw new Error(`not run (heavy lock): ${answer.slice(5)}`);
  }
  afterAll(() => {
    sock.end();
  });
}
