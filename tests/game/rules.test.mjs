// Rules for the game slice. Run: node --test tests/game
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONFIG, income, newGame, serialise, load } from "../../web/js/ext/game/state.js";
import { baseline, build, buildingBonus, canBuild, damping, endTurn, floodsFor, rngFor, score, verdict }
  from "../../web/js/ext/game/rules.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../../web/data/my/${f}.json`, import.meta.url), "utf8"));
const DATA = Object.fromEntries(["counties", "states", "lenses", "disasters", "world"].map((f) => [f, read(f)]));

const play = (game, turns, move = (g) => g) => {
  const reports = [];
  for (let k = 0; k < turns && !game.over; k++) {
    game = move(game);
    const r = endTurn(game);
    game = r.game;
    reports.push(r.report);
  }
  return { game, reports };
};

// A tiny two-district country with known numbers, for exact checks.
function fixture() {
  const game = newGame(DATA, 7);
  const [a, b] = game.districts.slice(0, 2);
  Object.assign(a, { id: "A", state: "S", pop: 1000, gdp: 0, growth: 0.01, buildings: [] });
  Object.assign(b, { id: "B", state: "S", pop: 3000, gdp: 90e9, growth: 0, buildings: [] });
  game.districts = [a, b];
  game.floods = { S: { name: "S", chance: 1, damage: 0.01 } };
  game.treasury = 100;
  return game;
}

test("a new game starts from the map's data", () => {
  const g = newGame(DATA, 1);
  assert.equal(g.districts.length, 159); // Putrajaya joins Kuala Lumpur
  const kl = g.districts.find((d) => d.id === "1401");
  assert.deepEqual(kl.geoids, ["1401", "1601"]);
  const pop = DATA.counties.rows.reduce((a, r) => a + r[3], 0);
  assert.equal(g.districts.reduce((a, d) => a + d.pop, 0), pop);
  assert.ok(g.treasury > 20 && g.treasury < 40, `first budget RM ${g.treasury} bn`);
  assert.equal(g.start.poorest.length, CONFIG.poorestStates);
});

test("population follows each district's 2021-2026 trend, one fifth a year", () => {
  const g0 = newGame(DATA, 1);
  const { game } = play(g0, 5);
  const lens = DATA.lenses.lenses.find((l) => l.id === "growth").values;
  const cols = DATA.counties.columns;
  for (const r of DATA.counties.rows.filter((r) => r[cols.indexOf("cell")] !== null).slice(0, 40)) {
    const d = game.districts.find((x) => x.id === r[0]);
    if (d.geoids.length > 1) continue;
    const want = r[cols.indexOf("population")] * (1 + lens[r[cols.indexOf("cell")]]);
    assert.ok(Math.abs(d.pop / want - 1) < 1e-9, `${d.name}: ${d.pop} vs ${want}`);
  }
});

test("GDP grows by the base rate when nothing is built and nothing floods", () => {
  const g = fixture();
  g.floods.S.chance = 0;
  const { game } = play(g, 1);
  assert.equal(game.districts[1].gdp, 90e9 * (1 + CONFIG.baseGrowth));
});

test("buildings cost money, cap at three, and start the next turn", () => {
  let g = fixture();
  g.floods.S.chance = 0;
  for (let k = 0; k < 3; k++) g = build(g, "B", "park").game;
  assert.equal(g.treasury, 100 - 3 * CONFIG.buildings.park.cost);
  const fourth = build(g, "B", "park");
  assert.equal(fourth.error, "already 3 here");
  assert.equal(fourth.game, g);
  assert.equal(buildingBonus(g.districts[1], g.year), 0, "no bonus in the year it is paid for");
  assert.ok(buildingBonus(g.districts[1], g.year + 1) > 0);
  const poor = { ...fixture(), treasury: 1 };
  assert.equal(canBuild(poor, "A", "university").reason, "not enough money");
  assert.equal(canBuild(poor, "Z", "park").reason, "unknown district");
});

test("build never changes the game it was given", () => {
  const g = fixture();
  const before = serialise(g);
  build(g, "A", "park");
  endTurn(g);
  assert.equal(serialise(g), before);
});

