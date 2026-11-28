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

const PIP = { w: 9, h: 9 };
const withPip = (it) => ({ ...it, pip: PIP });

test("at a crowded zoom every district keeps a mark: badges where they fit, dots where they don't", () => {
  // Twenty districts within a few px of each other, as the Klang Valley is at the overview zoom.
  const items = Array.from({ length: 20 }, (_, i) => withPip(badge(`D${i}`, 200 + (i % 5) * 4, 200 + Math.floor(i / 5) * 4)));
  const out = placeBadges(items, () => false, VIEW);
  assert.equal(out.length, 20);
  const full = out.filter((b) => !b.pip), dots = out.filter((b) => b.pip);
  assert.ok(full.length > 0 && dots.length > 0, `${full.length} badges, ${dots.length} dots`);
  for (let i = 0; i < full.length; i++) for (let j = i + 1; j < full.length; j++) assert.equal(meets(full[i], full[j]), false);
  for (const d of dots) assert.equal([d.w, d.h].join(), "9,9");
});

test("a dot never takes the room a later district's full badge needed", () => {
  // A is boxed in by banners all round, so it gets a dot; B, listed later, still gets its full badge on its own hex.
  const blocked = (r) => r.x < 160;
  const out = placeBadges([withPip(badge("A", 100, 100)), withPip(badge("B", 300, 100))], blocked, VIEW);
  const b = out.find((x) => x.id === "B");
  assert.deepEqual([b.pip, b.moved], [false, false]);
  assert.equal(out.find((x) => x.id === "A").pip, true);
});

test("with nowhere free at all, a district's dot still goes on its hex", () => {
  const [d] = placeBadges([withPip(badge("A", 400, 300))], () => true, VIEW);
  assert.deepEqual([d.pip, d.forced, d.x + d.w / 2, d.y + d.h / 2], [true, true, 400, 300]);
});
