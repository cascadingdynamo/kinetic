// Runs the HTML's own <tree-core> block against the four "Try these" drags and the key scenario.
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const core = html.split('// <tree-core>')[1].replace(/^[^\n]*/, '').split('// </tree-core>')[0];
const T = new Function(core + '; return { newSel, nextSel, leaf, split, shape, removePanel, addTab, wrapLeaves, leafRects, seamLines, planSplit, planTab, bestSpan, leavesOf, reach };')();
const { newSel, nextSel, leaf, split, shape, planSplit, planTab, seamLines, bestSpan, leafRects, removePanel, reach } = T;

const edit = () => split('col', [split('row', [leaf('g2', ['problems']), leaf('g1', ['preview']), leaf('g3', ['inspector'])], [0.2, 0.56, 0.24]), leaf('g4', ['timeline'])], [0.7, 0.3]);
const compact = () => split('col', [split('row', [leaf('g2', ['problems', 'inspector']), leaf('g1', ['preview'])], [0.3, 0.7]), leaf('g4', ['timeline'])], [0.68, 0.32]);
const bStart = () => split('row', [leaf('g2', ['problems']), leaf('g1', ['preview']), leaf('g3', ['inspector', 'timeline'], 'timeline')], [0.2, 0.56, 0.24]);
const R = { x: 0, y: 0, w: 1000, h: 600 };
let fails = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + '\n       got  ' + got + (ok ? '' : '\n       want ' + want));
};
const sizes = (n, d = 0) => (n.t === 'leaf' ? n.tabs.join('+') : n.dir + '{' + n.kids.map((k, i) => sizes(k, d + 1) + ':' + n.sizes[i].toFixed(3)).join(' ') + '}');

// Slide along a line through pointer positions qs (first = where it entered), like the UI does.
function seam(tree, pid, o, pos, ...qs) {
  const L = seamLines(tree, R).find((l) => l.o === o && Math.abs(l.pos - pos) < 1);
  if (!L) return 'no line';
  const seg = (q) => { let k = 0; while (k < L.ticks.length - 2 && q >= L.ticks[k + 1]) k++; return k; };
  let sel = newSel(seg(qs[0]));
  for (const q of qs) sel = nextSel(sel, seg(q));
  const ev = (c) => planSplit(tree, pid, c, 'nX', R);
  if (L.cands.some((c) => c.s === sel.lo && c.e === sel.hi && ev(c).noop)) return 'HOME(noop)';
  const b = bestSpan(L, sel.anchor, sel.lo, sel.hi, ev);
  return b ? shape(b.plan) : 'none';
}

console.log('--- (a) Edit: Inspector onto Preview as a tab');
check('tab drop', shape(planTab(edit(), 'inspector', 'g1', 1)), 'col(row([problems]|[preview,inspector])|[timeline])');
console.log('   sizes', sizes(planTab(edit(), 'inspector', 'g1', 1)));

console.log('--- strict rule: the span runs from the entry segment to the segment under the pointer');
const sel = (...qs) => qs.slice(1).reduce((s, q) => nextSel(s, q), newSel(qs[0]));
check('enter 1, slide to 2', JSON.stringify(sel(1, 2)), '{"anchor":1,"lo":1,"hi":2}');
check('enter 1, slide to 2, then to 0: no memory of 2', JSON.stringify(sel(1, 2, 0)), '{"anchor":1,"lo":0,"hi":1}');
check('enter 1, 2, back to 1', JSON.stringify(sel(1, 2, 1)), '{"anchor":1,"lo":1,"hi":1}');

