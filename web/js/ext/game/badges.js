// Where the building badges go on screen: each badge as near its district's hex as it can be without covering a city
// banner or another badge. Pure (no DOM), so node can test it; the overlay in index.js supplies what is blocked.

const GAP = 3; // px kept clear around a badge

// Spots to try, as offsets of the badge's centre from its anchor: on it, then below and above, then beside, then
// further out. Rows are one badge height (plus a gap) apart: 22 px for an 18 px badge.
function spots(w, h) {
  const side = w / 2 + 14, step = h + 4;
  return [
    [0, 0], [0, step], [0, -step], [side, 0], [-side, 0],
    [0, 2 * step], [0, -2 * step], [side, step], [-side, step], [side, -step], [-side, -step],
  ];
}

const overlaps = (a, b) =>
  a.x - GAP < b.x + b.w && b.x - GAP < a.x + a.w && a.y - GAP < b.y + b.h && b.y - GAP < a.y + a.h;

/**
 * items: [{id, x, y, w, h, pip?}] with x, y the anchor (screen px) and w, h the badge's size, most important first.
 *   pip: {w, h}, a small marker to use when the badge fits nowhere (the overview zoom, where districts crowd).
 * blocked(rect): true where something already drawn (a city banner) covers that rect {x, y, w, h}.
 * view: {w, h}, the screen; a badge must sit wholly inside it.
 * Returns [{id, x, y, w, h, ax, ay, moved, pip, forced}]: x, y the top-left, ax, ay the anchor.
 * Every full badge is placed first, so a pip never takes a lower-priority badge's room. An item with a pip is never
 * left out: when even the pip fits nowhere it goes on its anchor anyway (forced), as a pip hides only a few px of
 * what is under it. An item without a pip that fits nowhere is left out.
 */
export function placeBadges(items, blocked, view) {
  const placed = [];
  const inView = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= view.w && r.y + r.h <= view.h;
  const rectAt = (it, w, h, dx, dy) => ({ x: it.x + dx - w / 2, y: it.y + dy - h / 2, w, h });
  const tryPlace = (it, w, h, pip) => {
    for (const [dx, dy] of spots(w, h)) {
      const r = rectAt(it, w, h, dx, dy);
      if (!inView(r) || placed.some((p) => overlaps(r, p)) || blocked(r)) continue;
      placed.push({ ...r, id: it.id, ax: it.x, ay: it.y, moved: dx !== 0 || dy !== 0, pip, forced: false });
      return true;
    }
    return false;
  };
  const left = items.filter((it) => !tryPlace(it, it.w, it.h, false));
  for (const it of left) {
    if (!it.pip || tryPlace(it, it.pip.w, it.pip.h, true)) continue;
    const r = rectAt(it, it.pip.w, it.pip.h, 0, 0);
    if (inView(r)) placed.push({ ...r, id: it.id, ax: it.x, ay: it.y, moved: false, pip: true, forced: true });
  }
  return placed;
}

// blocked() from a point test such as app.hitCity: samples the rect's edges and centre often enough that nothing
// wider or taller than `step` px can sit inside it unseen (city banners are far bigger than that).
export function blockedBy(hit, step = 8) {
  return (r) => {
    const xs = [], ys = [];
    for (let x = r.x; x < r.x + r.w; x += step) xs.push(x);
    for (let y = r.y; y < r.y + r.h; y += step) ys.push(y);
    xs.push(r.x + r.w);
    ys.push(r.y + r.h);
    return ys.some((y) => xs.some((x) => hit(x, y)));
  };
}
