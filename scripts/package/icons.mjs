// Renders apps/desktop/assets/icon.svg to apps/desktop/assets/icon.png (1024x1024) with an
// offscreen Electron window, so no image library is needed. electron-builder derives the
// Windows .ico and the Linux sizes from the PNG.
// Usage: npm run package:icons   (run it again whenever icon.svg changes, and commit the PNG)
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const assets = join(repo, "apps/desktop/assets");
const SIZE = 1024;

async function render() {
  const { app, BrowserWindow } = await import("electron");
  app.disableHardwareAcceleration();
  await app.whenReady();
  const svg = await readFile(join(assets, "icon.svg"), "utf8");
  const html = `<!doctype html><body style="margin:0;background:transparent"><img style="display:block;width:${SIZE}px;height:${SIZE}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"></body>`;
  const win = new BrowserWindow({
    show: false,
    width: SIZE,
    height: SIZE,
    useContentSize: true,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true },
  });
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
  await new Promise((r) => setTimeout(r, 300)); // one paint
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
  const png = image.resize({ width: SIZE, height: SIZE }).toPNG();
  await writeFile(join(assets, "icon.png"), png);
  console.log(
    `wrote apps/desktop/assets/icon.png (${image.getSize().width}x${image.getSize().height})`,
  );
  app.quit();
}

if (process.versions.electron) {
  // No top-level await here: Electron holds "ready" until an ESM entry has finished evaluating.
  render().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  const electron = createRequire(import.meta.url)("electron");
  const { stdout, stderr } = await promisify(execFile)(electron, [fileURLToPath(import.meta.url)]);
  process.stdout.write(stdout);
  process.stderr.write(stderr);
}
