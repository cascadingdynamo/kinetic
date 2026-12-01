// Throwaway spike: run WebCodecs export inside Electron, hidden window.
// Usage: electron main.mjs [--no-sandbox] [--visible]
import { app, BrowserWindow, protocol, net } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
// Extra chromium switches for the hardware-encode probe: --sw=name=value (repeatable), --hw=prefer-hardware, --out=file
const arg = (k) => process.argv.filter((a) => a.startsWith(`--${k}=`)).map((a) => a.slice(k.length + 3));
for (const kv of arg('sw')) { const [k, ...v] = kv.split('='); app.commandLine.appendSwitch(k, v.join('=') || undefined); }
const outName = arg('out')[0] ?? 'out.mp4';
const hwPref = arg('hw')[0] ?? 'no-preference';
const visible = process.argv.includes('--visible');
const t0 = Date.now();
const log = (...a) => console.log(`[main +${Date.now() - t0}ms]`, ...a);

protocol.registerSchemesAsPrivileged([
  { scheme: 'spike', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const MIME = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.ttf': 'font/ttf' };

app.whenReady().then(async () => {
  log('argv', process.argv.slice(2).join(' '));
  log('electron', process.versions.electron, 'chrome', process.versions.chrome, 'sandboxed-flag-no-sandbox:', process.argv.includes('--no-sandbox'));
  protocol.handle('spike', async (req) => {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/out.mp4') {
      const buf = Buffer.from(await req.arrayBuffer());
      await writeFile(join(root, outName), buf);
      log('wrote out.mp4', buf.length, 'bytes');
      return new Response('ok');
    }
    if (req.method === 'POST' && url.pathname === '/log') {
      log('renderer:', await req.text());
      return new Response('ok');
    }
    if (req.method === 'POST' && url.pathname === '/done') {
      const body = await req.text();
      log('DONE', body);
      setTimeout(() => app.exit(JSON.parse(body).ok ? 0 : 2), 50);
      return new Response('ok');
    }
    if (url.pathname.endsWith('mediabunny-aac-encoder.mjs')) {
      // Single mediabunny instance: point the extension's bare 'mediabunny' import at the same file the worker uses.
      const src = (await readFile(join(root, decodeURIComponent(url.pathname)), 'utf8'))
        .replaceAll('from "mediabunny"', 'from "spike://app/node_modules/mediabunny/dist/bundles/mediabunny.mjs"');
      return new Response(src, { headers: { 'content-type': 'text/javascript' } });
    }
    const p = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!p.startsWith(root)) return new Response('forbidden', { status: 403 });
    const ext = p.slice(p.lastIndexOf('.'));
    const data = await readFile(p);
    return new Response(data, { headers: { 'content-type': MIME[ext] ?? 'application/octet-stream' } });
  });

  const win = new BrowserWindow({
    show: visible,
    width: 540,
    height: 960,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.on('console-message', (e) => log('console:', e.message));
  win.webContents.on('render-process-gone', (_e, d) => { log('render-process-gone', JSON.stringify(d)); app.exit(3); });
  await win.loadURL(`spike://app/page.html?hw=${hwPref}`);
  setTimeout(() => { log('TIMEOUT'); app.exit(4); }, 120000);
});
