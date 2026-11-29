// Plays many games with simple strategies, for balancing the game slice (GAME.md, day 5).
//   node scripts/simulate.mjs [--games 1000] [--seed 1] [--set score.scienceRef=300 --set floodMultiplier=4 ...]
// For each seed every strategy plays the same game (same floods), so their scores compare fairly.

import { readFileSync } from "node:fs";
import { newGame, income, CONFIG } from "../web/js/ext/game/state.js";
import { build, endTurn, expectedRepairs, parkGain, score, upkeepDue, verdict } from "../web/js/ext/game/rules.js";

const arg = (name, fallback) => {
  const k = process.argv.indexOf(`--${name}`);
  return k > 0 ? Number(process.argv[k + 1]) : fallback;
};
const GAMES = arg("games", 1000);
const FIRST_SEED = arg("seed", 1);
// A game counts as hurt by floods when they cost it at least this share of its score.
const HURT = arg("hurt", 0.03);
// --set path=value overrides a CONFIG number for this run, for trying a balance change before writing it down.
process.argv.forEach((a, k) => {
  if (a !== "--set") return;
  const [path, value] = process.argv[k + 1].split("=");
  const keys = path.split(".");
  const obj = keys.slice(0, -1).reduce((o, key) => o[key], CONFIG);
  if (typeof obj[keys.at(-1)] !== "number") throw new Error(`--set ${path}: not a number in CONFIG`);
  obj[keys.at(-1)] = Number(value);
});

const read = (f) => JSON.parse(readFileSync(new URL(`../web/data/my/${f}.json`, import.meta.url), "utf8"));
const DATA = Object.fromEntries(["counties", "states", "lenses", "disasters", "world"].map((f) => [f, read(f)]));

// Spends the whole treasury, walking the districts in `order` from where it stopped last turn and building the next
// type from `types` that fits.
const richest = (a, b) => b.gdp - a.gdp;
const poorest = (a, b) => a.gdp / a.pop - b.gdp / b.pop;
const floodiest = (game) => (a, b) => game.floods[b.state].chance * game.floods[b.state].damage * b.pop / b.gdp
  - game.floods[a.state].chance * game.floods[a.state].damage * a.pop / a.gdp || richest(a, b);
function spender(types, order = richest, ok = () => true) {
  return (game, memo) => {
    const sort = typeof order === "function" && order.length === 1 ? order(game) : order;
    const ids = memo.ids ||= [...game.districts].sort(sort).map((d) => d.id);
    memo.at ||= 0;
    memo.type ||= 0;
    let misses = 0;
    while (misses < ids.length * types.length) {
      const type = types[memo.type % types.length];
      const id = ids[memo.at % ids.length];
      const r = ok(game, id, type) ? build(game, id, type) : { error: "skipped" };
      if (r.error === "not enough money") break;
      if (r.error) {
        misses++;
        memo.at++;
        continue;
      }
      game = r.game;
      misses = 0;
      memo.type++;
      if (memo.type % types.length === 0) memo.at++;
    }
    return game;
  };
}

// What one more park costs in score through lost tree cover (its growth gain is rules.parkGain).
const parkTreeCost = (game, d) => {
  const n = d.buildings.filter((b) => b.type === "park").length; // the next park is the (n+1)th, online or not
  return n >= CONFIG.maxPerBuilding ? 0 : ((d.forestAt[n] - d.forestAt[n + 1]) / game.start.forest) * 100 * CONFIG.score.treeWeight;
};
const byId = (game, id) => game.districts.find((d) => d.id === id);
const forestAware = (game, id, type) => type !== "park" || parkGain(game, byId(game, id)) > parkTreeCost(game, byId(game, id));
// Keeps next year's running costs under half the budget, so later years still have money to build with.
const lean = (game) => upkeepDue({ ...game, year: game.year + 1 }) < 0.5 * income(game);
const forested = (a, b) => b.forestAt[0] - a.forestAt[0];
// The same strategy, but it keeps back this year's upkeep plus a repair reserve (rules.expectedRepairs, as the panel
// shows it) by hiding that money from the spender. Paired with its spend-all twin by seed below.
const reserve = (strategy, size) => (game, memo) => {
  const want = upkeepDue(game) + expectedRepairs(game)[size];
  const keep = Math.max(0, Math.min(game.treasury, want));
  const g = strategy({ ...game, treasury: game.treasury - keep }, memo);
  return { ...g, treasury: g.treasury + keep };
};

