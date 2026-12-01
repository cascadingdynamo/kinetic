// Runs the HTML's own <safe-data> + <safe-core> blocks: crop per device, Reels measured mapping, generic cases.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const block = (name) => html.split('// <' + name + '>')[1].replace(/^[^\n]*/, '').split('// </' + name + '>')[0];
const S = new Function(block('safe-data') + block('safe-core') + '; return { VIDEO, DEVICES, PLATFORMS, mapRegions, worstCase };')();
const { VIDEO, DEVICES, PLATFORMS, mapRegions, worstCase } = S;
let fails = 0;
const near = (name, got, want, tol) => { const ok = Math.abs(got - want) <= tol; if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + name + ': ' + got.toFixed(1) + ' (want ' + want + ' ±' + tol + ')'); };
const dev = (id) => DEVICES.find((d) => d.id === id);
const R = PLATFORMS.reels;
near('iPhone SE (16:9) crop px', mapRegions(R, dev('iphone-se'), VIDEO).crop.x, 0, 0.5);
near('iPhone 15 (19.5:9) crop %', mapRegions(R, dev('iphone-15'), VIDEO).crop.x / 1080 * 100, 9, 0.5);
near('iPhone 16 Pro Max crop %', mapRegions(R, dev('iphone-16-pro-max'), VIDEO).crop.x / 1080 * 100, 9, 0.5);
near('Pixel 8 (20:9) crop %', mapRegions(R, dev('pixel-8'), VIDEO).crop.x / 1080 * 100, 10, 0.5);
// Reels on the measured phone should reproduce the measured screen fractions (video is 9:16 inside a cropped screen)
const m = mapRegions(R, dev('iphone-16-pro-max'), VIDEO), r = (id) => m.rects.find((x) => x.id === id);
near('Reels buttons top y %', r('buttons').y0 / 1920 * 100, 47, 0.3);
near('Reels buttons bottom y %', r('buttons').y1 / 1920 * 100, 87, 0.3);
near('Reels bottom band (caption+nav) %', (1920 - r('caption').y0) / 1920 * 100, 20, 0.3);
near('Reels nav ends at video bottom', r('nav').y1, 1920, 0.01);
// right column width on the screen is 12% of 440 pt; in video px that is 53/scale plus the crop
near('Reels buttons screen width pt', (1080 - r('buttons').x0 - m.crop.x) * m.scale, 52.8, 0.5);
near('Reels top = 62 pt safe inset in px', r('top').y1, 62 / m.scale, 0.01);
// worst case: union across phones is at least as big as any single phone
const w = worstCase(R, DEVICES, VIDEO);
near('worst-case crop = max crop', w.crop.x, Math.max(...DEVICES.map((d) => mapRegions(R, d, VIDEO).crop.x)), 0.001);
for (const id of ['tiktok', 'shorts', 'reels']) {
  const P = PLATFORMS[id], wc = worstCase(P, DEVICES, VIDEO);
  const bad = DEVICES.some((d) => mapRegions(P, d, VIDEO).rects.some((x) => { const u = wc.rects.find((y) => y.id === x.id); return !u || x.x0 < u.x0 - 1e-9 || x.y0 < u.y0 - 1e-9 || x.x1 > u.x1 + 1e-9 || x.y1 > u.y1 + 1e-9; }));
  if (bad) fails++;
  console.log((bad ? 'FAIL ' : 'ok   ') + id + ' worst case contains every phone');
}
// a screen wider than 9:16 (4:3 tablet) with fit 'height': no crop, side bars, regions clipped to the video
const pad = { id: 'pad', w: 768, h: 1024, insets: { top: 24, right: 0, bottom: 20, left: 0 } };
const mp = mapRegions(R, pad, VIDEO);
near('4:3 screen crop', mp.crop.x, 0, 0.001);
near('4:3 screen side bar pt', mp.bars.x, (768 - 1080 * 1024 / 1920) / 2, 0.01);
near('4:3 left margin falls in the bar (dropped)', mp.rects.some((x) => x.id === 'left') ? 1 : 0, 0, 0);
// generic: a 16:9 landscape video, fit contain on a portrait phone -> letterbox bars top/bottom, no crop
const wide = { w: 1920, h: 1080 }, custom = { name: 'Landscape check', fit: 'contain', screens: ['iphone-15'], regions: [{ id: 'b', label: 'Bottom', h: null, v: { edge: 'bottom', near: 0, far: 100 } }] };
const mc = mapRegions(custom, dev('iphone-15'), wide);
near('16:9 video contain: no crop', mc.crop.x + mc.crop.y, 0, 0.001);
near('16:9 video contain: bottom bar region misses video', mc.rects.length, 0, 0);
near('16:9 video on 16:9 TV cover: crop', mapRegions({ ...custom, fit: 'cover' }, { w: 1920, h: 1080, insets: { top: 0, right: 0, bottom: 0, left: 0 } }, wide).crop.x, 0, 0.001);
console.log(fails ? fails + ' FAILED' : 'all ok');
process.exit(fails ? 1 : 0);
