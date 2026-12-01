// No-content-shift check: records the position and size of page landmarks across every state change
// (tabs, looks, presets, drops and readout, platforms, phones, crop toggle, adjust open) and fails on any move.
// Run under Electron: SIZE=1366x768 electron test-shift.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const dir = __dirname;
const body = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
fs.writeFileSync(path.join(dir, 'wrap.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' + body + '</body></html>');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? '  ' + info : '')); };
app.whenReady().then(async () => {
  const [W, H] = (process.env.SIZE || '1366x768').split('x').map(Number);
  const w = new BrowserWindow({ width: W, height: H, show: false, webPreferences: { offscreen: true } });
  const errs = [];
  w.webContents.on('console-message', (e) => { if (e.level === 'error') errs.push(e.message); });
  const js = (s) => w.webContents.executeJavaScript(s);
  await w.loadFile(path.join(dir, 'wrap.html'), { hash: 'dock' });
  await wait(600);
  // landmarks: [selector, what to compare]
  const snap = (sels) => js(`(()=>{const o={};for(const s of ${JSON.stringify(sels)}){const e=document.querySelector(s);if(!e){o[s]=null;continue;}const r=e.getBoundingClientRect();o[s]=[r.left,r.top+scrollY,r.width,r.height].map(v=>Math.round(v*2)/2).join(',');}o.docH=document.documentElement.scrollHeight;o.docW=document.documentElement.clientWidth;return o;})()`);
  const same = (name, a, b) => { const diff = Object.keys(a).filter((k) => a[k] !== b[k]); check(name, !diff.length, diff.map((k) => k + ': ' + a[k] + ' -> ' + b[k]).join(' | ')); };
  const click = async (sel, ms = 400) => { await js(`document.querySelector(${JSON.stringify(sel)}).click()`); await wait(ms); };

  // dock tab
  const D = ['.lookbar', '.ctl', '#win', '#readout', '.try', '.try li:last-child'];
  const d0 = await snap(D);
  for (const lk of ['current', 'cards', 'quiet']) { await click(`[data-lk=${lk}]`); same('look ' + lk + ': nothing moves', d0, await snap(D)); }
  await click('[data-preset=compact]'); same('preset Compact: nothing moves', d0, await snap(D));
  await click('[data-preset=edit]');
  // a drop that writes the longest readout sentence
  for (const t of ['a', 'b', 'c', 'd']) await click(`[data-try=${t}]`), same('try ' + t + ': nothing moves', d0, await snap(D));
  await js(`document.getElementById('readout').textContent='Problems is now a full-height column on the right'`); await wait(50);
  same('longest readout sentence: nothing moves', d0, await snap(D));
  await js(`document.getElementById('readout').textContent=''`);
  // a drag (overlay, ghost, bands, tracks) moves nothing
  await js(`(()=>{const c=document.querySelector('.chip[data-pid="timeline"]'),b=c.getBoundingClientRect();
    const ev=(t,x,y)=>c.dispatchEvent(new PointerEvent(t,{bubbles:true,pointerId:9,pointerType:'mouse',clientX:x,clientY:y,button:0}));
    ev('pointerdown',b.left+8,b.top+8);ev('pointermove',b.left+30,b.top-40);window.__ev=ev;})()`); await wait(200);
  same('during a drag: nothing moves', d0, await snap(D));
  await js(`window.__ev('pointerup',0,0)`); await wait(400);
  await js(`document.getElementById('reset').click()`); await wait(400);

  // tab switches keep the page height and the scroll position
  await js('scrollTo(0, 200)'); await wait(100);
  const y0 = await js('scrollY'), h0 = await js('document.documentElement.scrollHeight');
  await js('location.hash="#safe"'); await wait(500);
  const y1 = await js('scrollY'), h1 = await js('document.documentElement.scrollHeight');
  check('tab switch to Safe zones: page height and scroll unchanged', h0 === h1 && y0 === y1, `height ${h0}->${h1}, scroll ${y0}->${y1}`);

  // safe tab
  const S = ['.side .seg', '#sz-src', '.controls', '#sz-view', '#sz-dev', '#crop', '#numswrap', '#sz-adjust', '.framebox'];
  const s0 = await snap(S);
  for (const p of ['tiktok', 'shorts', 'reels']) {
    await click(`[data-plat=${p}]`, 250);
    same('platform ' + p + ': nothing moves', s0, await snap(S));
    const n = await js('document.getElementById("sz-dev").options.length');
    for (let i = 0; i < n; i++) {
      await js(`(()=>{const s=document.getElementById('sz-dev');s.selectedIndex=${i};s.dispatchEvent(new Event('change'));})()`); await wait(120);
      same('platform ' + p + ', phone ' + i + ': nothing moves', s0, await snap(S));
    }
    await js(`(()=>{const s=document.getElementById('sz-dev');s.selectedIndex=0;s.dispatchEvent(new Event('change'));})()`);
  }
  // Reels' second viewer (opened from a message), every phone
  await click('[data-plat=reels]', 250);
  await js(`(()=>{const s=document.getElementById('sz-view');s.value='reelsMsg';s.dispatchEvent(new Event('change'));})()`); await wait(200);
  same('Reels viewer: opened from a message: nothing moves', s0, await snap(S));
  { const n = await js('document.getElementById("sz-dev").options.length');
    for (let i = 0; i < n; i++) { await js(`(()=>{const s=document.getElementById('sz-dev');s.selectedIndex=${i};s.dispatchEvent(new Event('change'));})()`); await wait(120); same('Reels from a message, phone ' + i + ': nothing moves', s0, await snap(S)); } }
  await js(`(()=>{const s=document.getElementById('sz-view');s.value='reels';s.dispatchEvent(new Event('change'));})()`); await wait(200);
  await click('#crop', 150); same('crop marks off: nothing moves', s0, await snap(S)); await click('#crop', 150);
  await click('[data-plat=shorts]', 250);
  await click('#optional', 150); same('Shorts, optional areas off: nothing moves', s0, await snap(S));
  check('optional areas off: the shop sticker row is gone', !(await js(`[...document.querySelectorAll('#nums th')].some(t=>t.textContent==='Shop sticker')`)));
  await click('#optional', 150); same('optional areas back on: nothing moves', s0, await snap(S));
  check('optional areas on: the shop sticker row is back', await js(`[...document.querySelectorAll('#nums th')].some(t=>t.textContent==='Shop sticker')`));
  await click('[data-plat=reels]', 250);
  // an edited value (the source line gains a sentence)
  await js(`(()=>{document.getElementById('sz-adjust').open=true;})()`); await wait(150);
  const S2 = ['.side .seg', '#sz-src', '.controls', '#numswrap', '#sz-adjust > summary', '#sz-fields'];
  const a0 = await snap(S2);
  await js(`(()=>{const i=document.querySelector('#sz-fields input');i.value=String(+i.value+3);i.dispatchEvent(new Event('input'));})()`); await wait(150);
  same('edit a value: nothing above the fields moves', a0, await snap(S2));
  await click('#sz-reset', 150);
  await js(`(()=>{document.getElementById('sz-adjust').open=false;})()`); await wait(100);
  await js('location.hash="#dock"'); await wait(500);
  const h2 = await js('document.documentElement.scrollHeight');
  check('tab switch back: page height unchanged', h2 === h0, h0 + ' -> ' + h2);
  check('scrollbar gutter is reserved', (await js('getComputedStyle(document.documentElement).scrollbarGutter')) === 'stable');
  console.log('console errors:', errs.length ? errs : 'none');
  if (errs.length) fails++;
  console.log(fails ? fails + ' FAILED' : 'all passed');
  app.exit(fails ? 1 : 0);
});