// GAME.md's four, plus two that test the fairness and flood trade-offs.
const STRATEGIES = {
  nothing: (game) => game,
  parks: spender(["park"]), // in the biggest economies, where a park adds most GDP
  universities: spender(["university"]),
  spread: spender(["park", "university", "defences"]),
  poorFirst: spender(["park", "university"], poorest),
  defences: spender(["defences", "park"], floodiest),
  // Mixes, park : university : defences.
  mix211: spender(["park", "park", "university", "defences"]),
  mix121: spender(["park", "university", "university", "defences"]),
  mix112: spender(["park", "university", "defences", "defences"]),
  mix211poor: spender(["park", "park", "university", "defences"], poorest),
  // Upkeep and trees (GAME.md): build everything regardless; skip parks that clear more trees than they earn; hold
  // running costs down; and the worst case, parks cut into the most forested districts.
  allOut: spender(["park", "university", "defences"], poorest),
  forestAware: spender(["park", "university", "defences"], poorest, forestAware),
  leanAware: spender(["park", "university", "defences"], poorest, (g, id, t) => lean(g) && forestAware(g, id, t)),
  forestParks: spender(["park"], forested),
  // Holding money back for flood repairs (GAME.md): the likely bill, and the bill if every state floods.
  forestAwareLikely: reserve(spender(["park", "university", "defences"], poorest, forestAware), "likely"),
  forestAwareBad: reserve(spender(["park", "university", "defences"], poorest, forestAware), "bad"),
  mix121Likely: reserve(spender(["park", "university", "university", "defences"]), "likely"),
};
const TWINS = [["forestAwareLikely", "forestAware"], ["forestAwareBad", "forestAware"], ["mix121Likely", "mix121"]];
const SPEND_ALL = ["parks", "universities", "spread", "poorFirst", "defences", "mix211", "mix121", "mix112", "mix211poor",
  "allOut", "forestAware", "forestParks"];
const SINGLE = ["parks", "universities"];
const MIXES = ["spread", "poorFirst", "mix211", "mix121", "mix112", "mix211poor", "allOut", "forestAware", "leanAware",
  "forestAwareLikely", "forestAwareBad", "mix121Likely"];

function finish(seed, strategy) {
  let game = newGame(DATA, seed);
  const memo = {};
  while (!game.over) game = endTurn(strategy(game, memo)).game;
  return game;
}
function play(seed, strategy, base) {
  const game = finish(seed, strategy);
  return { score: score(game), verdict: verdict(game, base), built: game.built };
}

const names = Object.keys(STRATEGIES);
const stats = Object.fromEntries(names.map((n) => [n, { totals: [], penalties: [], trees: 0, wins: 0, hurt: 0, built: 0, verdicts: {} }]));
const t0 = performance.now();
for (let seed = FIRST_SEED; seed < FIRST_SEED + GAMES; seed++) {
  let best = null;
  const base = finish(seed, STRATEGIES.nothing);
  for (const n of names) {
    const r = play(seed, STRATEGIES[n], base);
    const s = stats[n];
    s.totals.push(r.score.total);
    s.penalties.push(r.score.floodPenalty);
    s.trees += r.score.treePenalty;
    s.built += r.built;
    if (r.score.floodPenalty >= HURT * r.score.total) s.hurt++;
    s.verdicts[r.verdict] = (s.verdicts[r.verdict] || 0) + 1;
    if (!best || r.score.total > best.total) best = { n, total: r.score.total };
  }
  stats[best.n].wins++;
  if (best.n) {
    let b2 = null;
    for (const n of names) if (!TWINS.some(([t]) => t === n) && (!b2 || stats[n].totals.at(-1) > b2.total)) b2 = { n, total: stats[n].totals.at(-1) };
    (stats[b2.n].winsNoTwins = (stats[b2.n].winsNoTwins || 0) + 1);
  }
}
const ms = performance.now() - t0;

const pct = (x) => `${(100 * x).toFixed(0)}%`;
const fmt = (x) => x.toFixed(1);
console.log(`${GAMES} seeds x ${names.length} strategies, ${CONFIG.endYear - CONFIG.startYear + 1} turns each: `
  + `${(ms / 1000).toFixed(1)} s (${(ms / (GAMES * names.length)).toFixed(1)} ms a game)\n`);