console.log('--- key: Edit, Timeline to the seam under Preview, slide right, slide left');
const yTop = 600 * 0.7;
check('under Preview only', seam(edit(), 'timeline', 'h', yTop, 500, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('slide right: Preview+Inspector', seam(edit(), 'timeline', 'h', yTop, 500, 900), 'row([problems]|col(row([preview]|[inspector])|[timeline]))');
check('slide right, then left past the entry: Problems+Preview (no jump to full)', seam(edit(), 'timeline', 'h', yTop, 500, 900, 500, 100), 'row(col(row([problems]|[preview])|[timeline])|[inspector])');
check('slide right then back: shrinks to Preview', seam(edit(), 'timeline', 'h', yTop, 500, 900, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('slide left only: Problems+Preview', seam(edit(), 'timeline', 'h', yTop, 500, 100), 'row(col(row([problems]|[preview])|[timeline])|[inspector])');
check('enter at one end, slide to the other: full width = today = home', seam(edit(), 'timeline', 'h', yTop, 100, 500, 900), 'HOME(noop)');

console.log('--- (b) start: Timeline tabbed with Inspector; bottom dock edge');
check('under Preview only', seam(bStart(), 'timeline', 'h', 600, 500, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('slide right: 2 of 3', seam(bStart(), 'timeline', 'h', 600, 500, 900), 'row([problems]|col(row([preview]|[inspector])|[timeline]))');
check('enter under Problems, slide to Inspector: full width', seam(bStart(), 'timeline', 'h', 600, 150, 500, 900), 'col(row([problems]|[preview]|[inspector])|[timeline])');
check('enter under Inspector, slide to Problems: full width', seam(bStart(), 'timeline', 'h', 600, 900, 500, 50), 'col(row([problems]|[preview]|[inspector])|[timeline])');
check('enter under Preview, right, then far left: Problems+Preview', seam(bStart(), 'timeline', 'h', 600, 500, 900, 500, 50), 'row(col(row([problems]|[preview])|[timeline])|[inspector])');
check('right, back: Preview only', seam(bStart(), 'timeline', 'h', 600, 500, 900, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('enter under Problems, slide right: Problems+Preview', seam(bStart(), 'timeline', 'h', 600, 150, 500), 'row(col(row([problems]|[preview])|[timeline])|[inspector])');

console.log('--- the slot opens right at the seam it grows from');
const slotOf = (tree, pid, o, pos, s, e) => {
  const L = seamLines(tree, R).find((l) => l.o === o && Math.abs(l.pos - pos) < 1);
  const c = L.cands.find((cc) => cc.s === s && cc.e === e);
  const p = planSplit(tree, pid, c, 'nX', R);
  return leafRects(p.plan, R)[p.newId];
};
{
  const a = slotOf(edit(), 'timeline', 'h', yTop, 1, 2);
  check('Edit: Timeline under Preview+Inspector: slot top is on the seam, Timeline keeps its height', [a.y, a.y + a.h].map(Math.round).join(), '420,600');
  const b = slotOf(edit(), 'inspector', 'h', yTop, 1, 1);
  check('Edit: Inspector under Preview: slot bottom is on the seam (opens into Preview)', String(Math.round(b.y + b.h)), '420');
  const c = slotOf(bStart(), 'timeline', 'h', 600, 1, 2);
  check('(b): bottom edge: slot bottom is the dock edge', String(Math.round(c.y + c.h)), '600');
}

console.log('--- (c) Edit: Problems to the right dock edge, slide down');
check('right of Inspector only', seam(edit(), 'problems', 'v', 1000, 200, 200), 'col(row([preview]|[inspector]|[problems])|[timeline])');
check('right of Timeline only', seam(edit(), 'problems', 'v', 1000, 500, 500), 'col(row([preview]|[inspector])|row([timeline]|[problems]))');
const full = seam(edit(), 'problems', 'v', 1000, 200, 550);
check('slide down: full height', full, 'row(col(row([preview]|[inspector])|[timeline])|[problems])');
{
  const L = seamLines(edit(), R).find((l) => l.o === 'v' && l.pos === 1000);
  const b = bestSpan(L, 0, 0, 1, (c) => planSplit(edit(), 'problems', c, 'nX', R));
  console.log('   sizes', sizes(b.plan));
  const rr = leafRects(b.plan, R);
  console.log('   rects', JSON.stringify(Object.fromEntries(Object.entries(rr).map(([k, v]) => [k, [v.x, v.y, v.w, v.h].map(Math.round)]))));
}

console.log('--- full-height column from either side edge, Edit and Compact');
for (const [pn, pf] of [['Edit', edit], ['Compact', compact]]) for (const pos of [0, 1000]) for (const pid of ['problems', 'inspector', 'timeline']) {
  const t = pf(), L = seamLines(t, R).find((l) => l.o === 'v' && l.pos === pos);
  const c = L.cands.find((cc) => cc.s === 0 && cc.e === L.ticks.length - 2);
  const r = planSplit(t, pid, c, 'nX', R), side = pos ? 'right' : 'left';
  const ok = r.plan && r.plan.t === 'split' && r.plan.dir === 'row' && (side === 'left' ? r.plan.kids[0] : r.plan.kids[r.plan.kids.length - 1]).tabs?.[0] === pid;
  check(pn + ': ' + pid + ' full height on the ' + side, String(!!ok), 'true');
}
console.log('--- (d) Compact: Timeline into the Problems/Inspector strip at slot 1');
check('tab drop', shape(planTab(compact(), 'timeline', 'g2', 1)), 'row([problems,timeline,inspector]|[preview])');
console.log('   sizes', sizes(planTab(compact(), 'timeline', 'g2', 1)));

console.log('--- no-ops and limits');
check('Inspector to the left of Inspector spot (Pv|In seam) is a no-op', seam(edit(), 'inspector', 'v', 760, 200, 200), 'HOME(noop)');
check('Edit right edge: Inspector+Timeline only cannot be made -> stays at anchor... ', (() => {
  const L = seamLines(edit(), R).find((l) => l.o === 'v' && l.pos === 1000);
  return String(L.cands.filter((c) => c.s === 0 && c.e === 1).length > 0);
})(), 'true');
check('Edit, Preview under Timeline seam (bottom) keeps unrelated sizes', (() => {
  const p = planSplit(edit(), 'preview', seamLines(edit(), R).find((l) => l.o === 'h' && l.pos === 600).cands.find((c) => c.W.length === 1 && c.W[0] === 'g4'), 'nX', R);
  return sizes(p.plan);
})(), 'col{row{problems:0.480 inspector:0.520}:0.700 col{timeline:0.650 preview:0.350}:0.300}'.replace('col{row', 'col{row').replace('col{timeline:0.650 preview:0.350}:0.300', 'timeline:0.195 preview:0.105'));
console.log('--- the slot opens on the pointer side of the seam when it can');
{
  const L = seamLines(edit(), R).find((l) => l.o === 'v' && Math.abs(l.pos - 200) < 1);
  const ev = (c) => planSplit(edit(), 'timeline', c, 'nX', R);
  const pick = (side) => { const b = bestSpan(L, 0, 0, 0, ev, side); return b.c.side + ' of ' + b.c.W + ', slot ' + (b.dir > 0 ? 'right' : 'left'); };
  check('Timeline to the Problems|Preview seam, pointer on the right half', pick(1), 'left of g1, slot right');
  check('same seam, pointer on the left half', pick(-1), 'right of g2, slot left');
  const Lb = seamLines(edit(), R).find((l) => l.o === 'h' && Math.abs(l.pos - 420) < 1);
  const b = bestSpan(Lb, 1, 1, 1, (c) => planSplit(edit(), 'timeline', c, 'nX', R), -1);
  check('only one side can give the space: the other side is used', b.c.side + ' of ' + b.c.W + ', slot ' + (b.dir > 0 ? 'below' : 'above'), 'bottom of g1, slot below');
}
console.log('--- invariant over random layouts: every offered slot opens right at its seam (<= 2px)');
{
  let seed = 11, bad = 0, tot = 0, ex = '';
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const jig = (n) => { if (n.t !== 'split') return; const v = n.kids.map(() => 0.3 + rand()), t = v.reduce((a, b) => a + b); n.sizes = v.map((x) => x / t); n.kids.forEach(jig); };
  for (const G of [0, 6]) {
    const A = { x: G / 2, y: G / 2, w: 822 - G, h: 467 - G };
    for (let it = 0; it < 80; it++) {
      let tree = (it % 2 ? compact : edit)(), uid = 0;
      for (let step = 0; step < 5; step++) {
        if (rand() < 0.5) jig(tree);
        const plans = [];
        for (const pid of ['problems', 'preview', 'inspector', 'timeline']) for (const L of seamLines(tree, A)) for (const c of L.cands) {
          const r = planSplit(tree, pid, c, 'n' + (++uid), A);
          if (!r.plan) continue;
          tot++; plans.push(r.plan);
          const sr = leafRects(r.plan, A)[r.newId], h = L.o === 'h', e0 = h ? sr.y : sr.x, e1 = e0 + (h ? sr.h : sr.w);
          const d = Math.min(Math.abs(e0 - L.pos), Math.abs(e1 - L.pos));
          if (d > 2) { bad++; ex = ex || pid + ' ' + c.side + ' of ' + c.W + ' off ' + d.toFixed(1); }
        }
        if (!plans.length) break;
        tree = plans[Math.floor(rand() * plans.length)];
      }
    }
  }
  check('slots off their seam: 0 of ' + tot, String(bad), '0');
  if (ex) console.log('   e.g. ' + ex);
}
console.log('--- track = exactly the segments a slide from the entry point can select');
{
  const L = seamLines(edit(), R).find((l) => l.o === 'h' && Math.abs(l.pos - 420) < 1);
  const ev = (c) => planSplit(edit(), 'timeline', c, 'nX', R);
  check('Edit, Timeline, enter under Preview: track runs the whole line (full width shows as "stays")', JSON.stringify(reach(L, 1, ev)), '[true,true,true]');
  const Lr = seamLines(edit(), R).find((l) => l.o === 'v' && l.pos === 1000);
  check('Edit, Problems, right edge from the top row: track runs to the bottom', JSON.stringify(reach(Lr, 0, (c) => planSplit(edit(), 'problems', c, 'nX', R))), '[true,true]');
  // random layouts: inside the track every segment is selectable; the first segment past each cap is not
  let seed = 5, bad = 0, tot = 0, ex = '';
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const jig = (n) => { if (n.t !== 'split') return; const v = n.kids.map(() => 0.3 + rand()), t = v.reduce((a, b) => a + b); n.sizes = v.map((x) => x / t); n.kids.forEach(jig); };
  for (const G of [0, 4]) {
    const A = { x: G / 2, y: G / 2, w: 822 - G, h: 467 - G };
    for (let it = 0; it < 40; it++) {
      let tree = (it % 2 ? compact : edit)(), uid = 0;
      for (let step = 0; step < 4; step++) {
        if (rand() < 0.5) jig(tree);
        const plans = [];
        for (const pid of ['problems', 'preview', 'inspector', 'timeline']) {
          const cache = new Map(), ev = (c) => { if (!cache.has(c)) cache.set(c, planSplit(tree, pid, c, 'n' + (++uid), A)); return cache.get(c); };
          for (const L of seamLines(tree, A)) {
            const covers = (a, k) => { const lo = Math.min(a, k), hi = Math.max(a, k);
              if (L.cands.some((c) => c.s === lo && c.e === hi && ev(c).noop)) return true;
              const b = bestSpan(L, a, lo, hi, ev); return !!b && b.c.s <= k && k <= b.c.e; };
            for (let a = 0; a < L.ticks.length - 1; a++) {
              const r = reach(L, a, ev); tot++;
              const n = L.ticks.length - 1, want = [...Array(n)].map((_, k) => covers(a, k));
              const ok = r ? JSON.stringify(r) === JSON.stringify(want) : !want.some(Boolean);
              if (!ok) { bad++; ex = ex || pid + ' line ' + L.o + L.pos + ' anchor ' + a + ' reach ' + JSON.stringify(r); }
            }
            for (const c of L.cands) { const r = ev(c); if (r.plan) plans.push(r.plan); }
          }
        }
        if (!plans.length) break;
        tree = plans[Math.floor(rand() * plans.length)];
      }
    }
  }
  check('track mismatches over random layouts: 0 of ' + tot, String(bad), '0');
  if (ex) console.log('   e.g. ' + ex);
}
console.log('--- removal collapse keeps orientation');
check('remove Timeline from Edit', shape(removePanel(edit(), 'timeline').tree), 'row([problems]|[preview]|[inspector])');
check('remove Preview then Inspector', shape(removePanel(removePanel(edit(), 'preview').tree, 'inspector').tree), 'col([problems]|[timeline])');

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
