// The game's panel: year, treasury, Science and score, the selected district's Build row, End turn, the last turn's
// report and the 2040 verdict. render(el, view) draws it from plain values; actions come back through view.on*.

import { CONFIG } from "./state.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const bn = (rm) => (Math.abs(rm) < 0.1e9 ? `RM ${Math.max(1, Math.round(rm / 1e6))} m` : `RM ${(rm / 1e9).toFixed(1)} bn`);
const money = (b) => `RM ${b.toFixed(1)} bn`;
const people = (n) => Math.round(n).toLocaleString("en-MY");
const pct = (x, digits = 1) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(digits)}%`;
const ICON = { park: "🏭", university: "🎓", defences: "🌊" };
const EFFECT = {
  park: `GDP growth +${CONFIG.buildings.park.gdpBonus * 100} points (less in big districts); tree cover −2%`,
  university: `Science +1 a year; GDP growth +${CONFIG.buildings.university.gdpBonus * 100} point after ${CONFIG.buildings.university.delay} years`,
  defences: "Halves this district's flood damage",
};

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
.game-hint { color: var(--ink-dim); font-style: italic; }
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

function district(v) {
  const d = v.district;
  if (!d) return v.game.over ? "" : `<div class="game-box game-hint">Click a district on the map to build there.</div>`;
  const rows = Object.entries(CONFIG.buildings).map(([type, spec]) => {
    const have = d.buildings.filter((b) => b.type === type).length;
    const pending = d.buildings.filter((b) => b.type === type && b.year === v.game.year).length;
    const check = v.canBuild(d.id, type);
    return `<div class="game-build">
      <span class="ic" aria-hidden="true">${ICON[type]}</span>
      <span class="nm"><b>${esc(spec.name)}</b> · ${have}/${CONFIG.maxPerBuilding}${pending ? ` (${pending} from next year)` : ""}
        <small>${esc(EFFECT[type])}</small></span>
      <button type="button" class="game-btn" data-build="${type}" ${check.ok ? "" : `disabled title="${esc(check.reason)}"`}
        aria-label="Build ${esc(spec.name)} in ${esc(d.name)} for ${money(spec.cost)}">${money(spec.cost)}</button>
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
  const online = r.online.length ? `<li>${r.online.length} new building${r.online.length > 1 ? "s" : ""} came online.</li>` : "";
  return `<div class="game-box game-report">
    <h3>${r.year} in review</h3>
    <ul>
      <li>GDP ${pct(r.gdpChange)}, GDP per resident ${pct(r.perResChange)}.</li>
      ${floods}
      ${r.repairs > 0 ? `<li>Repairs cost the treasury ${money(r.repairs)}.</li>` : ""}
      ${online}
      ${r.science ? `<li>Universities added ${r.science} Science.</li>` : ""}
      ${r.income != null ? `<li>Budget for ${r.year + 1}: ${money(r.income)}.</li>` : ""}
    </ul>
  </div>`;
}

function ending(v) {
  const s = v.score;
  return `<div class="game-box">
    <h3>2040: the verdict</h3>
    <div class="game-verdict">${esc(v.verdict)}</div>
    <div>Final score <b>${s.total.toFixed(0)}</b>: GDP per resident ×${s.gdpIndex.toFixed(2)}, Science ${v.game.science},
      fairness ${s.fairness.toFixed(2)}, flood losses −${s.floodPenalty.toFixed(1)}.</div>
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
    ${g.over ? ending(v) : `<button type="button" class="game-btn game-end" data-act="end">End ${g.year} ▸</button>`}
    ${district(v)}
    ${report(v)}
    <div class="game-foot">
      <span class="sp">Saved in this browser. A model built from DOSM data, not a forecast.</span>
      <button type="button" class="game-btn" data-act="new">${v.confirmNew ? "Start over?" : "New game"}</button>
    </div>
  </div>`;
}
