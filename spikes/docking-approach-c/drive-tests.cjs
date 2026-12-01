const { app, BrowserWindow } = require('electron');
const W = +process.env.W || 1400, H = +process.env.H || 900;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
setTimeout(() => { console.log('HARD TIMEOUT\n' + results.join('\n')); process.exit(1); }, 80000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: W, height: H, show: false, useContentSize: true, webPreferences: { offscreen: true, partition: 't3-' + Date.now() } });
  const errors = []; win.webContents.on('console-message', e => { if (e.level === 'error' || e.level === 3) errors.push(e.message); });
  await win.loadFile('' + require('path').join(__dirname, 'index.html') + ''); await sleep(400);
  const js = s => win.webContents.executeJavaScript(s); const send = ev => win.webContents.sendInputEvent(ev);
  const check = (n, ok, x = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n} ${x}`);
  const fresh = async () => { await js(`localStorage.clear()`); win.webContents.reload(); await sleep(600); };
  const tab = t => js(`(()=>{const e=document.querySelector('#dock .ktab[data-panel="${t}"]');const r=e.getBoundingClientRect();return [Math.round(r.left+r.width/2-10),Math.round(r.top+r.height/2)]})()`);
  const grp = id => js(`(()=>{const r=__spike.api.getPanel('${id}').group.element.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
  const sig = () => js(`JSON.stringify(__spike.api.groups.map(g=>{const r=g.element.getBoundingClientRect();return g.panels.map(p=>p.id).join('+')+'@'+[r.left,r.top,r.width,r.height].map(Math.round)}).sort())`);
  const status = () => js(`document.querySelector('#status').textContent`);
  const buttons = () => js(`[...document.querySelectorAll('#compass .cb')].map(b=>{const r=b.getBoundingClientRect();return {k:b.dataset.k,x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})`);
  const caption = () => js(`(document.querySelector('#compass .cap')||{}).textContent||''`);
  const newBox = () => js(`(()=>{const b=document.querySelector('#wire .new');if(!b)return null;const r=b.getBoundingClientRect();return [r.left-3,r.top-3,r.width+6,r.height+6].map(Math.round)})()`);
  const moveTo = async (from, to, mods = ['leftButtonDown'], n = 10) => { for (let i = 1; i <= n; i++) { send({ type: 'mouseMove', x: Math.round(from[0] + (to[0]-from[0])*i/n), y: Math.round(from[1] + (to[1]-from[1])*i/n), modifiers: mods }); await sleep(20); } };
  // drag panel over group of `overId`, then onto button k (or a raw point); returns info
  async function compassDrop(panel, overId, k, { esc = false, point } = {}) {
    const before = await sig(); const from = await tab(panel); const o = await grp(overId);
    const c = [Math.round(o.x + o.w / 2 + o.w * 0.18), Math.round(o.y + o.h / 2 + o.h * 0.2)];
    send({ type: 'mouseDown', x: from[0], y: from[1], button: 'left', clickCount: 1 });
    await moveTo(from, c); await sleep(260);
    const btns = await buttons(); const still = (await sig()) === before;
    let to = point || c, cap = '', box = null;
    if (k) { const b = btns.find(b => b.k === k); if (!b) { send({ type: 'keyDown', keyCode: 'Escape' }); send({ type: 'mouseUp', x: c[0], y: c[1], button: 'left', clickCount: 1 }); await sleep(300); return { missing: true, btns: btns.map(b => b.k) }; } to = [b.x, b.y]; }
    await moveTo(c, to, ['leftButtonDown'], 5); await sleep(320);
    cap = await caption(); box = await newBox();
    if (esc) { send({ type: 'keyDown', keyCode: 'Escape' }); await sleep(80); }
    send({ type: 'mouseUp', x: to[0], y: to[1], button: 'left', clickCount: 1 }); await sleep(450);
    const g = await grp(panel);
    return { btns: btns.map(b => b.k), still, cap, box, after: [g.x, g.y, g.w, g.h].map(Math.round), status: await status(), changed: (await sig()) !== before };
  }
  const landed = r => r.box && r.box.every((v, i) => Math.abs(v - r.after[i]) <= 6) && /✓/.test(r.status);

  await fresh();
  let r = await compassDrop('timeline', 'preview', 'stack');
  check('compass appears on hovered panel only, nothing moves', r.btns && r.btns.length >= 3 && r.still, JSON.stringify(r.btns));
  check('stack button: joins Preview, lands where shown', /with Preview/.test(r.cap) && landed(r), r.cap + ' / ' + r.status);
  await fresh();
  r = await compassDrop('code', 'preview', 'bottom');
  check('↓: new row below this panel only', /New row below Preview$/.test(r.cap) && landed(r), r.cap + ' / ' + r.status);
  await fresh();
  r = await compassDrop('code', 'preview', 'bottom-span');
  check('⤓: full-width row (spans the row above)', /New row below Problems, Preview, Inspector/.test(r.cap) && landed(r) && r.after[2] > W - 20, JSON.stringify([r.cap, r.after, r.status]));
  await fresh();
  r = await compassDrop('code', 'problems', 'left-span');
  check('⇤ on the left column: full-height column', r.after[0] < 3 && r.after[3] > H - 80 && landed(r), JSON.stringify([r.cap, r.after, r.box, r.status]));
  // Timeline spanning 2 of 3 columns → make it full width in one button
  await fresh();
  await js(`(()=>{const a=__spike.api;const t=a.getPanel('timeline');const ins=a.getPanel('inspector').group;t.api.moveTo({group:ins,position:'center'});})()`); await sleep(100);
  // build: timeline under Problems+Preview only: put it as a row below Preview spanning? use plan directly
  await js(`(()=>{const a=__spike.api;const t=a.getPanel('timeline');t.api.moveTo({group:a.getPanel('preview').group,position:'bottom'});})()`); await sleep(150);
  r = await compassDrop('timeline', 'problems', 'bottom-span');
  check('Timeline → full width via one button', (r.missing ? false : r.after[2] > W - 20 && landed(r)), JSON.stringify(r));
  // not on a button: nothing changes
  await fresh();
  const pv = await grp('preview');
  // regions, no buttons needed: centre stacks, middle-bottom = row below this panel, near the bottom edge = full-width row
  r = await compassDrop('code', 'preview', null, { point: [Math.round(pv.x + pv.w / 2), Math.round(pv.y + pv.h * 0.5)] });
  check('region: centre of panel stacks', /with Preview/.test(r.cap) && landed(r), r.cap + ' / ' + r.status);
  await fresh(); const pv2 = await grp('preview');
  r = await compassDrop('code', 'preview', null, { point: [Math.round(pv2.x + pv2.w * 0.45), Math.round(pv2.y + pv2.h * 0.75)] });
  check('region: lower-middle = new row below this panel', /New row below Preview$/.test(r.cap) && landed(r), r.cap + ' / ' + r.status);
  await fresh(); const pv3 = await grp('preview');
  r = await compassDrop('code', 'preview', null, { point: [Math.round(pv3.x + pv3.w * 0.4), Math.round(pv3.y + pv3.h - 20)] });
  check('region: near the bottom edge = full-width row', /New row below Problems, Preview/.test(r.cap) && landed(r), r.cap + ' / ' + r.status);
  await fresh();
  r = await compassDrop('code', 'preview', 'right', { esc: true });
  check('Esc on a button: nothing changes', !r.changed, r.status);
  // redundant buttons hidden: Timeline spans full width already → over Timeline, ⤓ duplicates ↓
  r = await compassDrop('code', 'timeline', null, { esc: true });
  check('duplicate options hidden (Timeline already full width)', !(r.btns.includes('bottom') && r.btns.includes('bottom-span')), JSON.stringify(r.btns));
  // home for lone panel
  {
    await fresh(); const before = await sig(); const from = await tab('timeline'); const t = await grp('timeline');
    send({ type: 'mouseDown', x: from[0], y: from[1], button: 'left', clickCount: 1 });
    await moveTo(from, [from[0] + 40, from[1] + 40]); await sleep(250);
    const home = await js(`!!document.querySelector('#wire .box.home') && document.querySelectorAll('#compass .cb').length===0`);
    send({ type: 'mouseUp', x: from[0] + 40, y: from[1] + 40, button: 'left', clickCount: 1 }); await sleep(400);
    check('lone pick-up: home shown, no compass, release = no change', home && (await sig()) === before);
  }
  // content drags
  const before = await sig();
  const prob = await js(`(()=>{const r=document.querySelector('.prob').getBoundingClientRect();return [Math.round(r.left+5),Math.round(r.top+8)]})()`);
  send({ type: 'mouseDown', x: prob[0], y: prob[1], button: 'left', clickCount: 1 }); await moveTo(prob, [prob[0] + 300, prob[1] + 200]); await sleep(200);
  const any = await js(`getComputedStyle(document.querySelector('#wire')).display!=='none' || document.querySelectorAll('#compass .cb').length>0`);
  send({ type: 'mouseUp', x: prob[0] + 300, y: prob[1] + 200, button: 'left', clickCount: 1 }); await sleep(200);
  check('text selection: no overlay, no compass, no change', !any && (await sig()) === before);
  const b2 = await sig(); win.webContents.reload(); await sleep(700);
  check('layout restored after reload', b2 === await sig());
  check('no console errors', errors.length === 0, errors.join(' | '));
  console.log(`=== ${W}x${H} ===\n` + results.join('\n'));
  app.quit();
});