test("diminishing returns: a big district gains less from the same park", () => {
  assert.equal(damping(0), 1);
  assert.equal(damping(15e9), 2); // sqrt(15 / 5 + 1) with dampingRef RM 5 bn
  assert.ok(damping(217e9) > 6, "Kuala Lumpur keeps about a sixth of a bonus");
  let g = fixture();
  g = build(g, "A", "park").game;
  g = build(g, "B", "park").game;
  const [a, b] = g.districts;
  assert.ok(Math.abs(buildingBonus(a, g.year + 1) - CONFIG.buildings.park.gdpBonus) < 1e-12);
  assert.ok(Math.abs(buildingBonus(b, g.year + 1) - CONFIG.buildings.park.gdpBonus / damping(90e9)) < 1e-12);
  assert.ok(buildingBonus(b, g.year + 1) < buildingBonus(a, g.year + 1) / 4);
});

test("a university adds Science the next turn and GDP only after three more", () => {
  let g = fixture();
  g.floods.S.chance = 0;
  const y = g.year;
  g = build(g, "B", "university").game;
  const d = () => g.districts[1];
  assert.equal(buildingBonus(d(), y + 3), 0);
  assert.ok(buildingBonus(d(), y + 4) > 0);
  g = endTurn(g).game;
  assert.equal(g.science, 0);
  g = endTurn(g).game;
  assert.equal(g.science, 1);
});

test("flood odds come from DOSM's flood years: east coast high, Penang at the floor", () => {
  const f = newGame(DATA, 1).floods;
  assert.equal(f.KTN.chance, 0.8);
  assert.equal(f.TRG.chance, 0.8);
  assert.equal(f.PHG.chance, 0.6);
  assert.equal(f.PNG.chance, CONFIG.floodChance[0]);
  assert.equal(f.PJY, undefined);
  for (const [k, v] of Object.entries(f)) assert.ok(v.damage >= 0 && v.damage < 0.02, `${k} damage ${v.damage}`);
});

test("floods repeat with the same seed and differ across seeds", () => {
  const years = (seed) => play(newGame(DATA, seed), 15).reports.map((r) => r.floods.map((f) => f.state).join());
  assert.deepEqual(years(42), years(42));
  assert.notDeepEqual(years(42), years(43));
  // Over many seeds Kelantan floods in about 80% of years, Penang in about 10%.
  const g = newGame(DATA, 1);
  let ktn = 0, png = 0;
  const n = 2000;
  for (let s = 0; s < n; s++) {
    const hit = floodsFor(g, 2030, rngFor(s, 2030)).map((f) => f.state);
    ktn += hit.includes("KTN");
    png += hit.includes("PNG");
  }
  assert.ok(Math.abs(ktn / n - 0.8) < 0.04, `KTN ${ktn / n}`);
  assert.ok(Math.abs(png / n - 0.1) < 0.03, `PNG ${png / n}`);
});

test("flood defences halve a district's share of the damage", () => {
  let g = fixture();
  g = build(g, "B", "defences").game;
  const rng = () => 0;
  const plain = floodsFor(g, g.year, rng)[0].districts;
  const defended = floodsFor(g, g.year + 1, rng)[0].districts;
  assert.ok(Math.abs(defended[1].loss - plain[1].loss / 2) < 1e-6);
  assert.equal(defended[0].loss, plain[0].loss);
});

test("repairs come out of money kept back, and win back lost GDP", () => {
  const g = fixture();
  const gdp = (x) => x.districts.reduce((s, d) => s + d.gdp, 0);
  const dryOf = (x) => endTurn({ ...x, floods: { S: { ...x.floods.S, chance: 0 } } });
  // Nothing kept back: nothing paid, the whole loss stays.
  const broke = { ...g, treasury: 0 };
  const r0 = endTurn(broke);
  assert.ok(r0.report.repairsNeeded > 0);
  assert.equal(r0.report.repairs, 0);
  assert.equal(r0.report.restored, 0);
  const loss = gdp(dryOf(broke).game) - gdp(r0.game);
  assert.ok(Math.abs(r0.game.floodLoss - loss) < 1, "the whole loss counts");
  // Plenty kept back: the full bill (half the loss) is paid and wins back as much GDP, so the counted loss halves.
  const rich = { ...g, treasury: 1e6 };
  const r1 = endTurn(rich);
  assert.ok(Math.abs(r1.report.repairs - r1.report.repairsNeeded) < 1e-9);
  assert.ok(Math.abs(r1.report.restored - r1.report.repairs * 1e9 * CONFIG.repairRestores) < 1);
  // The counted loss drops by what was won back: full repairs (half the loss) times repairRestores.
  const left = loss * (1 - CONFIG.treasuryRepairShare * CONFIG.repairRestores);
  assert.ok(Math.abs(r1.game.floodLoss - left) < 1, `${r1.game.floodLoss} vs ${left}`);
  assert.ok(gdp(r1.game) > gdp(r0.game));
});

