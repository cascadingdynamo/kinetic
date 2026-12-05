// Writes ~/.local/share/applications/kinetic-dev.desktop so "Kinetic (dev)" appears in the
// desktop's app menu and starts the app without a terminal (or Node, or nvm: Electron runs
// bin/launch-dev.mjs as Node, which rebuilds a stale build and shows a dialog if startup fails). Safe to run again: it rewrites the same file.
// Usage: node scripts/install-dev-launcher.mjs [--root <repo>] [--electron <path>] [--main <path>]
// Run it through `npm run desktop:install-launcher`, which builds the app first.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const flag = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const fail = (msg) => {
  console.error(`install-dev-launcher: ${msg}`);
  process.exit(1);
};

// A freedesktop menu entry (and launch-dev.mjs's kdialog/zenity dialogs): Linux desktops only.
if (process.platform !== "linux") {
  fail(
    "the Kinetic (dev) menu entry is for Linux desktops. Start the app with: npm run desktop:dev",
  );
}

const root = resolve(flag("root") ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
const main = resolve(flag("main") ?? join(root, "apps/desktop/dist/main.cjs"));
const launchDev = join(root, "apps/desktop/bin/launch-dev.mjs");
const icon = join(root, "apps/desktop/assets/icon.svg");

let electron = flag("electron");
if (!electron) {
  try {
    electron = createRequire(join(root, "apps/desktop/package.json"))("electron");
  } catch {
    electron = undefined;
  }
}
if (typeof electron !== "string" || !isAbsolute(electron) || !existsSync(electron)) {
  fail("Electron's binary is missing. Run: npm run ensure:electron");
}
if (!existsSync(main)) {
  fail(`${main} is missing, so the app is not built yet. Run: npm run desktop:install-launcher`);
}

/**
 * One Exec argument, quoted per the Desktop Entry spec: in double quotes, with " ` $ \ escaped
 * by a backslash, then every backslash doubled again (the file's own string escaping), and %
 * written %% so it is not read as a field code.
 */
function quote(arg) {
  if (/[\n\r]/.test(arg)) fail(`a path contains a line break: ${JSON.stringify(arg)}`);
  const escaped = arg
    .replace(/[\\"`$]/g, "\\$&")
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "%%");
  return `"${escaped}"`;
}

const lines = [
  "[Desktop Entry]",
  "Type=Application",
  "Name=Kinetic (dev)",
  "Comment=Code-first video editor (development build)",
  `Exec=env ELECTRON_RUN_AS_NODE=1 ${quote(electron)} ${quote(launchDev)}`,
  "Terminal=false",
  "Categories=AudioVideo;Video;",
  // An unpackaged run's Wayland app_id / X11 WM_CLASS (DEV_WM_CLASS in
  // apps/desktop/src/main/app-identity.ts), the same as this file's name: the title bar and the
  // taskbar find this entry, and its icon, through it.
  "StartupWMClass=kinetic-dev",
];
if (existsSync(icon)) lines.push(`Icon=${icon}`);
const text = `${lines.join("\n")}\n`;

const dataHome = process.env.XDG_DATA_HOME?.startsWith("/")
  ? process.env.XDG_DATA_HOME
  : join(homedir(), ".local/share");
const dir = join(dataHome, "applications");
const file = join(dir, "kinetic-dev.desktop");
mkdirSync(dir, { recursive: true });
const tmp = `${file}.${process.pid}.tmp`;
writeFileSync(tmp, text, { mode: 0o755 });
renameSync(tmp, file);
console.log(`Kinetic (dev) launcher written to ${file}`);
