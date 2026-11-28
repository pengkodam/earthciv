// The game slice (GAME.md): a Play button that opens game mode, a docked panel to build and end turns, and map clicks
// that pick a district. URL hash: #game=1 opens it. It installs only where the edition has what the rules read: flood
// losses by state (disasters.json `floods.states`, today only Malaysia's) and districts.

import { declares } from "../../app/edition.js";
import { createSession } from "./session.js";
import { injectCss, render } from "./ui.js";

export async function install(app) {
  if (!declares("disasters") || !declares("counties")) return;
  if (!(await app.loadData("disasters").catch(() => null))?.floods?.states) return;
  injectCss();

  let session = null;
  let selected = null; // game district id
  let report = null;
  let confirmNew = false;
  let dock = null;
  let cellsOf = null; // game district id -> Set of cells

  async function ready() {
    if (session) return session;
    const [counties, disasters] = await Promise.all([app.loadCounties(), app.loadData("disasters")]);
    let storage = null;
    try { storage = window.localStorage; } catch { /* storage blocked: play without saving */ }
    session = createSession({
      data: { counties, disasters, states: app.data.states, lenses: app.data.lenses },
      storage,
    });
    if (!session.resume()) session.start();
    return session;
  }

  // Which game district a hex belongs to (Putrajaya's hexes belong to "Kuala Lumpur & Putrajaya").
  function districtAt(cell) {
    const raw = app.w.raw;
    const k = cell >= 0 ? raw.county[cell] : -1;
    if (k == null || k < 0) return null;
    const geoid = raw.counties[k]?.geoid;
    return session.game.districts.find((d) => d.geoids.includes(geoid))?.id ?? null;
  }

  function districtCells(id) {
    if (!cellsOf) {
      cellsOf = new Map();
      const raw = app.w.raw;
      const byGeoid = new Map(session.game.districts.flatMap((d) => d.geoids.map((g) => [g, d.id])));
      for (let i = 0; i < raw.county.length; i++) {
        const k = raw.county[i];
        if (k == null || k < 0) continue;
        const id = byGeoid.get(raw.counties[k]?.geoid);
        if (!id) continue;
        if (!cellsOf.has(id)) cellsOf.set(id, new Set());
        cellsOf.get(id).add(i);
      }
    }
    return cellsOf.get(id) || new Set();
  }

  function select(id) {
    selected = id;
    app.setHighlight(id ? { cells: districtCells(id), color: "#ffe08a" } : null);
    draw();
  }

  const stateNames = Object.fromEntries((app.data.states || []).map((s) => [s.abbr, s.name]));
  stateNames.KUL = "Kuala Lumpur & Putrajaya";

  function draw() {
    if (!dock || !session?.game) return;
    const game = session.game;
    render(dock, {
      game,
      district: game.districts.find((d) => d.id === selected) || null,
      report,
      score: session.score(),
      verdict: session.verdict(),
      canBuild: session.canBuild,
      stateName: (abbr) => stateNames[abbr] || abbr,
      confirmNew,
    });
  }

  function onClick(e) {
    const b = e.target.closest("button");
    if (!b || !session) return;
    if (b.dataset.act !== "new") confirmNew = false;
    if (b.dataset.build) {
      const r = session.build(selected, b.dataset.build);
      if (!r.ok) app.ui.toast?.(r.reason);
    } else if (b.dataset.act === "end") {
      report = session.endTurn();
    } else if (b.dataset.act === "close") {
      app.setMode(null);
      return;
    } else if (b.dataset.act === "new") {
      if (!confirmNew) {
        confirmNew = true;
      } else {
        confirmNew = false;
        session.clear();
        session.start();
        report = null;
        cellsOf = null;
        select(null);
      }
    }
    draw();
  }

  const btn = app.ui.addTopButton({
    id: "btn-game", icon: "🎮", label: "Play", title: "Play: govern Malaysia from 2026 to 2040",
    onClick: () => (app.mode === "game" ? app.setMode(null) : app.setMode("game")),
  });
  btn?.setAttribute("aria-pressed", "false");
  app.on("mode", ({ name }) => btn?.setAttribute("aria-pressed", String(name === "game")));

  app.registerMode("game", {
    async enter() {
      dock = app.ui.dock("right", { width: 360, label: "Game" });
      dock.innerHTML = `<div class="game"><p class="game-hint">Loading the game…</p></div>`;
      dock.addEventListener("click", onClick);
      try {
        await ready();
      } catch (err) {
        console.error("game failed to start", err);
        dock.innerHTML = `<div class="game"><p>The game could not start: ${String(err.message || err)}</p></div>`;
        return;
      }
      if (app.mode !== "game") return; // left while loading
      draw();
    },
    exit() {
      dock?.removeEventListener("click", onClick);
      dock = null;
      app.setHighlight(null);
      app.ui.undock("right");
    },
  });

  app.on("mapclick", (ev) => {
    if (app.mode !== "game" || !session?.game) return false;
    const id = districtAt(ev.cell);
    select(id);
    return true;
  });

  app.hash.register("game", {
    get: () => (app.mode === "game" ? "1" : null),
    set(v) {
      if (v && app.mode !== "game") app.setMode("game");
      else if (!v && app.mode === "game") app.setMode(null);
    },
  });

  app.game = { get session() { return session; }, select };
}