test("a whole game on the real data stays finite, ends in 2040 and scores", () => {
  const spread = (g) => {
    for (const d of g.districts.slice(0, 160)) {
      for (const t of ["park", "university", "defences"]) {
        const r = build(g, d.id, t);
        if (!r.error) g = r.game;
      }
    }
    return g;
  };
  for (const move of [undefined, spread]) {
    const { game, reports } = play(newGame(DATA, 5), 99, move);
    assert.equal(reports.length, 15);
    assert.equal(game.over, true);
    assert.equal(game.year, CONFIG.endYear);
    assert.equal(endTurn(game).report, null);
    for (const d of game.districts) assert.ok(Number.isFinite(d.gdp) && Number.isFinite(d.pop) && d.gdp > 0, d.id);
    const s = score(game);
    for (const v of Object.values(s)) assert.ok(Number.isFinite(v), JSON.stringify(s));
    assert.equal(typeof verdict(game), "string");
  }
});

test("a huge flood multiplier still leaves every district with GDP", () => {
  const saved = CONFIG.floodMultiplier;
  CONFIG.floodMultiplier = 500;
  try {
    const { game } = play(newGame(DATA, 11), 15);
    for (const d of game.districts) assert.ok(Number.isFinite(d.gdp) && d.gdp > 0, `${d.name} ${d.gdp}`);
    assert.ok(Number.isFinite(score(game).total));
  } finally {
    CONFIG.floodMultiplier = saved;
  }
});

test("save, load and continue gives the same game", () => {
  const { game: mid } = play(newGame(DATA, 9), 6);
  const straight = play(mid, 9).game;
  const resumed = play(load(serialise(mid)), 9).game;
  assert.equal(serialise(resumed), serialise(straight));
  assert.throws(() => load("{}"), /not a saved game/);
});

test("the no-build baseline has the same floods, and the verdict judges what the player changed", () => {
  const fresh = newGame(DATA, 13);
  const base = baseline(fresh, Infinity);
  assert.equal(base.over, true);
  assert.equal(base.built, 0);
  // One park changes little: the verdict must not blame the player for the trends.
  let g = build(fresh, "1001", "park").game;
  while (!g.over) g = endTurn(g).game;
  const floodYears = (x) => x.history.map((h) => h.floodLoss > 0);
  assert.deepEqual(floodYears(g), floodYears(base));
  assert.equal(verdict(g, base), "Steady hand");
  assert.equal(verdict(base, base), "Caretaker: the economy grew on its own");
  // Partway through, the baseline stops at the same year.
  const mid = play(newGame(DATA, 13), 4).game;
  assert.equal(baseline(newGame(DATA, 13), mid.year).year, mid.year);
});

test("Kuala Lumpur's floods carry the merged district's name", () => {
  assert.equal(newGame(DATA, 1).floods.KUL.name, "Kuala Lumpur & Putrajaya");
});

test("unspent money above a year's income lapses at year end", () => {
  let g = newGame(DATA, 1);
  const reports = [];
  while (!g.over) { const r = endTurn(g); reports.push(r.report); g = r.game; } // builds nothing
  const yearly = income(g);
  // Before the cap a game that stopped building ended with RM 370-450 bn; now at most two years' income.
  assert.ok(g.treasury <= (CONFIG.carryOver + 1) * yearly, `RM ${g.treasury} bn left`);
  assert.ok(reports.some((r) => r.lapsed > 0), "something lapsed");
  // A turn whose money is all spent loses nothing.
  let spent = newGame(DATA, 1);
  spent = { ...spent, treasury: 0 };
  assert.equal(endTurn(spent).report.lapsed, 0);
});

test("buildings cost upkeep once online, and a game with no parks loses no tree cover", () => {
  let g = newGame(DATA, 1);
  g = build(g, "1401", "university").game;
  const r1 = endTurn(g); // built this year: not online yet, no upkeep
  assert.equal(r1.report.upkeep, 0);
  const r2 = endTurn(r1.game);
  assert.ok(Math.abs(r2.report.upkeep - CONFIG.buildings.university.cost * CONFIG.upkeep) < 1e-9);
  assert.equal(score(r2.game).treePenalty, 0);
});
