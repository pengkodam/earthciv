// Plays many games with simple strategies, for balancing the game slice (GAME.md, day 5).
//   node scripts/simulate.mjs [--games 1000] [--seed 1]
// For each seed every strategy plays the same game (same floods), so their scores compare fairly.

import { readFileSync } from "node:fs";
import { newGame, CONFIG } from "../web/js/ext/game/state.js";
import { build, endTurn, score, verdict } from "../web/js/ext/game/rules.js";

const arg = (name, fallback) => {
  const k = process.argv.indexOf(`--${name}`);
  return k > 0 ? Number(process.argv[k + 1]) : fallback;
};
const GAMES = arg("games", 1000);
const FIRST_SEED = arg("seed", 1);
// A game counts as hurt by floods when they cost it at least this many score points.
const HURT = arg("hurt", 2);

const read = (f) => JSON.parse(readFileSync(new URL(`../web/data/my/${f}.json`, import.meta.url), "utf8"));
const DATA = Object.fromEntries(["counties", "states", "lenses", "disasters"].map((f) => [f, read(f)]));

// Spends the whole treasury, walking the districts in order from where it stopped last turn and building the next type
// from `types` that fits. Smallest GDP first, since a building's bonus is damped by district size.
function spender(types) {
  return (game, memo) => {
    const ids = memo.ids ||= [...game.districts].sort((a, b) => a.gdp - b.gdp).map((d) => d.id);
    memo.at ||= 0;
    memo.type ||= 0;
    let misses = 0;
    while (misses < ids.length * types.length) {
      const type = types[memo.type % types.length];
      const r = build(game, ids[memo.at % ids.length], type);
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

const STRATEGIES = {
  nothing: (game) => game,
  parks: spender(["park"]),
  universities: spender(["university"]),
  spread: spender(["park", "university", "defences"]),
};

function play(seed, strategy) {
  let game = newGame(DATA, seed);
  const memo = {};
  while (!game.over) game = endTurn(strategy(game, memo)).game;
  return { score: score(game), verdict: verdict(game), built: game.built };
}

const names = Object.keys(STRATEGIES);
const stats = Object.fromEntries(names.map((n) => [n, { totals: [], wins: 0, hurt: 0, built: 0, verdicts: {} }]));
const t0 = performance.now();
for (let seed = FIRST_SEED; seed < FIRST_SEED + GAMES; seed++) {
  let best = null;
  for (const n of names) {
    const r = play(seed, STRATEGIES[n]);
    const s = stats[n];
    s.totals.push(r.score.total);
    s.built += r.built;
    if (r.score.floodPenalty >= HURT) s.hurt++;
    s.verdicts[r.verdict] = (s.verdicts[r.verdict] || 0) + 1;
    if (!best || r.score.total > best.total) best = { n, total: r.score.total };
  }
  stats[best.n].wins++;
}
const ms = performance.now() - t0;

const pct = (x) => `${(100 * x).toFixed(0)}%`;
const fmt = (x) => x.toFixed(1);
console.log(`${GAMES} seeds x ${names.length} strategies, ${CONFIG.endYear - CONFIG.startYear + 1} turns each: `
  + `${(ms / 1000).toFixed(1)} s (${(ms / (GAMES * names.length)).toFixed(1)} ms a game)\n`);
console.log("strategy       mean    min    max   wins  floods hurt  buildings  most common verdict");
for (const n of names) {
  const s = stats[n];
  const sorted = [...s.totals].sort((a, b) => a - b);
  const mean = s.totals.reduce((a, b) => a + b, 0) / GAMES;
  const [topVerdict] = Object.entries(s.verdicts).sort((a, b) => b[1] - a[1])[0];
  console.log(`${n.padEnd(13)}${fmt(mean).padStart(6)}${fmt(sorted[0]).padStart(7)}${fmt(sorted.at(-1)).padStart(7)}`
    + `${pct(s.wins / GAMES).padStart(7)}${pct(s.hurt / GAMES).padStart(13)}${String(Math.round(s.built / GAMES)).padStart(11)}`
    + `  ${topVerdict}`);
}

// GAME.md's day 5 targets.
const winner = Math.max(...names.map((n) => stats[n].wins)) / GAMES;
const means = Object.fromEntries(names.map((n) => [n, stats[n].totals.reduce((a, b) => a + b, 0) / GAMES]));
const hurt = stats.spread.hurt / GAMES;
console.log("\nday 5 targets:");
console.log(`  no strategy wins more than 60% of seeds: ${winner <= 0.6 ? "yes" : "no"} (best ${pct(winner)})`);
console.log(`  doing nothing scores lowest: ${names.every((n) => n === "nothing" || means[n] > means.nothing) ? "yes" : "no"}`);
console.log(`  floods hurt about a third of games (spread): ${hurt > 0.2 && hurt < 0.45 ? "yes" : "no"} (${pct(hurt)})`);
