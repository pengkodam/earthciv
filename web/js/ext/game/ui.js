// The game's panel: year, treasury, Science and score, the selected district's Build row, End turn, the last turn's
// report and the 2040 verdict. render(el, view) draws it from plain values; actions come back through view.on*.

import { CONFIG, income } from "./state.js";
import { damping, expectedRepairs, parkGain, upkeepDue } from "./rules.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const bn = (rm) => (Math.abs(rm) < 0.1e9 ? `RM ${Math.max(1, Math.round(rm / 1e6))} m` : `RM ${(rm / 1e9).toFixed(1)} bn`);
const money = (b) => `RM ${b.toFixed(1)} bn`;
const people = (n) => Math.round(n).toLocaleString("en-MY");
const pct = (x, digits = 1) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(digits)}%`;
const ICON = { park: "🏭", university: "🎓", defences: "🌊" };
// Growth points, to one decimal (two when small, so a big district's bonus does not read as zero).
const points = (x) => {
  const p = x * 100;
  return `+${p.toFixed(p < 0.095 ? 2 : 1)} ${p > 0.95 && p < 1.05 ? "point" : "points"}`;
};

// What one more of `type` does in district `d`, from the same numbers the rules use: the growth bonus after this
// district's damping, and for defences what a flood year costs here now (rules.floodsFor, before this defence).
export function effect(type, d, game) {
  const { park, university, defences } = CONFIG.buildings;
  if (type === "park") {
    const cost = treeCost(d, game);
    // Both sides in final-score points, so a big growth rate in a small district doesn't read as a win over its forest.
    const sp = (x, sign) => (x < 0.005 ? "almost nothing" : `${sign}${x >= 0.05 ? x.toFixed(1) : x.toFixed(2)}`);
    return `GDP growth ${points(park.gdpBonus / damping(d.gdp))} a year here. Score by 2040: ${sp(parkGain(game, d), "about +")} `
      + `from growth, ${sp(cost, "−")} from tree cover (it clears 2% of the land here)`;
  }
  if (type === "university") {
    return `Science +${university.science} a year; GDP growth ${points(university.gdpBonus / damping(d.gdp))} here after `
      + `${university.delay} years`;
  }
  const f = game.floods[d.state];
  const peers = game.districts.filter((x) => x.state === d.state);
  const gdp = peers.reduce((a, x) => a + x.gdp, 0);
  const pop = peers.reduce((a, x) => a + x.pop, 0);
  const full = Math.min((gdp * f.damage * CONFIG.floodMultiplier * d.pop) / pop, d.gdp * CONFIG.floodMaxShare);
  const built = d.buildings.filter((b) => b.type === "defences").length;
  const now = full * Math.pow(defences.floodFactor, built);
  return `Halves flood damage here: ${f.name} floods in ${Math.round(f.chance * 100)}% of years, costing this district `
    + `about ${bn(now)} each time${built ? ` with ${built} defence${built > 1 ? "s" : ""}` : ""}`;
}

// Score points one more park in d would cost through tree cover (rules.score's tree penalty, from forestAt).
export function treeCost(d, game) {
  const n = d.buildings.filter((b) => b.type === "park").length;
  if (n >= CONFIG.maxPerBuilding || !(game.start.forest > 0)) return 0;
  return ((d.forestAt[n] - d.forestAt[n + 1]) / game.start.forest) * 100 * CONFIG.score.treeWeight;
}

export function injectCss() {
  if (document.getElementById("game-css")) return;
  const s = document.createElement("style");
  s.id = "game-css";
  s.textContent = `
