// The game panel's text. Run: node --test tests/game
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONFIG, income, newGame } from "../../web/js/ext/game/state.js";
import { build, canBuild, damping, endTurn, expectedRepairs, floodsFor, parkGain, score } from "../../web/js/ext/game/rules.js";
import { carryNote, effect, fillCount, render, repairsLine, treeCost } from "../../web/js/ext/game/ui.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../../web/data/my/${f}.json`, import.meta.url), "utf8"));
const DATA = Object.fromEntries(["counties", "states", "lenses", "disasters", "world"].map((f) => [f, read(f)]));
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

const flat = (html) => html.replace(/\s+/g, " ");

test("the note under End turn gives the repair bills, and warns only about money that would lapse even then", () => {
  const g = newGame(DATA, 1);
  const bill = expectedRepairs(g);
  const cap = income(g);
  const note = flat(carryNote(g)); // a new game keeps its whole budget: enough for any year's repairs, nothing lapses
  assert.match(note, /class="game-carry muted"/);
  assert.ok(note.includes(`likely RM ${bill.likely.toFixed(1)} bn, RM ${bill.bad.toFixed(1)} bn if every state floods`), note);
  assert.ok(note.includes(`Up to RM ${cap.toFixed(1)} bn carries into 2027; the rest lapses.`), note);
  const rich = { ...g, treasury: cap + bill.bad + 10 };
  assert.match(flat(carryNote(rich)), /class="game-carry warn".*At least RM 10\.0 bn will lapse: spend it\./);
  // The last year carries nothing over, but repairs still come out of what is kept.
  const last = flat(carryNote({ ...g, year: CONFIG.endYear }));
  assert.ok(last.includes("flood repairs") && !last.includes("carries into"), last);
});

test("the note counts upkeep first and warns when too little is kept for the likely repairs", () => {
  let g = newGame(DATA, 1);
  g = build(g, "1401", "university").game;
  const upkeep = CONFIG.buildings.university.cost * CONFIG.upkeep;
  g = { ...g, year: g.year + 1, treasury: upkeep + 0.5 }; // the university is online: its upkeep is due this year
  const note = flat(carryNote(g));
  assert.ok(note.includes(`upkeep of RM ${upkeep.toFixed(1)} bn is paid, then flood repairs`), note);
  assert.match(note, /class="game-carry warn".*You have RM 0\.5 bn for them\./);
});

test("the review says whether repairs were paid in full, in part, or not at all", () => {
  const base = { repairsNeeded: 4, restored: 0.8e9 };
  assert.match(repairsLine({ ...base, repairs: 4, restored: 1.6e9 }), /Repairs paid in full \(RM 4\.0 bn\), winning back RM 1\.6 bn/);
  assert.match(repairsLine({ ...base, repairs: 2 }), /paid RM 2\.0 bn of the RM 4\.0 bn needed, winning back RM 0\.8 bn/);
  assert.match(repairsLine({ ...base, repairs: 0, restored: 0 }), /No money left for repairs: RM 4\.0 bn went unpaid/);
  assert.equal(repairsLine({ repairsNeeded: 0, repairs: 0, restored: 0 }), "");
});

test("a park's tree cost is what the score would lose, and is far higher in forest than in the city", () => {
  const g = newGame(DATA, 1);
  const kl = g.districts.find((x) => x.id === "1401");
  const forest = [...g.districts].sort((a, b) => (b.forestAt[0] - b.forestAt[1]) - (a.forestAt[0] - a.forestAt[1]))[0];
  assert.ok(treeCost(forest, g) > 20 * treeCost(kl, g), `${forest.name} ${treeCost(forest, g)} vs KL ${treeCost(kl, g)}`);
  // Build it and bring it online: the score's tree penalty is exactly the cost the panel showed.
  let h = build(g, forest.id, "park").game;
  h = endTurn(endTurn(h).game).game;
  assert.ok(Math.abs(score(h).treePenalty - treeCost(forest, g)) < 1e-9);
  assert.match(effect("park", forest, g), /from tree cover \(it clears 2% of the land here\)$/);
});

test("the park row weighs growth and trees in the same score points: worth it in KL, not in Belaga", () => {
  const g = newGame(DATA, 1);
  const kl = g.districts.find((x) => x.id === "1401");
  const belaga = g.districts.find((x) => x.name === "Belaga");
  assert.ok(parkGain(g, kl) > treeCost(kl, g), `KL +${parkGain(g, kl)} vs −${treeCost(kl, g)}`);
  assert.ok(parkGain(g, belaga) < treeCost(belaga, g), `Belaga +${parkGain(g, belaga)} vs −${treeCost(belaga, g)}`);
  const text = effect("park", belaga, g);
  const [, plus, minus] = text.match(/about \+([\d.]+) from growth, −([\d.]+) from tree cover/).map(Number);
  assert.ok(plus < minus, text);
});
