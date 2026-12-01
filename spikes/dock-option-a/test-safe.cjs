// Runs the HTML's own <safe-data> + <safe-core> blocks: crop per device, Reels measured mapping, generic cases.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const block = (name) => html.split('// <' + name + '>')[1].replace(/^[^\n]*/, '').split('// </' + name + '>')[0];
const S = new Function(block('safe-data') + block('safe-core') + '; return { VIDEO, DEVICES, PLATFORMS, mapRegions, worstCase, videoAreaRect };')();
const { VIDEO, DEVICES, PLATFORMS, mapRegions, worstCase, videoAreaRect } = S;
let fails = 0;
const near = (name, got, want, tol) => { const ok = Math.abs(got - want) <= tol; if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + name + ': ' + got.toFixed(1) + ' (want ' + want + ' ±' + tol + ')'); };
const dev = (id) => DEVICES.find((d) => d.id === id);
const R = PLATFORMS.reels;
near('iPhone SE (16:9) crop px', mapRegions(R, dev('iphone-se'), VIDEO).crop.x, 0, 0.5);
near('iPhone 15 (19.5:9) crop %', mapRegions(R, dev('iphone-15'), VIDEO).crop.x / 1080 * 100, 9, 0.5);
near('iPhone 17 Pro Max crop %', mapRegions(R, dev('iphone-17-pro-max'), VIDEO).crop.x / 1080 * 100, 9, 0.5);
near('Pixel 8 (20:9) crop %', mapRegions(R, dev('pixel-8'), VIDEO).crop.x / 1080 * 100, 10, 0.5);
// Reels on the measured phone should reproduce the measured screen fractions (video is 9:16 inside a cropped screen)
const m = mapRegions(R, dev('iphone-17-pro-max'), VIDEO), r = (id) => m.rects.find((x) => x.id === id);
near('Reels buttons top y %', r('buttons').y0 / 1920 * 100, 47, 0.3);
near('Reels buttons bottom y %', r('buttons').y1 / 1920 * 100, 87, 0.3);
near('Reels bottom band (caption+nav) %', (1920 - r('caption').y0) / 1920 * 100, 20, 0.3);
near('Reels nav ends at video bottom', r('nav').y1, 1920, 0.01);
// the second Reels screenshot (reels2) falls inside every Reels area
near('Reels buttons top covers reels2 Like top (1211/2576)', Math.min(r('buttons').y0 / 1920 * 100, 1211 / 2576 * 100), r('buttons').y0 / 1920 * 100, 0.001);
near('Reels buttons bottom covers reels2 menu bottom (2228/2576)', Math.max(r('buttons').y1 / 1920 * 100, 2228 / 2576 * 100), r('buttons').y1 / 1920 * 100, 0.001);
near('Reels caption top covers reels2 avatar top (2085/2576)', Math.min(r('caption').y0 / 1920 * 100, 2085 / 2576 * 100), r('caption').y0 / 1920 * 100, 0.001);
near('Reels nav top covers reels2 floating bar top (2371/2576)', Math.min(r('nav').y0 / 1920 * 100, 2371 / 2576 * 100), r('nav').y0 / 1920 * 100, 0.001);
// reels3: header, raised column and taller caption are hatched "sometimes" parts that meet the regular areas
{
  const rr = (id) => m.rects.find((x) => x.id === id);
  near('Reels header top y % (206/2576)', rr('header').y0 / 1920 * 100, 206 / 2576 * 100, 0.3);
  near('Reels header bottom y % (262/2576)', rr('header').y1 / 1920 * 100, 262 / 2576 * 100, 0.3);
  near('Reels raised column top y % (Like 1083/2576)', rr('buttons-up').y0 / 1920 * 100, 1083 / 2576 * 100, 0.3);
  near('Reels raised column meets the usual column', rr('buttons-up').y1, r('buttons').y0, 0.01);
  near('Reels raised column covers reels3 menu bottom (2098/2576 above the usual bottom)', Math.max(r('buttons').y1 / 1920 * 100, 2098 / 2576 * 100), r('buttons').y1 / 1920 * 100, 0.001);
  near('Reels taller caption top y % (avatar 1933/2576)', rr('caption-up').y0 / 1920 * 100, 1933 / 2576 * 100, 0.3);
  near('Reels taller caption meets the usual band', rr('caption-up').y1, r('caption').y0, 0.01);
  near('Reels nav covers reels3 floating bar top (2359/2576)', Math.min(r('nav').y0 / 1920 * 100, 2359 / 2576 * 100), r('nav').y0 / 1920 * 100, 0.001);
  const opt = PLATFORMS.reels.regions.filter((g) => g.sometimes).map((g) => g.id).sort().join();
  near('Reels sometimes regions: header, buttons-up, caption-up', opt === 'buttons-up,caption-up,header' ? 1 : 0, 1, 0);
}
console.log((PLATFORMS.reels.basis === 'measured' ? 'ok   ' : 'FAIL ') + 'Reels marked measured'); if (PLATFORMS.reels.basis !== 'measured') fails++;
// right column width on the screen is 12% of 440 pt; in video px that is 53/scale plus the crop
near('Reels buttons screen width pt', (1080 - r('buttons').x0 - m.crop.x) * m.scale, 52.8, 0.5);
near('Reels top = 62 pt safe inset in px', r('top').y1, 62 / m.scale, 0.01);
// Shorts on the measured phone (iPhone 17 Pro Max): the video fills the screen down to the opaque nav bar,
// and the regions reproduce the union of the two screenshots' fractions (converted back to screen %)
{
  const S = PLATFORMS.shorts, d17 = dev('iphone-17-pro-max'), ms = mapRegions(S, d17, VIDEO), q = (id) => ms.rects.find((x) => x.id === id);
  const offY = ms.area.y + (ms.area.h - 1920 * ms.scale) / 2, offX = ms.area.x + (ms.area.w - 1080 * ms.scale) / 2;
  const sy = (v) => (v * ms.scale + offY) / 956 * 100, sx = (v) => (v * ms.scale + offX) / 440 * 100;
  near('Shorts video bottom = nav top, % of screen (2346/2576)', sy(1920), 2346 / 2576 * 100, 0.3);
  near('Shorts video top = screen top', sy(0), 0, 0.01);
  // visible width: the 9:16 video is (2346 px / 2.695) pt tall, so 9/16 of that wide; the 440 pt screen shows its middle
  near('Shorts side crop % of video width, each side (from the screenshots)', ms.crop.x / 1080 * 100, (1 - 440 / ((2346 / 2.695) * 9 / 16)) / 2 * 100, 0.3);
  near('Shorts header bottom y % (icons end, 259/2576)', sy(q('top').y1), 259 / 2576 * 100, 0.3);
  near('Shorts shop sticker top y % (372/2576)', sy(q('shop').y0), 372 / 2576 * 100, 0.3);
  near('Shorts shop sticker bottom y % (645/2576)', sy(q('shop').y1), 645 / 2576 * 100, 0.3);
  near('Shorts shop sticker left x % (940/1186)', sx(q('shop').x0), 940 / 1186 * 100, 0.3);
  near('Shorts shop sticker right x % (1164/1186)', sx(q('shop').x1), 1164 / 1186 * 100, 0.3);
  near('Shorts buttons top y % (Like icon top, 1406/2576)', sy(q('buttons').y0), 1406 / 2576 * 100, 0.3);
  near('Shorts buttons bottom y % (audio square bottom, 2301/2576)', sy(q('buttons').y1), 2301 / 2576 * 100, 0.3);
  near('Shorts caption band top y % (channel row, regular Short, 2060/2576)', sy(q('caption').y0), 2060 / 2576 * 100, 0.3);
  near('Shorts caption band ends at the video bottom', q('caption').y1, 1920, 0.01);
  near('Shorts nav is outside the video (dropped)', q('nav') ? 1 : 0, 0, 0);
  near('Shorts buttons screen width % (from x 1050 of 1186)', 100 - sx(q('buttons').x0), (1186 - 1050) / 1186 * 100, 0.3);
  near('Shorts left margin screen % (44/1186)', sx(q('left').x1), 44 / 1186 * 100, 0.3);
  const shop = S.regions.find((r) => r.id === 'shop'), wc = worstCase(S, DEVICES, VIDEO);
  console.log((S.basis === 'measured' && shop.sometimes && wc.rects.some((r) => r.id === 'shop') ? 'ok   ' : 'FAIL ') + 'Shorts measured; shop sticker flagged sometimes and in the worst case');
  if (!(S.basis === 'measured' && shop.sometimes && wc.rects.some((r) => r.id === 'shop'))) fails++;
  near('no videoArea = full screen', videoAreaRect({}, d17).h, 956, 0.001);
  near('Reels full-screen area: crop unchanged (9.1%)', mapRegions(PLATFORMS.reels, d17, VIDEO).crop.x / 1080 * 100, 9.1, 0.1);
}
// Galaxy S20 Ultra (Android): TikTok and Reels opened from a message reproduce the screenshots' fractions
{
  const s20 = dev('galaxy-s20-ultra');
  const fr = (P) => { const mm = mapRegions(P, s20, VIDEO), offY = mm.area.y + (mm.area.h - 1920 * mm.scale) / 2, offX = mm.area.x + (mm.area.w - 1080 * mm.scale) / 2;
    return { mm, q: (id) => mm.rects.find((x) => x.id === id), sy: (v) => (v * mm.scale + offY) / 915 * 100, sx: (v) => (v * mm.scale + offX) / 412 * 100 }; };
  const H = 2576, Wd = 1159;
  const T = fr(PLATFORMS.tiktok);
  near('TikTok S20 video top % (137/2576)', T.sy(0), 137.5 / H * 100, 0.3);
  near('TikTok S20 video bottom % (2222/2576)', T.sy(1920), 2222 / H * 100, 0.3);
  near('TikTok S20 side crop % each side (video 2084.5 px tall, 9:16, on 1159 px)', T.mm.crop.x / 1080 * 100, (1 - Wd / ((2222 - 137.5) * 9 / 16)) / 2 * 100, 0.3);
  near('TikTok S20 header bottom % (238/2576)', T.sy(T.q('top').y1), 238 / H * 100, 0.3);
  near('TikTok S20 column top % (avatar 1093/2576)', T.sy(T.q('buttons').y0), 1093 / H * 100, 0.3);
  near('TikTok S20 column runs to the video bottom (disc 2224)', T.q('buttons').y1, 1920, 0.01);
  near('TikTok S20 column width % (from x 990 of 1159)', 100 - T.sx(T.q('buttons').x0), (Wd - 990) / Wd * 100, 0.3);
  near('TikTok S20 caption top % (1995/2576)', T.sy(T.q('caption').y0), 1995 / H * 100, 0.3);
  near('TikTok S20 caption with sound line top % (1970/2576)', T.sy(T.q('caption-up').y0), 1970 / H * 100, 0.3);
  near('TikTok S20 LIVE bubble left/right % (730, 892)', T.sx(T.q('live').x0) + T.sx(T.q('live').x1), (730 + 892) / Wd * 100, 0.6);
  near('TikTok S20 LIVE bubble top % (2104)', T.sy(T.q('live').y0), 2104 / H * 100, 0.3);
  near('TikTok S20 left margin % (42/1159)', T.sx(T.q('left').x1), 42 / Wd * 100, 0.3);
  near('TikTok S20 tab bar is outside the video', T.q('nav') ? 1 : 0, 0, 0);
  const M = fr(PLATFORMS.reelsMsg);
  near('Reels-from-message S20 video top = status bar edge % (79/2576)', M.sy(0), 79 / H * 100, 0.3);
  near('Reels-from-message S20 video bottom % (2227/2576)', M.sy(1920), 2227 / H * 100, 0.3);
  near('Reels-from-message S20 header bottom % (245/2576)', M.sy(M.q('top').y1), 245 / H * 100, 0.3);
  near('Reels-from-message S20 column top % (Likes 1009/2576)', M.sy(M.q('buttons').y0), 1009 / H * 100, 0.3);
  near('Reels-from-message S20 column bottom % (menu 2089/2576)', M.sy(M.q('buttons').y1), 2089 / H * 100, 0.3);
  near('Reels-from-message S20 column width % (from x 1005)', 100 - M.sx(M.q('buttons').x0), (Wd - 1005) / Wd * 100, 0.3);
  near('Reels-from-message S20 caption top % (avatar ring 1915/2576)', M.sy(M.q('caption').y0), 1915 / H * 100, 0.3);
  near('Reels-from-message S20 left margin % (52/1159)', M.sx(M.q('left').x1), 52 / Wd * 100, 0.3);
  near('Reels-from-message S20 reply bar is outside the video', M.q('reply') ? 1 : 0, 0, 0);
  const ok = PLATFORMS.tiktok.basis === 'measured' && PLATFORMS.reelsMsg.app === 'reels' && dev('galaxy-s20-ultra').src === 'measured';
  console.log((ok ? 'ok   ' : 'FAIL ') + 'TikTok measured; Reels-from-message is a Reels viewer; S20 Ultra measured'); if (!ok) fails++;
}
// iPhone 17 (402x874 pt): TikTok iPhone viewer reproduces the three screenshots (1185x2576 px, 2.947 px/pt)
{
  const ip = dev('iphone-17'), T = PLATFORMS.tiktokIos, mm = mapRegions(T, ip, VIDEO), q = (id) => mm.rects.find((x) => x.id === id);
  const offY = mm.area.y + (mm.area.h - 1920 * mm.scale) / 2, offX = mm.area.x + (mm.area.w - 1080 * mm.scale) / 2;
  const sy = (v) => (v * mm.scale + offY) / 874 * 100, sx = (v) => (v * mm.scale + offX) / 402 * 100, H = 2576, Wd = 1185;
  near('iPhone 17 size and insets', ip.w + ip.h + ip.insets.top + ip.insets.bottom, 402 + 874 + 62 + 34, 0);
  near('iPhone 17 status bar 62 pt vs clock centre (96 px) and header start (212 px)', 62 * 2576 / 874 > 96 && 62 * 2576 / 874 < 212 ? 1 : 0, 1, 0);
  near('TikTok iPhone video top = screen top', sy(0), 0, 0.01);
  near('TikTok iPhone video bottom = nav top % (2332/2576)', sy(1920), 2332 / H * 100, 0.3);
  near('TikTok iPhone landscape video centre % (1165/2576)', sy(1920) / 2, 1165 / H * 100, 0.3);
  near('TikTok iPhone header bottom % (underline 306/2576)', sy(q('top').y1), 306 / H * 100, 0.3);
  near('TikTok iPhone column top % (ring 969/2576)', sy(q('buttons').y0), 969 / H * 100, 0.3);
  near('TikTok iPhone column bottom % (share label 1928/2576)', sy(q('buttons').y1), 1928 / H * 100, 0.3);
  near('TikTok iPhone column left x % (ring 1013/1185)', sx(q('buttons').x0), 1013 / Wd * 100, 0.3);
  near('TikTok iPhone AI button top % (2178/2576)', sy(q('ai').y0), 2178 / H * 100, 0.3);
  near('TikTok iPhone AI button bottom % (2282/2576)', sy(q('ai').y1), 2282 / H * 100, 0.3);
  near('TikTok iPhone AI button left x % (1047/1185)', sx(q('ai').x0), 1047 / Wd * 100, 0.3);
  near('TikTok iPhone AI button right x % (1149/1185)', sx(q('ai').x1), 1149 / Wd * 100, 0.3);
  near('TikTok iPhone caption top % (disc 2001/2576)', sy(q('caption').y0), 2001 / H * 100, 0.3);
  near('TikTok iPhone series-chip caption top % (1823/2576)', sy(q('caption-up').y0), 1823 / H * 100, 0.3);
  near('TikTok iPhone chip band meets the usual band', q('caption-up').y1, q('caption').y0, 0.01);
  near('TikTok iPhone Search row top % (2225/2576)', sy(q('search').y0), 2225 / H * 100, 0.3);
  near('TikTok iPhone Search row bottom % (2332/2576)', sy(q('search').y1), 2332 / H * 100, 0.3);
  near('TikTok iPhone caption band meets the Search row', q('caption').y1, q('search').y0, 0.01);
  near('TikTok iPhone left margin % (37/1185)', sx(q('left').x1), 37 / Wd * 100, 0.3);
  near('TikTok iPhone tab bar is outside the video', q('nav') ? 1 : 0, 0, 0);
  const ok = T.app === 'tiktok' && PLATFORMS.tiktok.app === 'tiktok' && T.regions.find((r) => r.id === 'caption-up').sometimes && !T.regions.find((r) => r.id === 'search').sometimes && !T.regions.some((r) => /full/i.test(r.id + r.label)) && T.screens.includes('iphone-17') && !PLATFORMS.tiktok.screens.includes('iphone-17');
  console.log((ok ? 'ok   ' : 'FAIL ') + 'TikTok iPhone is a viewer of the TikTok app; chip row sometimes, Search row regular, no Full screen pill'); if (!ok) fails++;
}
// worst case: union across phones is at least as big as any single phone
const w = worstCase(R, DEVICES, VIDEO);
near('worst-case crop = max crop', w.crop.x, Math.max(...DEVICES.map((d) => mapRegions(R, d, VIDEO).crop.x)), 0.001);
for (const id of ['tiktok', 'tiktokIos', 'shorts', 'reels', 'reelsMsg']) {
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