console.log("strategy        mean    min    max   wins  floods hurt  buildings  trees  most common verdict");
for (const n of names) {
  const s = stats[n];
  const sorted = [...s.totals].sort((a, b) => a - b);
  const mean = s.totals.reduce((a, b) => a + b, 0) / GAMES;
  const [topVerdict] = Object.entries(s.verdicts).sort((a, b) => b[1] - a[1])[0];
  console.log(`${n.padEnd(14)}${fmt(mean).padStart(6)}${fmt(sorted[0]).padStart(7)}${fmt(sorted.at(-1)).padStart(7)}`
    + `${pct(s.wins / GAMES).padStart(7)}${pct(s.hurt / GAMES).padStart(13)}${String(Math.round(s.built / GAMES)).padStart(11)}`
    + `${fmt(-s.trees / GAMES).padStart(7)}  ${topVerdict}`);
}

// GAME.md's day 5 targets.
const winner = Math.max(...names.map((n) => stats[n].wins)) / GAMES;
const means = Object.fromEntries(names.map((n) => [n, stats[n].totals.reduce((a, b) => a + b, 0) / GAMES]));
const hurt = stats.nothing.hurt / GAMES;
const bestName = names.reduce((a, b) => (means[b] > means[a] ? b : a));
console.log("\nday 5 targets:");
console.log(`  no strategy wins more than 60% of seeds: ${winner <= 0.6 ? "yes" : "no"} (best ${pct(winner)})`);
console.log(`    (without the reserve twins, which copy a strategy and keep money back: best `
  + `${pct(Math.max(...names.map((n) => stats[n].winsNoTwins || 0)) / GAMES)})`);
console.log(`  doing nothing scores lowest: ${names.every((n) => n === "nothing" || means[n] > means.nothing) ? "yes" : "no"}`);
console.log(`  floods hurt about a third of games (nothing built; floods cost >= ${pct(HURT)} of the score): `
  + `${hurt > 0.2 && hurt < 0.45 ? "yes" : "no"} (${pct(hurt)})`);
{
  // What the flood line was for: floods should matter, and luck should move a game, without deciding it.
  const n = stats.nothing.totals, sorted = [...n].sort((a, b) => a - b);
  const p10 = sorted[Math.floor(GAMES * 0.1)], p90 = sorted[Math.floor(GAMES * 0.9)];
  const share = stats.nothing.penalties.reduce((a, b) => a + b, 0) / n.reduce((a, b) => a + b, 0);
  console.log(`  floods take 5-15% of the score (nothing built): ${share >= 0.05 && share <= 0.15 ? "yes" : "no"} (${pct(share)})`);
  console.log(`  flood luck moves a game 3-12 points (p10-p90, nothing built): ${p90 - p10 >= 3 && p90 - p10 <= 12 ? "yes" : "no"} `
    + `(${fmt(p90 - p10)})`);
}
console.log("balance (the question behind the 60% line: is one choice always right?):");
console.log(`  the best strategy is a mix: ${MIXES.includes(bestName) ? "yes" : "no"} (${bestName}, ${fmt(means[bestName])})`);
for (const n of SINGLE) {
  console.log(`  ${n} within 15% of the best: ${means[n] >= 0.85 * means[bestName] ? "yes" : "no"} `
    + `(${pct(means[n] / means[bestName])} of it)`);
}
console.log("upkeep and trees (is spending everything still always right?):");
console.log(`  forestAware beats allOut: ${means.forestAware > means.allOut ? "yes" : "no"} (${fmt(means.forestAware)} vs ${fmt(means.allOut)})`);
console.log(`  allOut is not the best strategy: ${bestName !== "allOut" ? "yes" : "no"} (best ${bestName})`);
const losers = names.filter((n) => n !== "nothing" && means[n] < means.nothing);
console.log(`  some strategy scores below doing nothing: ${losers.length ? "yes" : "no"} (${losers.join(", ") || "none"})`);
console.log("holding money back (paired by seed: same floods):");
for (const [a, b] of TWINS) {
  const ta = stats[a].totals, tb = stats[b].totals;
  const diff = ta.reduce((x, v, i) => x + v - tb[i], 0) / GAMES;
  const won = ta.filter((v, i) => v > tb[i]).length / GAMES;
  console.log(`  ${a} vs ${b}: ${diff >= 0 ? "+" : ""}${fmt(diff)} points, wins ${pct(won)} of seeds`);
}
// Not a target (dropped 2026-11-29): unused reserve carries over, so a bigger one only delays building a little.
console.log(`  (bad-year reserve ${fmt(means.forestAwareBad)} vs likely ${fmt(means.forestAwareLikely)}: how big barely matters)`);
console.log(`  no spend-all strategy tops the table: ${SPEND_ALL.includes(bestName) ? "no" : "yes"} (best ${bestName})`);
