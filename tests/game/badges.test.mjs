// Where building badges go. Run: node --test tests/game
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockedBy, placeBadges } from "../../web/js/ext/game/badges.js";

const VIEW = { w: 800, h: 600 };
const banner = { x: 300, y: 290, w: 120, h: 22 }; // a city banner
const inside = (r) => (x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const badge = (id, x, y, w = 40) => ({ id, x, y, w, h: 18 });

test("a badge with room stays on its hex", () => {
  const [b] = placeBadges([badge("A", 100, 100)], () => false, VIEW);
  assert.deepEqual([b.x, b.y, b.moved], [80, 91, false]);
});

test("a badge on a city banner moves off it, and remembers its hex", () => {
  const blocked = blockedBy(inside(banner));
  const [b] = placeBadges([badge("A", 360, 300)], blocked, VIEW);
  assert.equal(b.moved, true);
  assert.equal(meets(b, banner), false);
  assert.deepEqual([b.ax, b.ay], [360, 300]);
});

test("badges never cover each other; the first listed keeps its spot", () => {
  const items = [badge("A", 200, 200), badge("B", 205, 202), badge("C", 210, 198), badge("D", 195, 205)];
  const out = placeBadges(items, () => false, VIEW);
  assert.equal(out.length, 4);
  assert.equal(out[0].id, "A");
  assert.equal(out[0].moved, false);
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) assert.equal(meets(out[i], out[j]), false);
});

test("a badge with nowhere free is left out rather than drawn on top", () => {
  const out = placeBadges([badge("A", 400, 300)], () => true, VIEW);
  assert.deepEqual(out, []);
});

test("badges stay on screen", () => {
  const [b] = placeBadges([badge("A", 5, 5)], () => false, VIEW);
  assert.ok(b.x >= 0 && b.y >= 0);
});

test("the sampled point test sees a banner under any part of a badge", () => {
  const blocked = blockedBy(inside(banner));
  assert.equal(blocked({ x: 280, y: 280, w: 30, h: 18 }), true); // only its corner meets the banner
  assert.equal(blocked({ x: 430, y: 290, w: 30, h: 18 }), false);
});
