// Runs the HTML's own <tree-core> block against the four "Try these" drags and the key scenario.
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const core = html.split('// <tree-core>')[1].replace(/^[^\n]*/, '').split('// </tree-core>')[0];
const T = new Function(core + '; return { newSel, nextSel, leaf, split, shape, removePanel, addTab, wrapLeaves, leafRects, seamLines, planSplit, planTab, bestSpan, leavesOf };')();
const { newSel, nextSel, leaf, split, shape, planSplit, planTab, seamLines, bestSpan, leafRects, removePanel } = T;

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
  const ev = (c) => planSplit(tree, pid, c, 'nX');
  if (L.cands.some((c) => c.s === sel.lo && c.e === sel.hi && ev(c).noop)) return 'HOME(noop)';
  const b = bestSpan(L, sel.anchor, sel.lo, sel.hi, ev);
  return b ? shape(b.plan) : 'none';
}

console.log('--- (a) Edit: Inspector onto Preview as a tab');
check('tab drop', shape(planTab(edit(), 'inspector', 'g1', 1)), 'col(row([problems]|[preview,inspector])|[timeline])');
console.log('   sizes', sizes(planTab(edit(), 'inspector', 'g1', 1)));

console.log('--- key: Edit, Timeline to the seam under Preview, slide right, slide left');
const yTop = 600 * 0.7;
check('under Preview only', seam(edit(), 'timeline', 'h', yTop, 500, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('slide right: Preview+Inspector', seam(edit(), 'timeline', 'h', yTop, 500, 900), 'row([problems]|col(row([preview]|[inspector])|[timeline]))');
check('slide right, then left too: full width = today = home', seam(edit(), 'timeline', 'h', yTop, 500, 900, 500, 100), 'HOME(noop)');
check('slide right then back: shrinks to Preview', seam(edit(), 'timeline', 'h', yTop, 500, 900, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('slide left only: Problems+Preview', seam(edit(), 'timeline', 'h', yTop, 500, 100), 'row(col(row([problems]|[preview])|[timeline])|[inspector])');

console.log('--- (b) start: Timeline tabbed with Inspector; bottom dock edge');
check('under Preview only', seam(bStart(), 'timeline', 'h', 600, 500, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('slide right: 2 of 3', seam(bStart(), 'timeline', 'h', 600, 500, 900), 'row([problems]|col(row([preview]|[inspector])|[timeline]))');
check('slide right, then left too: full width', seam(bStart(), 'timeline', 'h', 600, 500, 900, 500, 50), 'col(row([problems]|[preview]|[inspector])|[timeline])');
check('right, left (full), back, right again: 2 of 3', seam(bStart(), 'timeline', 'h', 600, 500, 900, 500, 50, 500, 900), 'row([problems]|col(row([preview]|[inspector])|[timeline]))');
check('right, back: Preview only', seam(bStart(), 'timeline', 'h', 600, 500, 900, 500), 'row([problems]|col([preview]|[timeline])|[inspector])');
check('full, back, left: Problems+Preview', seam(bStart(), 'timeline', 'h', 600, 500, 900, 500, 50, 500, 50), 'row(col(row([problems]|[preview])|[timeline])|[inspector])');
check('enter under Problems, slide right: Problems+Preview', seam(bStart(), 'timeline', 'h', 600, 150, 500), 'row(col(row([problems]|[preview])|[timeline])|[inspector])');

console.log('--- (c) Edit: Problems to the right dock edge, slide down');
check('right of Inspector only', seam(edit(), 'problems', 'v', 1000, 200, 200), 'col(row([preview]|[inspector]|[problems])|[timeline])');
check('right of Timeline only', seam(edit(), 'problems', 'v', 1000, 500, 500), 'col(row([preview]|[inspector])|row([timeline]|[problems]))');
const full = seam(edit(), 'problems', 'v', 1000, 200, 550);
check('slide down: full height', full, 'row(col(row([preview]|[inspector])|[timeline])|[problems])');
{
  const L = seamLines(edit(), R).find((l) => l.o === 'v' && l.pos === 1000);
  const b = bestSpan(L, 0, 0, 1, (c) => planSplit(edit(), 'problems', c, 'nX'));
  console.log('   sizes', sizes(b.plan));
  const rr = leafRects(b.plan, R);
  console.log('   rects', JSON.stringify(Object.fromEntries(Object.entries(rr).map(([k, v]) => [k, [v.x, v.y, v.w, v.h].map(Math.round)]))));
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
  const p = planSplit(edit(), 'preview', seamLines(edit(), R).find((l) => l.o === 'h' && l.pos === 600).cands.find((c) => c.W.length === 1 && c.W[0] === 'g4'), 'nX');
  return sizes(p.plan);
})(), 'col{row{problems:0.480 inspector:0.520}:0.700 col{timeline:0.650 preview:0.350}:0.300}'.replace('col{row', 'col{row').replace('col{timeline:0.650 preview:0.350}:0.300', 'timeline:0.195 preview:0.105'));
console.log('--- removal collapse keeps orientation');
check('remove Timeline from Edit', shape(removePanel(edit(), 'timeline').tree), 'row([problems]|[preview]|[inspector])');
check('remove Preview then Inspector', shape(removePanel(removePanel(edit(), 'preview').tree, 'inspector').tree), 'col([problems]|[timeline])');

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
