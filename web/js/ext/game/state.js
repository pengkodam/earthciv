// A new game built from the map's own data, and saving / loading it. Plain objects only, no DOM, so node can run it.
// Input is the parsed JSON the app already loads: counties.json, states.json, lenses.json and disasters.json.

export const CONFIG = {
  startYear: 2026,
  endYear: 2040,
  budgetShare: 0.02, // of national GDP, paid into the treasury each turn
  baseGrowth: 0.03, // yearly GDP growth before buildings and floods
  maxPerBuilding: 3, // copies of one building in one district
  dampingRef: 5e9, // a building's bonus is divided by sqrt(district GDP / dampingRef + 1)
  buildings: {
    park: { name: "Industrial park", cost: 4, gdpBonus: 0.03, treeLoss: 0.02 },
    university: { name: "University", cost: 6, science: 1, gdpBonus: 0.01, delay: 3 },
    defences: { name: "Flood defences", cost: 3, floodFactor: 0.5 },
  },
  // A state's flood year is one whose losses passed this share of its GDP. Losses are DOSM's current-price RM and GDP
  // is 2015-price RM: close enough for a model, not for accounts. DOSM's 2021 state rows leave out agriculture and
  // infrastructure, so 2021 is understated (Kelantan's 0.087% would likely pass with them).
  floodYearShare: 0.001,
  floodChance: [0.1, 0.9],
  // Damage is DOSM's recorded losses times this, so floods weigh on choices (day 5: at 1 they cost about 2 points
  // of ~87 and defences never paid back).
  floodMultiplier: 4,
  floodMaxShare: 0.5, // no flood takes more than this share of a district's GDP
  treasuryRepairShare: 0.5, // full repairs cost this share of the flood damage, from money kept back at year end
  // Each RM of repairs wins back this many RM of the flooded districts' lost GDP. 0.4 (simulator, 2026-11-29): keeping
  // the likely bill back pays about half a point a game; at 1 it paid 3 and building nothing beat most strategies.
  repairRestores: 0.4,
  // Unspent money carried into the next year is capped at this many years' income; the rest lapses (goes back to the
  // Finance Ministry), so stopping building doesn't pile up hundreds of billions. One year still lets you save up.
  carryOver: 1,
  // Each year a building that is online costs this share of its price to run, so a big build-out squeezes later
  // budgets: you can't keep everything you could buy.
  upkeep: 0.1,
  // Science counts as sqrt(science / scienceRef). Floods and lost tree cover are taken off the total as penalties;
  // treeWeight 5 (simulator, 2026-11-29): parks that ignore the forest cost ~5 points, parks cut into the most
  // forested districts score below building nothing, and universities alone still do not beat a mix (they do from 10).
  score: { gdp: 0.5, science: 0.25, fairness: 0.25, scienceRef: 1400, floodWeight: 1, treeWeight: 5 },
  poorestStates: 5,
};

// Putrajaya's GDP is counted in Kuala Lumpur's, so the game treats the two as one district.
const MERGE = { "1601": "1401" };
const MERGED_NAME = { "1401": "Kuala Lumpur & Putrajaya" };
const MERGED_STATE = { PJY: "KUL" };

const yearly = (fiveYear) => Math.pow(1 + fiveYear, 1 / 5) - 1;

function table(doc) {
  const at = Object.fromEntries(doc.columns.map((c, k) => [c, k]));
  return doc.rows.map((r) => Object.fromEntries(Object.entries(at).map(([c, k]) => [c, r[k]])));
}

function floodOdds(disasters, states, gdpByState) {
  const out = {};
  const [lo, hi] = CONFIG.floodChance;
  for (const s of states) {
    const abbr = MERGED_STATE[s.abbr] || s.abbr;
    if (out[abbr]) continue;
    const losses = disasters.floods.states[abbr]?.loss_k || [];
    const gdp = gdpByState[abbr];
    const shares = losses.filter((x) => x !== null).map((k) => (k * 1000) / gdp);
    const floodYears = shares.filter((x) => x > CONFIG.floodYearShare);
    const chance = shares.length ? floodYears.length / shares.length : 0;
    out[abbr] = {
      name: abbr === "KUL" ? MERGED_NAME["1401"] : s.name,
      chance: Math.min(hi, Math.max(lo, chance)),
      // Damage of a flood year as a share of state GDP; a state with no flood year in the data uses its worst year.
      damage: floodYears.length
        ? floodYears.reduce((a, b) => a + b, 0) / floodYears.length
        : Math.max(0, ...shares),
    };
  }
  return out;
}

// Each district's tree cover, as the Tree cover lens shows it: forestAt[k] is the sum over its hexes of the forest
// share left with k industrial parks online (each takes CONFIG.buildings.park.treeLoss of the land, never below 0).
// world: {county, counties}, the map's hex -> district table (world.json; app.w.raw in the browser).
function forestByDistrict(world, lenses) {
  const forest = lenses.lenses.find((l) => l.id === "forest")?.values;
  if (!forest || !world?.county || !world?.counties) throw new Error("the game needs the forest lens and the hex map");
  const { treeLoss } = CONFIG.buildings.park;
  const out = {};
  for (let i = 0; i < world.county.length; i++) {
    const k = world.county[i], v = forest[i];
    if (k == null || k < 0 || v == null) continue;
    const geoid = world.counties[k]?.geoid;
    if (!geoid) continue;
    const id = MERGE[geoid] || geoid;
    const sums = (out[id] ||= new Array(CONFIG.maxPerBuilding + 1).fill(0));
    for (let n = 0; n <= CONFIG.maxPerBuilding; n++) sums[n] += Math.max(0, v - n * treeLoss);
  }
  return out;
}

