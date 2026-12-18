/**
 * The UI window: the app's one visible window. Same containment as the render host's page:
 * sandbox, context isolation, no Node in page or workers, and a preload (dist/ui-preload.cjs)
 * exposing only `window.kinetic`. Its own session serves the page from the `kinetic-ui` scheme
 * with a strict CSP and cancels every request whose scheme is not kinetic-ui, blob: or data:.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  type ContextMenuParams,
  clipboard,
  Menu,
  type Session,
  session,
  type WebContents,
} from "electron";
import type { Diagnostics } from "../diagnostics/index.js";
import { UI_CSP } from "../host/csp.js";
import { factsArg } from "../shared/machine-facts.js";
import { reportedAppVersion } from "./launch-args.js";
import { machineFacts } from "./machine-facts.js";
import { requestScheme, UI_ALLOWED, UI_SCHEME } from "./request-filter.js";
import { registerSchemes } from "./schemes.js";
import {
  disabledAt,
  type FieldState,
  focusedField,
  opensMenu,
  textMenuTemplate,
} from "./text-menu.js";
import { WINDOW_BACKGROUND } from "./window-background.js";

export { UI_CSP, UI_SCHEME };

declare const __APP_VERSION__: string | undefined;

registerSchemes();

const bundleDir = dirname(fileURLToPath(import.meta.url));
export const PARTITION = "persist:kinetic-ui";
export const UI_URL = `${UI_SCHEME}://app/index.html`;

/** Served path -> file in the bundle folder and content type. */
const SERVED: Record<string, { file: string; type: string }> = {
  "/index.html": { file: "ui.html", type: "text/html; charset=utf-8" },
  // every extra window's page (ADR 0016): empty, no script of its own; the main page draws it
  "/window.html": { file: "window.html", type: "text/html; charset=utf-8" },
  "/ui.js": { file: "ui.js", type: "text/javascript; charset=utf-8" },
  "/ui.css": { file: "ui.css", type: "text/css; charset=utf-8" },
  "/render-worker.js": { file: "render-worker.js", type: "text/javascript; charset=utf-8" },
  // the code view's module, loaded on first use (ui/code/load.ts)
  "/code-view.js": { file: "code-view.js", type: "text/javascript; charset=utf-8" },
};

const configured = new WeakSet<Session>();
function configureSession(ses: Session, diag?: Diagnostics): void {
  if (configured.has(ses)) return;
  configured.add(ses);
  ses.protocol.handle(UI_SCHEME, async (req) => {
    const served = SERVED[new URL(req.url).pathname];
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
  // every window of this session (the main one and those its page opens) gets the text menu
  app.on("web-contents-created", (_e, wc) => {
    if (wc.session === ses) attachTextMenu(wc);
  });
}

/** The text field's right-click menu (text-menu.ts), by mouse and by Shift+F10 or the menu key. */
function attachTextMenu(wc: WebContents): void {
  let open = false; // one menu at a time
  const show = async (p: FieldState, at?: { x: number; y: number }) => {
    if (open) return;
    open = true;
    // a field takes only text: no text on the clipboard is nothing to paste
    const empty = !(await clipboard.has("text/plain").catch(() => false));
    const items = textMenuTemplate(p, empty, (w) => wc.replaceMisspelling(w));
    if (!items || wc.isDestroyed()) {
      open = false;
      return;
    }
    const window = BrowserWindow.fromWebContents(wc) ?? undefined;
    Menu.buildFromTemplate(items).popup({
      ...(window ? { window } : {}),
      ...at,
      callback: () => (open = false),
    });
  };
  wc.on("context-menu", (_e, p: ContextMenuParams) => {
    // from the keyboard (Windows, Linux) at the field, from the mouse at the pointer
    const at = p.menuSourceType === "keyboard" ? { x: p.x, y: p.y } : undefined;
    if (p.isEditable) return void show(p, at);
    // not editable: read-only keeps its menu, disabled gets none (the params can't tell them apart)
    const zoom = wc.getZoomFactor();
    void wc
      .executeJavaScript(`(${disabledAt.toString()})(${p.x / zoom}, ${p.y / zoom})`)
      .then((disabled: boolean) => show({ ...p, disabled }, at))
      .catch(() => {});
  });
  // macOS: Chromium opens no menu from the keyboard; the field's state is read from the page
  if (process.platform !== "darwin") return;
  wc.on("before-input-event", (_e, input) => {
    if (!opensMenu(input)) return;
    void wc
      .executeJavaScript(`(${focusedField.toString()})()`)
      .then(async (f: ReturnType<typeof focusedField>) => {
        if (!f || wc.isDestroyed()) return;
        const zoom = wc.getZoomFactor();
        await show(f, { x: Math.round(f.x * zoom), y: Math.round(f.y * zoom) });
      })
      .catch(() => {});
  });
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
      // Every window's timers, debounces and observers run in this page's realm (ADR 0016): they
      // must keep their pace while this window is minimised and the user works in another one.
      backgroundThrottling: false,
      zoomFactor: o.zoom ?? 1,
      ...(o.offscreen ? { offscreen: true } : {}),
    },
  });
  const wc = win.webContents;
  // nothing opens until the window host takes over the handler (window-host.ts)
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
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