.game { display: flex; flex-direction: column; gap: 12px; padding: 12px 14px 16px; font-size: 13px; line-height: 1.4; }
.game h2 { font-family: var(--serif); font-size: 19px; margin: 0; color: var(--gold-bright); font-weight: normal; }
.game h3 { font-family: var(--serif); font-size: 15px; margin: 0 0 6px; color: var(--gold-bright); font-weight: normal; }
.game-head { display: flex; align-items: baseline; gap: 8px; }
.game-head .sub { color: var(--ink-dim); flex: 1; }
.game-close { background: none; border: 0; cursor: pointer; color: var(--ink-dim); font-size: 15px; padding: 2px 4px; }
.game-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.game-stats div { background: rgba(0,0,0,.25); border: 1px solid rgba(201,164,92,.25); border-radius: 4px; padding: 6px 8px; }
.game-stats b { display: block; font-size: 15px; color: var(--ink); font-weight: 600; white-space: nowrap; }
.game-stats span { color: var(--ink-dim); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
.game-box { border-top: 1px solid rgba(201,164,92,.3); padding-top: 10px; }
.game-district .facts { color: var(--ink-dim); margin-bottom: 8px; }
.game-build { display: grid; grid-template-columns: 26px 1fr auto; gap: 4px 8px; align-items: center; padding: 6px 0;
  border-bottom: 1px solid rgba(255,255,255,.06); }
.game-build .ic { font-size: 18px; text-align: center; }
.game-build .nm b { font-weight: 600; }
.game-build .nm small { display: block; color: var(--ink-dim); font-size: 11.5px; }
.game-build .bt { display: flex; gap: 4px; }
.game-btn { background: var(--panel-2); border: 1px solid var(--line); color: var(--ink); border-radius: 4px; padding: 5px 10px;
  cursor: pointer; white-space: nowrap; }
.game-btn:hover:not(:disabled) { border-color: var(--gold-bright); color: var(--gold-bright); }
.game-btn:disabled { opacity: .45; cursor: not-allowed; }
.game-end { width: 100%; padding: 9px; font-size: 15px; font-family: var(--serif); background: #3b2e14; border-color: var(--gold); }
.game-report ul { margin: 4px 0 0; padding-left: 18px; }
.game-report li { margin: 2px 0; }
.game-verdict { font-family: var(--serif); font-size: 18px; color: var(--gold-bright); margin: 4px 0; }
.game-foot { display: flex; gap: 8px; align-items: center; color: var(--ink-dim); font-size: 11.5px; }
.game-foot .sp { flex: 1; }
.game-carry { margin: 4px 0 0; font-size: 11.5px; }
.game-carry.warn { color: var(--gold-bright); }
.game-hint { color: var(--ink-dim); font-style: italic; }
.game .muted { color: var(--ink-dim); font-size: 11.5px; }
.game-lenses { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
.game-lenses span { color: var(--ink-dim); font-size: 11.5px; margin-right: 2px; }
.game-lenses .game-btn { padding: 3px 8px; font-size: 12px; }
.game-btn.on { border-color: var(--gold-bright); color: var(--gold-bright); background: #3b2e14; }
.game-ending p { margin: 6px 0; }
.game-ending table { width: 100%; border-collapse: collapse; margin: 6px 0; }
.game-ending th, .game-ending td { padding: 4px 6px; text-align: right; border-bottom: 1px solid rgba(255,255,255,.07); }
.game-ending th:first-child { text-align: left; font-weight: normal; color: var(--ink-dim); }
.game-ending thead th { color: var(--ink-dim); font-weight: normal; font-size: 11.5px; }
.game-ending td.up { color: #9fe3a0; }
.game-ending td.down { color: #f0a08a; }
`;
  document.head.appendChild(s);
}

function stats(v) {
  const g = v.game;
  return `<div class="game-stats">
    <div><span>Treasury</span><b>${money(g.treasury)}</b></div>
    <div><span>Science</span><b>${g.science}</b></div>
    <div><span>Score</span><b>${v.score.total.toFixed(0)}</b></div>
  </div>`;
}

// Under End turn: how much may carry into next year. Repairs aren't known until the year ends, so this states the cap
// and what is over it now, not the exact amount that will lapse.
export function carryNote(g) {
  if (g.over) return "";
  const upkeep = upkeepDue(g);
  const bill = expectedRepairs(g);
  const kept = g.treasury - upkeep; // what is left for repairs at year end
  const last = g.year >= CONFIG.endYear;
  const cap = CONFIG.carryOver * income(g);
  // Money over the cap lapses only after repairs, so warn just about what would lapse even in a bad flood year.
  const lapse = last ? 0 : kept - bill.bad - cap;
  const short = kept < bill.likely;
  const warn = lapse > 0 || short;
  return `<p class="game-carry ${warn ? "warn" : "muted"}">At year end ${upkeep > 0 ? `upkeep of ${money(upkeep)} is paid, then ` : ""}flood
    repairs come out of what you kept: likely ${money(bill.likely)}, ${money(bill.bad)} if every state floods. Repairs win
    back lost GDP.${short ? ` You have ${money(Math.max(0, kept))} for them.` : ""}${last ? "" : ` Up to ${money(cap)} carries
    into ${g.year + 1}; the rest lapses.`}${lapse > 0 ? ` At least ${money(lapse)} will lapse: spend it.` : ""}</p>`;
}

// The year's repairs, paid from what was kept back: in full, in part, or not at all.
export function repairsLine(r) {
  if (!(r.repairsNeeded > 0)) return "";
  const won = `winning back ${bn(r.restored)} of lost GDP`;
  if (r.repairs >= r.repairsNeeded - 1e-9) return `<li>Repairs paid in full (${money(r.repairs)}), ${won}.</li>`;
  if (r.repairs > 0) return `<li>Repairs: paid ${money(r.repairs)} of the ${money(r.repairsNeeded)} needed, ${won}.</li>`;
  return `<li>No money left for repairs: ${money(r.repairsNeeded)} went unpaid and the flood damage stays.</li>`;
}

// How many of `type` one click may build in district d: what the cap still allows and the treasury can pay for.
export function fillCount(game, d, type) {
  const spec = CONFIG.buildings[type];
  const room = CONFIG.maxPerBuilding - d.buildings.filter((b) => b.type === type).length;
  return Math.max(0, Math.min(room, Math.floor(game.treasury / spec.cost)));
}

function district(v) {
  const d = v.district;
  if (!d) return v.game.over ? "" : `<div class="game-box game-hint">Click a district on the map to build there.</div>`;
  const rows = Object.entries(CONFIG.buildings).map(([type, spec]) => {
    const have = d.buildings.filter((b) => b.type === type).length;
    const pending = d.buildings.filter((b) => b.type === type && b.year === v.game.year).length;
    const check = v.canBuild(d.id, type);
    const n = fillCount(v.game, d, type);
    // One click builds as many as this district may still take and the treasury can pay for.
    const fill = check.ok && n >= 2
      ? `<button type="button" class="game-btn" data-build="${type}" data-n="${n}"
        aria-label="Build ${n} × ${esc(spec.name)} in ${esc(d.name)} for ${money(n * spec.cost)}"
        title="Build ${n} for ${money(n * spec.cost)}">×${n}</button>`
      : "";
    return `<div class="game-build">
      <span class="ic" aria-hidden="true">${ICON[type]}</span>
      <span class="nm"><b>${esc(spec.name)}</b> · ${have}/${CONFIG.maxPerBuilding}${pending ? ` (${pending} from next year)` : ""}
        · ${money(spec.cost * CONFIG.upkeep)} a year to run
        <small>${esc(effect(type, d, v.game))}</small></span>
      <span class="bt"><button type="button" class="game-btn" data-build="${type}" ${check.ok ? "" : `disabled title="${esc(check.reason)}"`}
        aria-label="Build ${esc(spec.name)} in ${esc(d.name)} for ${money(spec.cost)}">${money(spec.cost)}</button>${fill}</span>
    </div>`;
  }).join("");
  return `<div class="game-box game-district">
    <h3>${esc(d.name)}</h3>
    <div class="facts">${esc(v.stateName(d.state))} · ${people(d.pop)} residents · GDP ${bn(d.gdp)} ·
      RM ${people(d.gdp / d.pop)} per resident</div>
    ${v.game.over ? "" : rows}
  </div>`;
}

function report(v) {
  const r = v.report;
  if (!r) return "";
  const floods = r.floods.length
    ? r.floods.map((f) => `<li>🌊 Floods in ${esc(f.name)}: ${bn(f.loss)} lost${
      f.districts.some((x) => x.saved > 0) ? `, defences saved ${bn(f.districts.reduce((a, x) => a + x.saved, 0))}` : ""}</li>`).join("")
    : "<li>No major floods.</li>";
  const shaded = r.floods.length ? `<li class="muted">Flooded districts are shaded blue on the map.</li>` : "";
  const online = r.online.length ? `<li>${r.online.length} new building${r.online.length > 1 ? "s" : ""} came online.</li>` : "";
  return `<div class="game-box game-report">
    <h3>${r.year} in review</h3>
    <ul>
      <li>GDP ${pct(r.gdpChange)}, GDP per resident ${pct(r.perResChange)}.</li>
      ${floods}
      ${shaded}
      ${repairsLine(r)}
      ${r.upkeep > 0 ? `<li>Upkeep of buildings cost ${money(r.upkeep)}.</li>` : ""}
      ${r.lapsed > 0 ? `<li>${money(r.lapsed)} left unspent lapsed back to the Finance Ministry.</li>` : ""}
      ${online}
      ${r.science ? `<li>Universities added ${r.science} Science.</li>` : ""}
      ${r.income != null ? `<li>Budget for ${r.year + 1}: ${money(r.income)}.</li>` : ""}
    </ul>
  </div>`;
}

function ending(v) {
  const s = v.score, b = v.base;
  const row = (label, you, base, fmt, better = 1) => {
    const d = (you - base) * better;
    const cls = fmt(you) === fmt(base) ? "" : d > 0 ? "up" : "down";
    return `<tr><th>${label}</th><td class="${cls}">${fmt(you)}</td><td>${fmt(base)}</td></tr>`;
  };
  const x = (n) => `×${n.toFixed(2)}`;
  return `<div class="game-box game-ending">
    <h3>2040: the verdict</h3>
    <div class="game-verdict">${esc(v.verdict)}</div>
    <p>${v.game.built} building${v.game.built === 1 ? "" : "s"} paid for. Compared with the same fifteen years
      (the same floods) with nothing built:</p>
    <table>
      <thead><tr><th></th><th>You</th><th>Nothing built</th></tr></thead>
      <tbody>
        ${row("GDP per resident", s.gdpIndex, b.gdpIndex, x)}
        ${row("Science", v.game.science, v.baseScience, (n) => n.toFixed(0))}
        ${row("Fairness", s.fairness, b.fairness, (n) => n.toFixed(2))}
        ${row("Flood losses", s.floodPenalty, b.floodPenalty, (n) => `−${n.toFixed(1)}`, -1)}
        ${row("Tree cover cleared", s.treePenalty, b.treePenalty, (n) => `−${n.toFixed(1)}`, -1)}
        ${row("<b>Score</b>", s.total, b.total, (n) => `<b>${n.toFixed(0)}</b>`)}
      </tbody>
    </table>
    <p class="muted">GDP per resident is against 2026. Fairness is how the five poorest states' GDP per resident grew,
      against the nation's (above 1: they caught up). Floods and cleared tree cover are points off the score.</p>
  </div>`;
}

function lenses(v) {
  return `<div class="game-lenses" role="group" aria-label="Colour the map by">
    <span>Map:</span>
    ${v.lenses.map((l) => `<button type="button" class="game-btn${l.id === v.lensId ? " on" : ""}" data-lens="${l.id}"
      aria-pressed="${l.id === v.lensId}">${esc(l.name)}</button>`).join("")}
  </div>`;
}

export function render(el, v) {
  const g = v.game;
  const turn = g.year - CONFIG.startYear + 1;
  const turns = CONFIG.endYear - CONFIG.startYear + 1;
  el.innerHTML = `<div class="game">
    <div class="game-head">
      <h2>${g.over ? "Game over" : g.year}</h2>
      <span class="sub">${g.over ? `${turns} years governed` : `Year ${turn} of ${turns}`}</span>
      <button type="button" class="game-close" data-act="close" aria-label="Leave the game (Esc); it is saved" title="Leave (saved)">✕</button>
    </div>
    ${stats(v)}
    ${g.over ? ending(v) : `<button type="button" class="game-btn game-end" data-act="end">End ${g.year} ▸</button>
      ${carryNote(g)}`}
    ${lenses(v)}
    ${district(v)}
    ${report(v)}
    <div class="game-foot">
      <span class="sp">Saved in this browser. A model built from DOSM data, not a forecast; flood damage is ${CONFIG.floodMultiplier}× DOSM's recorded losses.</span>
      <button type="button" class="game-btn" data-act="new">${v.confirmNew ? "Start over?" : "New game"}</button>
    </div>
  </div>`;
}