export function newGame({ counties, states, lenses, disasters, world }, seed = 1) {
  const growthLens = lenses.lenses.find((l) => l.id === "growth").values;
  const forestOf = forestByDistrict(world, lenses);
  const abbrOf = Object.fromEntries(states.map((s) => [s.name, MERGED_STATE[s.abbr] || s.abbr]));
  const stateGrowth = Object.fromEntries(states.map((s) => [s.abbr, s.growth]));
  const abbrRaw = Object.fromEntries(states.map((s) => [s.name, s.abbr]));
  // Putatan has no hex of its own: it takes its state's trend.
  const fiveYear = (r) =>
    r.cell !== null && growthLens[r.cell] !== null ? growthLens[r.cell] : stateGrowth[abbrRaw[r.state]];
  const byId = {};
  for (const r of table(counties)) {
    const into = MERGE[r.geoid];
    if (into) continue;
    const abbr = abbrOf[r.state];
    if (!abbr) throw new Error(`no state for district ${r.geoid} (${r.state})`);
    const g5 = fiveYear(r);
    byId[r.geoid] = {
      id: r.geoid, geoids: [r.geoid], name: MERGED_NAME[r.geoid] || r.name, state: abbr,
      pop: r.population, gdp: r.gdp, growth: yearly(g5), treeLoss: 0, buildings: [],
      forestAt: forestOf[r.geoid] || new Array(CONFIG.maxPerBuilding + 1).fill(0),
    };
  }
  for (const r of table(counties)) {
    const into = MERGE[r.geoid];
    if (!into) continue;
    const d = byId[into];
    d.geoids.push(r.geoid);
    d.growth = (d.growth * d.pop + yearly(fiveYear(r)) * r.population) / (d.pop + r.population);
    d.pop += r.population;
    d.gdp += r.gdp || 0;
  }
  const districts = Object.values(byId);
  for (const d of districts) {
    if (!(d.gdp > 0 && d.pop > 0)) throw new Error(`district ${d.id} has no GDP or residents`);
    d.start = { pop: d.pop, gdp: d.gdp }; // for the "since 2026" lens
  }
  const gdpByState = {};
  for (const d of districts) gdpByState[d.state] = (gdpByState[d.state] || 0) + d.gdp;
  const floods = floodOdds(disasters, states, gdpByState);
  for (const abbr of Object.keys(gdpByState)) if (!floods[abbr]) throw new Error(`no flood data for ${abbr}`);

  const game = {
    version: 1, seed, year: CONFIG.startYear, over: false,
    treasury: 0, science: 0, floodLoss: 0, built: 0,
    districts, floods, start: null, history: [],
  };
  game.start = snapshot(game);
  game.start.forest = forest(game);
  game.start.poorest = Object.entries(game.start.perResByState)
    .sort((a, b) => a[1] - b[1]).slice(0, CONFIG.poorestStates).map(([abbr]) => abbr);
  game.treasury = income(game);
  return game;
}

// National and per-state GDP per resident: what the score compares against 2026.
export function snapshot(game) {
  const by = {};
  let gdp = 0, pop = 0;
  for (const d of game.districts) {
    gdp += d.gdp; pop += d.pop;
    const s = (by[d.state] ||= { gdp: 0, pop: 0 });
    s.gdp += d.gdp; s.pop += d.pop;
  }
  return {
    gdp, pop, perRes: gdp / pop,
    perResByState: Object.fromEntries(Object.entries(by).map(([k, s]) => [k, s.gdp / s.pop])),
  };
}

// Tree cover left, in hexes' worth of forest: each district's forestAt for the parks online there.
export function forest(game) {
  const { treeLoss } = CONFIG.buildings.park;
  return game.districts.reduce((a, d) => a + d.forestAt[Math.min(CONFIG.maxPerBuilding, Math.round(d.treeLoss / treeLoss))], 0);
}

// A save from before trees were scored lacks forestAt and start.forest: take them from the same seed's new game.
export function upgrade(game, fresh) {
  if (game.start?.forest != null && game.districts.every((d) => d.forestAt)) return game;
  const byId = new Map(fresh.districts.map((d) => [d.id, d]));
  const districts = game.districts.map((d) => (d.forestAt ? d
    : { ...d, forestAt: byId.get(d.id)?.forestAt || new Array(CONFIG.maxPerBuilding + 1).fill(0) }));
  return { ...game, districts, start: { ...game.start, forest: fresh.start.forest } };
}

// The treasury's yearly income in RM billions.
export function income(game) {
  return (game.districts.reduce((a, d) => a + d.gdp, 0) * CONFIG.budgetShare) / 1e9;
}

export const serialise = (game) => JSON.stringify(game);

export function load(text) {
  const game = JSON.parse(text);
  if (game?.version !== 1 || !Array.isArray(game.districts)) throw new Error("not a saved game");
  return game;
}
