/** Run in the renderer. Pass leaf controls only, excluding deliberate overlays. */
export function hitAreas(row: Element, selector: string) {
  const shown = Array.from(row.querySelectorAll(selector)).filter((el) =>
    el.checkVisibility({ visibilityProperty: true }),
  );
  const name = (el: Element) => el.getAttribute("aria-label") ?? el.className;
  const problems: string[] = [];
  for (const [i, el] of shown.entries()) {
    const r = el.getBoundingClientRect();
    for (let p = el.parentElement; p; p = p.parentElement) {
      const b = p.getBoundingClientRect();
      const style = getComputedStyle(p);
      if (
        ((p === row || style.overflowX !== "visible") && (r.left < b.left || r.right > b.right)) ||
        ((p === row || style.overflowY !== "visible") && (r.top < b.top || r.bottom > b.bottom))
      )
        problems.push(`${name(el)} outside ${name(p)}`);
    }
    for (const other of shown.slice(0, i)) {
      const b = other.getBoundingClientRect();
      if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
        problems.push(`${name(el)} overlaps ${name(other)}`);
    }
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!el.contains(hit))
      problems.push(
        `${name(el)} at ${x},${y} hit ${hit ? name(hit) : "nothing"} in ${innerWidth}×${innerHeight}`,
      );
  }
  return problems;
}
