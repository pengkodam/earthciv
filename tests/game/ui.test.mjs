// The game panel's text. Run: node --test tests/game
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONFIG, newGame } from "../../web/js/ext/game/state.js";
import { build, canBuild, damping, floodsFor, score } from "../../web/js/ext/game/rules.js";
import { carryNote, effect, fillCount, render } from "../../web/js/ext/game/ui.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../../web/data/my/${f}.json`, import.meta.url), "utf8"));
const DATA = Object.fromEntries(["counties", "states", "lenses", "disasters"].map((f) => [f, read(f)]));
const points = (text) => Number(text.match(/GDP growth \+([\d.]+) point/)[1]);

test("the Build row shows the bonus the rules give in this district", () => {
  const g = newGame(DATA, 1);
  const kl = g.districts.find((d) => d.id === "1401");
  const small = [...g.districts].sort((a, b) => a.gdp - b.gdp)[0];
  for (const d of [kl, small]) {
    const want = (CONFIG.buildings.park.gdpBonus / damping(d.gdp)) * 100;
    assert.ok(Math.abs(points(effect("park", d, g)) - want) <= 0.05, `${d.name}: ${effect("park", d, g)}`); // shown to 0.1
  }
  assert.ok(points(effect("park", kl, g)) < 0.5, effect("park", kl, g));
  assert.ok(points(effect("park", small, g)) > 2.5, effect("park", small, g));
  assert.match(effect("university", kl, g), /^Science \+1 a year; GDP growth \+0\.\d+ points here after 3 years$/);
});

test("the defences line gives the state's flood odds and this district's cost of a flood year", () => {
  let g = newGame(DATA, 1);
  const d = g.districts.find((x) => x.state === "KTN");
  const cost = (game) => floodsFor(game, game.year, () => 0).find((f) => f.state === "KTN")
    .districts.find((x) => x.id === d.id).loss;
  const rm = (text) => Number(text.match(/about RM ([\d.]+) (m|bn)/).slice(1, 3).reduce((n, u) => n * (u === "bn" ? 1e9 : 1e6)));
  const before = effect("defences", d, g);
  assert.match(before, /^Halves flood damage here: Kelantan floods in 80% of years, costing this district about RM/);
  assert.ok(Math.abs(rm(before) / cost(g) - 1) < 0.06, `${before} vs ${cost(g)}`);
  // Once a defence is built the line says so and shows the halved cost (the one that applies from next year).
  g = build(g, d.id, "defences").game;
  const after = effect("defences", g.districts.find((x) => x.id === d.id), g);
  assert.match(after, /with 1 defence$/);
  assert.ok(Math.abs(rm(after) / (cost({ ...g, year: g.year + 1 })) - 1) < 0.06, after);
});

test("the panel renders a district's own numbers", () => {
  const g = newGame(DATA, 1);
  const d = g.districts.find((x) => x.id === "1401");
  const el = { innerHTML: "" };
  render(el, {
    game: g, district: d, report: null, score: score(g), verdict: null, base: null, baseScience: 0,
    canBuild: (id, type) => canBuild(g, id, type), stateName: () => "Kuala Lumpur & Putrajaya", confirmNew: false,
    lensId: null, lenses: [],
  });
  assert.ok(el.innerHTML.includes(effect("park", d, g)));
  assert.ok(!el.innerHTML.includes("less in big districts"));
});

test("one click can fill a district's row: as many as the cap and the treasury allow", () => {
  let g = newGame(DATA, 1);
  const d = g.districts.find((x) => x.id === "1401");
  const { park } = CONFIG.buildings;
  assert.equal(fillCount(g, d, "park"), CONFIG.maxPerBuilding);
  const row = (game) => {
    const el = { innerHTML: "" };
    render(el, {
      game, district: game.districts.find((x) => x.id === d.id), report: null, score: score(game), verdict: null,
      base: null, baseScience: 0, canBuild: (id, type) => canBuild(game, id, type), stateName: () => "KL",
      confirmNew: false, lensId: null, lenses: [],
    });
    return el.innerHTML;
  };
  assert.match(row(g), new RegExp(`data-build="park" data-n="${CONFIG.maxPerBuilding}"`));
  g = build(g, d.id, "park").game;
  assert.equal(fillCount(g, g.districts.find((x) => x.id === d.id), "park"), CONFIG.maxPerBuilding - 1);
  // The treasury caps it too, and with room for only one there is no fill button.
  g = { ...g, treasury: park.cost * 1.5 };
  assert.equal(fillCount(g, g.districts.find((x) => x.id === d.id), "park"), 1);
  assert.doesNotMatch(row(g), /data-build="park" data-n=/);
});

test("the note under End turn says how much carries over and warns when more would lapse", () => {
  const g = newGame(DATA, 1);
  assert.match(carryNote(g), /^<p class="game-carry muted">Up to RM [\d.]+ bn carries into 2027; the rest\s+lapses\.<\/p>$/);
  const rich = { ...g, treasury: g.treasury + 10 };
  assert.match(carryNote(rich), /class="game-carry warn".*Spend RM 10\.0 bn more or lose it\./s);
  assert.equal(carryNote({ ...g, year: CONFIG.endYear }), "");
});
