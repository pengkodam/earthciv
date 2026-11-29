// The game's rules: pure functions over the plain objects state.js makes. No DOM. Each returns a new game and never
// changes the one it was given. Randomness comes from the game's seed and the year, so a game replays exactly and a
// saved game continues the same way it would have.

import { CONFIG, forest, income, snapshot } from "./state.js";

// mulberry32, seeded from (seed, year).
export function rngFor(seed, year) {
  let a = (Math.imul(seed >>> 0, 2654435761) ^ Math.imul(year, 40503)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A copy endTurn may change: each district's numbers are new, while its buildings list, the flood odds and the start
// figures are only read, so they are shared.
const nextOf = (game) => ({
  ...game,
  districts: game.districts.map((d) => ({ ...d })),
  history: [...game.history],
});
const count = (d, type) => d.buildings.filter((b) => b.type === type).length;

// Buildings paid for this year take effect next year; a university's GDP bonus waits `delay` more years.
const active = (d, type, year) => d.buildings.filter((b) => b.type === type && b.year < year);

// A bonus shrinks with the district's size: divided by sqrt(GDP / dampingRef + 1). A small district (RM 3 bn) gets
// about 80% of it, Kuala Lumpur (about RM 217 bn) about 15%. Day 5: log10 damping let a few parks in the Klang Valley
// outscore everything else.
export const damping = (gdp) => Math.sqrt(gdp / CONFIG.dampingRef + 1);

export function canBuild(game, districtId, type) {
  const spec = CONFIG.buildings[type];
  if (!spec) return { ok: false, reason: "unknown building" };
  if (game.over) return { ok: false, reason: "the game is over" };
  const d = game.districts.find((x) => x.id === districtId);
  if (!d) return { ok: false, reason: "unknown district" };
  if (count(d, type) >= CONFIG.maxPerBuilding) return { ok: false, reason: `already ${CONFIG.maxPerBuilding} here` };
  if (game.treasury < spec.cost) return { ok: false, reason: "not enough money" };
  return { ok: true };
}

export function build(game, districtId, type) {
  const check = canBuild(game, districtId, type);
  if (!check.ok) return { game, error: check.reason };
  // Copies only the district that changes; the rest is shared (nothing here mutates, and endTurn copies first).
  const districts = game.districts.map((d) =>
    d.id === districtId ? { ...d, buildings: [...d.buildings, { type, year: game.year }] } : d);
  return {
    game: { ...game, districts, treasury: game.treasury - CONFIG.buildings[type].cost, built: game.built + 1 },
  };
}

// The GDP growth bonus a district's buildings give in `year`, after damping.
export function buildingBonus(d, year) {
  const { park, university } = CONFIG.buildings;
  const raw = active(d, "park", year).length * park.gdpBonus
    + d.buildings.filter((b) => b.type === "university" && year - b.year > university.delay).length
      * university.gdpBonus;
  return raw / damping(d.gdp);
}

// Roughly what one more park in d adds to the final score through growth: its share of national GDP times the
// yearly bonus, for the years it runs until 2040, at the score's GDP weight (compounding and fairness left out).
// In the same units as the tree penalty, so the panel and the simulator can weigh one against the other.
export function parkGain(game, d) {
  const national = game.districts.reduce((a, x) => a + x.gdp, 0);
  const years = CONFIG.endYear - game.year;
  return 100 * CONFIG.score.gdp * (d.gdp / national) * (CONFIG.buildings.park.gdpBonus / damping(d.gdp)) * years;
}

// Which states flood in `year`, and how hard. Damage is shared out by residents and halved by each flood defence.
export function floodsFor(game, year, rng) {
  const hit = [];
  const byState = {};
  for (const d of game.districts) (byState[d.state] ||= []).push(d);
  for (const abbr of Object.keys(byState).sort()) {
    const f = game.floods[abbr];
    if (!(rng() < f.chance)) continue;
    const ds = byState[abbr];
    const gdp = ds.reduce((a, d) => a + d.gdp, 0);
    const pop = ds.reduce((a, d) => a + d.pop, 0);
    const loss = gdp * f.damage * CONFIG.floodMultiplier;
    const districts = ds.map((d) => {
      const defences = active(d, "defences", year).length;
      const full = Math.min((loss * d.pop) / pop, d.gdp * CONFIG.floodMaxShare);
      const actual = full * Math.pow(CONFIG.buildings.defences.floodFactor, defences);
      return { id: d.id, loss: actual, saved: full - actual };
    });
    hit.push({ state: abbr, name: f.name, loss: districts.reduce((a, x) => a + x.loss, 0), districts });
  }
  return hit;
}

// The running cost paid at the end of the current year (RM bn): every building online this year, i.e. built in an
// earlier year. Known in advance, unlike floods.
export function upkeepDue(game) {
  let cost = 0;
  for (const d of game.districts) for (const b of d.buildings) if (b.year < game.year) cost += CONFIG.buildings[b.type].cost;
  return cost * CONFIG.upkeep;
}

// The flood repair bill to expect at the end of the current year (RM bn), from today's economy and defences: likely is
// each state's flood year weighted by its odds, bad is every state flooding at once.
export function expectedRepairs(game) {
  const all = floodsFor(game, game.year, () => 0); // rng 0: every state floods
  const share = CONFIG.treasuryRepairShare / 1e9;
  return {
    likely: all.reduce((a, f) => a + game.floods[f.state].chance * f.loss, 0) * share,
    bad: all.reduce((a, f) => a + f.loss, 0) * share,
  };
}

// Ends the current year: growth, buildings, floods and the next year's income. Returns {game, report}.
export function endTurn(game) {
  if (game.over) return { game, report: null };
  const next = nextOf(game);
  const year = next.year;
  const rng = rngFor(next.seed, year);
  const before = snapshot(next);

  let science = 0;
  const online = [];
  for (const d of next.districts) {
    science += active(d, "university", year).length * CONFIG.buildings.university.science;
    for (const b of d.buildings) {
      if (b.year === year - 1) {
        online.push({ id: d.id, type: b.type });
        if (b.type === "park") d.treeLoss += CONFIG.buildings.park.treeLoss;
      }
    }
    d.pop *= 1 + d.growth;
    d.gdp *= 1 + CONFIG.baseGrowth + buildingBonus(d, year);
  }

  const floods = floodsFor(next, year, rng);
  const lossOf = {};
  for (const f of floods) for (const x of f.districts) lossOf[x.id] = x.loss;
  for (const d of next.districts) if (lossOf[d.id]) d.gdp -= lossOf[d.id];
  const floodLoss = floods.reduce((a, f) => a + f.loss, 0);

  next.science += science;
  const upkeep = upkeepDue(game);
  next.treasury -= upkeep;
  // Repairs come out of the money kept back (after upkeep): each RM paid wins back repairRestores RM of lost GDP in
  // the flooded districts, shared by their losses. Spend everything and the damage stays.
  const repairsNeeded = (floodLoss * CONFIG.treasuryRepairShare) / 1e9;
  const repairs = Math.min(repairsNeeded, Math.max(0, next.treasury));
  next.treasury -= repairs;
  const back = floodLoss > 0 ? Math.min(1, (repairs * 1e9 * CONFIG.repairRestores) / floodLoss) : 0;
  let restored = 0;
  for (const d of next.districts) {
    if (!lossOf[d.id]) continue;
    d.gdp += lossOf[d.id] * back;
    restored += lossOf[d.id] * back;
  }
  next.floodLoss += floodLoss - restored;
  // Money above the carry-over cap lapses at year end (the cap is this year's income, from the pre-growth game).
  const lapsed = Math.max(0, next.treasury - CONFIG.carryOver * income(game));
  next.treasury -= lapsed;
  const after = snapshot(next);
  const report = {
    year, science, online, floods, repairs, repairsNeeded, restored, upkeep, lapsed,
    gdpChange: after.gdp / before.gdp - 1,
    perResChange: after.perRes / before.perRes - 1,
  };
  if (year >= CONFIG.endYear) {
    next.over = true;
  } else {
    next.year = year + 1;
    report.income = income(next);
    next.treasury += report.income;
  }
  next.history.push({ year, gdp: after.gdp, pop: after.pop, treasury: next.treasury, floodLoss });
  return { game: next, report };
}

// The score, so far or final, out of about 100 for a game that matches the base trend.
export function score(game) {
  const now = snapshot(game);
  const s = CONFIG.score;
  const gdpIndex = now.perRes / game.start.perRes;
  // Square root: the first universities count most, so piling up Science pays less and less.
  const scienceIndex = Math.sqrt(game.science / s.scienceRef);
  const poor = game.start.poorest;
  const poorGrowth = poor.reduce((a, k) => a + now.perResByState[k] / game.start.perResByState[k], 0) / poor.length;
  const fairness = poorGrowth / gdpIndex;
  const floodPenalty = (game.floodLoss / game.start.gdp) * 100 * s.floodWeight;
  // Tree cover the industrial parks cleared, as a share of the map's tree cover in 2026 (what the Tree cover lens shows).
  const treeShareLost = game.start.forest > 0 ? 1 - forest(game) / game.start.forest : 0;
  const treePenalty = treeShareLost * 100 * s.treeWeight;
  const total = 100 * (s.gdp * gdpIndex + s.science * scienceIndex + s.fairness * fairness) - floodPenalty - treePenalty;
  return { total, gdpIndex, scienceIndex, fairness, floodPenalty, treePenalty, treeShareLost };
}

// Plays the same seed to the same year with nothing built: what the player is measured against, so the verdict
// judges what they changed, not the trends they inherited. The floods fall in the same years.
export function baseline(fresh, year) {
  let g = fresh;
  while (!g.over && g.year < year) g = endTurn(g).game;
  if (!g.over && year >= CONFIG.endYear) g = endTurn(g).game;
  return g;
}

// One line on what the player changed, against `base` (the same game with nothing built, from baseline()).
export function verdict(game, base = null) {
  const sc = score(game);
  if (game.built === 0) return "Caretaker: the economy grew on its own";
  const b = base ? score(base) : { fairness: sc.fairness, floodPenalty: sc.floodPenalty, gdpIndex: sc.gdpIndex, treePenalty: 0 };
  if (sc.floodPenalty > 0.15 * sc.total) return "Washed out: the rain won";
  if (sc.treePenalty - (b.treePenalty || 0) > 3) return "Cleared the forest for growth";
  if (sc.fairness - b.fairness > 0.01) return "Lifted the states that needed it";
  if (sc.fairness - b.fairness < -0.01) return "Built where it already rained money";
  if (b.floodPenalty - sc.floodPenalty > 1) return "Kept the water out";
  if (sc.gdpIndex - b.gdpIndex > 0.02) return "Growth engine";
  return "Steady hand";
}
