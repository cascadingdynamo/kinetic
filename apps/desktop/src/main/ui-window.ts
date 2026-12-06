/**
 * The UI window: the app's one visible window. Same containment as the render host's page:
 * sandbox, context isolation, no Node in page or workers, and a preload (dist/ui-preload.cjs)
 * exposing only `window.kinetic`. Its own session serves the page from the `kinetic-ui` scheme
 * with a strict CSP and cancels every request whose scheme is not kinetic-ui, blob: or data:.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, type Session, session } from "electron";
import type { Diagnostics } from "../diagnostics/index.js";
import { UI_CSP } from "../host/csp.js";
import { factsArg } from "../shared/machine-facts.js";
import { reportedAppVersion } from "./launch-args.js";
import { machineFacts } from "./machine-facts.js";
import { requestScheme, UI_ALLOWED, UI_SCHEME } from "./request-filter.js";
import { registerSchemes } from "./schemes.js";
import { WINDOW_BACKGROUND } from "./window-background.js";

export { UI_CSP, UI_SCHEME };

declare const __APP_VERSION__: string | undefined;

registerSchemes();

const bundleDir = dirname(fileURLToPath(import.meta.url));
const PARTITION = "persist:kinetic-ui";
export const UI_URL = `${UI_SCHEME}://app/index.html`;

/** Served path -> file in the bundle folder and content type. */
const SERVED: Record<string, { file: string; type: string }> = {
  "/index.html": { file: "ui.html", type: "text/html; charset=utf-8" },
  "/ui.js": { file: "ui.js", type: "text/javascript; charset=utf-8" },
  "/ui.css": { file: "ui.css", type: "text/css; charset=utf-8" },
  "/render-worker.js": { file: "render-worker.js", type: "text/javascript; charset=utf-8" },
};

const SPIKE_WINDOW_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>spike</title></head><body></body></html>';

/** SPIKE (#120): second windows opened by the page, by frame name. */
export const spikeChildren = new Map<string, BrowserWindow>();

/**
 * SPIKE (#120): the frame name carries the variant: `<key>;preload=inherit|none|empty;offscreen=1;show=1`.
 */
function spikeOpen(
  url: string,
  frameName: string,
  base: { partition: string; preload: string },
): Electron.WindowOpenHandlerResponse {
  if (!url.startsWith(`${UI_SCHEME}://app/window.html#`)) return { action: "deny" };
  const flags = new Map(
    frameName
      .split(";")
      .slice(1)
      .map((kv) => kv.split("=") as [string, string]),
  );
  const preload = flags.get("preload") ?? "inherit";
  const webPreferences: Electron.WebPreferences = {
    partition: base.partition,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
  };
  if (preload === "none") webPreferences.preload = undefined as never;
  if (preload === "empty") webPreferences.preload = "";
  if (preload === "missing") webPreferences.preload = join(bundleDir, "no-such-preload.cjs");
  if (flags.get("offscreen") === "1") webPreferences.offscreen = true;
  if (preload === "bare")
    // no webPreferences of our own: what Electron gives a child by default
    return { action: "allow", overrideBrowserWindowOptions: { show: flags.get("show") === "1" } };
  return {
    action: "allow",
    overrideBrowserWindowOptions: {
      show: flags.get("show") === "1",
      width: 480,
      height: 360,
      backgroundColor: WINDOW_BACKGROUND,
      webPreferences,
    },
  };
}

const configured = new WeakSet<Session>();
function configureSession(ses: Session, diag?: Diagnostics): void {
  if (configured.has(ses)) return;
  configured.add(ses);
  ses.protocol.handle(UI_SCHEME, async (req) => {
    const path = new URL(req.url).pathname;
    // SPIKE (#120): an empty same-origin document for a second window
    if (path === "/window.html")
      return new Response(SPIKE_WINDOW_HTML, {
        headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": UI_CSP },
      });
    const served = SERVED[path];
    if (!served) return new Response("not found", { status: 404 });
    const body = await readFile(join(bundleDir, served.file));
    return new Response(body, {
      headers: { "content-type": served.type, "content-security-policy": UI_CSP },
    });
  });
  ses.webRequest.onBeforeRequest((details, cb) => {
    const { scheme, allowed } = requestScheme(details.url, UI_ALLOWED);
    if (!allowed) diag?.log("warn", "UI window blocked a request", { scheme });
    cb({ cancel: !allowed });
  });
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
}

export interface UiWindowOptions {
  /** Render off-screen (tests: visible automated windows get no animation frames here). */
  offscreen?: boolean;
  /**
   * Never show the window (tests). Unlike `offscreen` it keeps the normal GPU drawing path: in
   * off-screen mode the worker's canvas draws text with different anti-aliasing than export.
   */
  hidden?: boolean;
  /** Exposes the window.__kinetic* test handles (tests, KINETIC_TEST_HOOKS=1). */
  testHooks?: boolean;
  /** Content size (default 1280x800). */
  size?: { width: number; height: number };
  /** Saved window position and size; wins over `size`. */
  bounds?: { x?: number | undefined; y?: number | undefined; width: number; height: number };
  /** Interface size: the page's zoom factor (settings.uiScale), so everything scales together. */
  zoom?: number;
  diagnostics?: Diagnostics;
}

/** Creates the UI window and starts loading `kinetic-ui://app/index.html`. */
export function createUiWindow(o: UiWindowOptions = {}): BrowserWindow {
  const ses = session.fromPartition(PARTITION);
  configureSession(ses, o.diagnostics);
  const size = o.bounds ?? o.size ?? { width: 1280, height: 800 };
  const version = reportedAppVersion(
    typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-dev",
    process.env,
    o.testHooks === true,
    app.isPackaged,
  );
  const win = new BrowserWindow({
    ...size,
    // A requested size is the page area; saved bounds are the whole window.
    ...(o.bounds ? {} : { useContentSize: true }),
    show: !o.offscreen && !o.hidden,
    title: "Kinetic",
    backgroundColor: WINDOW_BACKGROUND,
    webPreferences: {
      partition: PARTITION,
      preload: join(bundleDir, "ui-preload.cjs"),
      additionalArguments: [
        `--kinetic-version=${version}`,
        ...(o.testHooks ? ["--kinetic-test-hooks"] : []),
        factsArg(machineFacts()),
      ],
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      spellcheck: false,
      zoomFactor: o.zoom ?? 1,
      ...(o.offscreen ? { offscreen: true } : {}),
    },
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler((d) =>
    o.testHooks
      ? spikeOpen(d.url, d.frameName, {
          partition: PARTITION,
          preload: join(bundleDir, "ui-preload.cjs"),
        })
      : { action: "deny" },
  );
  wc.on("did-create-window", (child, details) => {
    spikeChildren.set(details.frameName.split(";")[0] ?? details.frameName, child);
    child.on("closed", () => spikeChildren.delete(details.frameName.split(";")[0] ?? ""));
  });
  wc.on("will-navigate", (e) => e.preventDefault());
  wc.on("preload-error", (_e, _path, err) => {
    o.diagnostics?.log("error", "UI preload failed", { error: err.message });
  });
  wc.on("did-fail-load", (_e, code, desc) => {
    o.diagnostics?.log("error", "UI page failed to load", { code, desc });
  });
  wc.loadURL(UI_URL).catch(() => {});
  return win;
}
