// Where the building badges go on screen: each badge as near its district's hex as it can be without covering a city
// banner or another badge. Pure (no DOM), so node can test it; the overlay in index.js supplies what is blocked.

const GAP = 3; // px kept clear around a badge
const STEP = 22; // px between the rows a badge may move to (a badge is 18 px tall)

// Spots to try, as offsets of the badge's centre from its anchor: on it, then below and above, then beside, then
// further out. A badge that fits none of them is left out; the district's panel still lists its buildings.
function spots(w) {
  const side = w / 2 + 14;
  return [
    [0, 0], [0, STEP], [0, -STEP], [side, 0], [-side, 0],
    [0, 2 * STEP], [0, -2 * STEP], [side, STEP], [-side, STEP], [side, -STEP], [-side, -STEP],
  ];
}

const overlaps = (a, b) =>
  a.x - GAP < b.x + b.w && b.x - GAP < a.x + a.w && a.y - GAP < b.y + b.h && b.y - GAP < a.y + a.h;

/**
 * items: [{id, x, y, w, h}] with x, y the anchor (screen px) and w, h the badge's size, most important first.
 * blocked(rect): true where something already drawn (a city banner) covers that rect {x, y, w, h}.
 * view: {w, h}, the screen; a badge must sit wholly inside it.
 * Returns [{id, x, y, w, h, ax, ay, moved}]: x, y the badge's top-left, ax, ay its anchor.
 */
export function placeBadges(items, blocked, view) {
  const placed = [];
  for (const it of items) {
    for (const [dx, dy] of spots(it.w)) {
      const r = { x: it.x + dx - it.w / 2, y: it.y + dy - it.h / 2, w: it.w, h: it.h };
      if (r.x < 0 || r.y < 0 || r.x + r.w > view.w || r.y + r.h > view.h) continue;
      if (placed.some((p) => overlaps(r, p)) || blocked(r)) continue;
      placed.push({ ...r, id: it.id, ax: it.x, ay: it.y, moved: dx !== 0 || dy !== 0 });
      break;
    }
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
