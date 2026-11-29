// The game slice (GAME.md): a Play button that opens game mode, a docked panel to build and end turns, and map clicks
// that pick a district. URL hash: #game=1 opens it. It installs only where the edition has what the rules read: flood
// losses by state (disasters.json `floods.states`, today only Malaysia's) and districts.

import { declares } from "../../app/edition.js";
import { blockedBy, placeBadges } from "./badges.js";
import { createSession } from "./session.js";
import { score as scoreOf } from "./rules.js";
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
  let countiesDoc = null;

  async function ready() {
    if (session) return session;
    const [counties, disasters] = await Promise.all([app.loadCounties(), app.loadData("disasters")]);
    countiesDoc = counties;
    let storage = null;
    try { storage = window.localStorage; } catch { /* storage blocked: play without saving */ }
    session = createSession({
      data: { counties, disasters, states: app.data.states, lenses: app.data.lenses, world: app.w.raw },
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

  // --- map: flooded districts (world space) and building badges (screen space) -------------------------------------
  let floodPath = null; // Path2D of the last turn's flooded districts' hexes
  function setFloods(rep) {
    floodPath = null;
    const hit = (rep?.floods || []).flatMap((f) => f.districts.filter((x) => x.loss > 0).map((x) => x.id));
    if (!hit.length) return;
    const grid = app.w.grid;
    const p = new Path2D();
    for (const id of hit) {
      for (const i of districtCells(id)) {
        const x = grid.cx(i), y = grid.cy(i);
        p.moveTo(x + grid.corners[0][0], y + grid.corners[0][1]);
        for (let k = 1; k < 6; k++) p.lineTo(x + grid.corners[k][0], y + grid.corners[k][1]);
        p.closePath();
      }
    }
    floodPath = p;
  }

  let anchors = null; // game district id -> the hex its badge sits on
  function anchorOf(id) {
    if (!anchors) {
      anchors = new Map();
      const cols = countiesDoc.columns;
      const [g, c] = [cols.indexOf("geoid"), cols.indexOf("cell")];
      const cellByGeoid = new Map(countiesDoc.rows.map((r) => [r[g], r[c]]));
      for (const d of session.game.districts) {
        let cell = d.geoids.map((x) => cellByGeoid.get(x)).find((x) => x != null);
        if (cell == null) cell = districtCells(d.id).values().next().value; // a district without a centre hex
        if (cell != null) anchors.set(d.id, cell);
      }
    }
    return anchors.get(id);
  }

  const BADGE = { park: "🏭", university: "🎓", defences: "🌊" };
  const PIP = { w: 9, h: 9 }; // the dot drawn instead of a badge that fits nowhere
  app.registerOverlay({
    id: "game-floods", z: 20, space: "world",
    draw(ctx) {
      if (app.mode !== "game" || !floodPath) return;
      ctx.fillStyle = "rgba(40, 130, 255, 0.55)";
      ctx.fill(floodPath);
    },
  });
  app.registerOverlay({
    id: "game-buildings", z: 120, space: "screen",
    // Drawn after the city banners (z >= 100), so app.hitCity already knows where this frame's banners are.
    draw(ctx, cam) {
      if (app.mode !== "game" || !session?.game) return;
      const grid = app.w.grid;
      ctx.font = "12px system-ui, sans-serif";
      ctx.textBaseline = "middle";
      const items = [];
      for (const d of session.game.districts) {
        if (!d.buildings.length) continue;
        const cell = anchorOf(d.id);
        if (cell == null) continue;
        const [sx, sy] = cam.toScreen(grid.cx(cell), grid.cy(cell));
        if (sx < -80 || sy < -60 || sx > cam.w + 80 || sy > cam.h + 60) continue;
        const parts = Object.keys(BADGE).map((t) => [t, d.buildings.filter((b) => b.type === t).length]).filter(([, n]) => n);
        const text = parts.map(([t, n]) => `${BADGE[t]}${n > 1 ? n : ""}`).join(" ");
        items.push({ id: d.id, x: sx, y: sy, w: ctx.measureText(text).width + 8, h: 18, text, gdp: d.gdp, pip: PIP });
      }
      // The selected district's badge first, then the biggest economies.
      items.sort((a, b) => (b.id === selected) - (a.id === selected) || b.gdp - a.gdp);
      const textOf = new Map(items.map((it) => [it.id, it.text]));
      for (const b of placeBadges(items, blockedBy((x, y) => app.hitCity(x, y)), { w: cam.w, h: cam.h })) {
        if (b.moved) {
          // A badge moved off its hex points back to it.
          const cx = Math.max(b.x, Math.min(b.ax, b.x + b.w)), cy = Math.max(b.y, Math.min(b.ay, b.y + b.h));
          ctx.strokeStyle = "rgba(236, 208, 142, 0.75)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(b.ax, b.ay);
          ctx.lineTo(cx, cy);
          ctx.stroke();
          ctx.fillStyle = "rgba(236, 208, 142, 0.95)";
          ctx.beginPath();
          ctx.arc(b.ax, b.ay, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        if (b.pip) {
          // No room for the full badge (districts crowd at the overview zoom): a gold dot says something is built
          // here; zoom in or pick the district to see what.
          ctx.fillStyle = "rgba(236, 208, 142, 0.95)";
          ctx.strokeStyle = "rgba(12, 18, 26, 0.9)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(b.x + b.w / 2, b.y + b.h / 2, b.w / 2 - 1, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          continue;
        }
        ctx.fillStyle = "rgba(12, 18, 26, 0.85)";
        ctx.strokeStyle = "rgba(236, 208, 142, 0.9)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(b.x, b.y, b.w, b.h, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#efe4c6";
        ctx.fillText(textOf.get(b.id), b.x + 4, b.y + b.h / 2 + 1);
      }
    },
  });

  // --- game lenses: the map's lens colouring, from the game's own numbers -------------------------------------------
  const LENSES = {
    "game-gdppc": { name: "GDP per resident", template: "gdp_pc", unit: "RM per resident (game)",
      value: (d) => d.gdp / d.pop,
      description: "Each district's GDP per resident in the game's current year." },
    "game-growth": { name: "Growth since 2026", template: "growth", unit: "change in GDP per resident since 2026",
      value: (d) => (d.start ? d.gdp / d.pop / (d.start.gdp / d.start.pop) - 1 : null), format: "pct",
      description: "Change in each district's GDP per resident since the game began." },
    "game-trees": { name: "Tree cover", template: "forest", perCell: true,
      description: "The map's tree cover, less 2% of the district's land for each industrial park built there." },
  };
  let lensId = null;

  function lensFor(id) {
    const spec = LENSES[id];
    const base = app.lensById.get(spec.template);
    const values = new Array(app.w.raw.county.length).fill(null);
    const perDistrict = [];
    for (const d of session.game.districts) {
      const cells = districtCells(d.id);
      if (spec.perCell) {
        for (const i of cells) {
          const v = base.values[i];
          values[i] = v == null ? null : Math.max(0, v - d.treeLoss);
        }
        continue;
      }
      const v = spec.value(d);
      if (v == null) continue;
      perDistrict.push(v);
      for (const i of cells) values[i] = v;
    }
    let domain = base.domain;
    if (perDistrict.length) {
      const s = [...perDistrict].sort((a, b) => a - b);
      domain = [s[Math.floor(s.length * 0.02)], s[Math.ceil(s.length * 0.98) - 1]];
      if (!(domain[1] > domain[0])) domain = [domain[0] - 0.01, domain[0] + 0.01];
    }
    return {
      ...base, id, group: base.group, name: `${spec.name} (game)`, unit: spec.unit || base.unit,
      format: spec.format || base.format, scale: spec.perCell ? base.scale : "linear",
      description: spec.description, domain, values,
    };
  }

  function showLens(id) {
    lensId = id && LENSES[id] ? id : null;
    app.setLens(lensId ? lensFor(lensId) : null);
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
      base: game.over ? scoreOf(session.baseline()) : null,
      baseScience: game.over ? session.baseline().science : 0,
      lensId,
      lenses: Object.entries(LENSES).map(([id, l]) => ({ id, name: l.name })),
      canBuild: session.canBuild,
      stateName: (abbr) => stateNames[abbr] || abbr,
      confirmNew,
    });
  }

  function onClick(e) {
    const b = e.target.closest("button");
    if (!b || !session) return;
    if (b.dataset.act !== "new") confirmNew = false;
    if (b.dataset.lens != null) {
      showLens(b.dataset.lens === lensId ? null : b.dataset.lens);
      return;
    }
    // The panel is redrawn from scratch below; put focus back on the same control so Enter/Space can repeat it.
    const again = b.dataset.build ? `[data-build="${b.dataset.build}"]:not([data-n])`
      : b.dataset.act ? `[data-act="${b.dataset.act}"]` : null;
    if (b.dataset.build) {
      for (let i = 0, n = Number(b.dataset.n) || 1; i < n; i++) {
        const r = session.build(selected, b.dataset.build);
        if (!r.ok) { app.ui.toast?.(r.reason); break; }
      }
      app.requestDraw();
    } else if (b.dataset.act === "end") {
      report = session.endTurn();
      setFloods(report);
      if (lensId) app.setLens(lensFor(lensId));
      app.requestDraw();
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
        setFloods(null);
        if (lensId) app.setLens(lensFor(lensId));
        select(null);
      }
    }
    draw();
    if (again) {
      const next = dock.querySelector(`${again}:not(:disabled)`) || dock.querySelector('[data-act="end"]');
      next?.focus({ preventScroll: true });
    }
  }

  const btn = app.ui.addTopButton({
    id: "btn-game", icon: "🎮", label: "Play", title: "Play: govern Malaysia from 2026 to 2040",
    onClick: () => (app.mode === "game" ? app.setMode(null) : app.setMode("game")),
  });
  btn?.setAttribute("aria-pressed", "false");
  app.on("mode", ({ name }) => btn?.setAttribute("aria-pressed", String(name === "game")));

  app.registerMode("game", {
    async enter(params = {}) {
      const cam = { x: app.cam.x, y: app.cam.y, scale: app.cam.scale };
      dock = app.ui.dock("right", { width: 360, label: "Game" });
      // Opened from a URL with a view (a reload), the camera is already where the URL put it, panel open: keep it there.
      // Otherwise the app would re-centre for the narrower map on every reload and the view would creep sideways.
      if (params.fromUrl) { app.cam.flyTo(cam.x, cam.y, cam.scale, 1); app.requestDraw(); }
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
      if (lensId) { lensId = null; app.setLens(null); }
      dock?.removeEventListener("click", onClick);
      dock = null;
      app.setHighlight(null);
      app.ui.undock("right");
    },
  });

  // Picking another lens from the map's own lens dock replaces the game's.
  app.on("lens", (lens) => {
    if (lensId && lens?.id !== lensId) { lensId = null; draw(); }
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
      // Only a URL with its own view (at=) keeps the camera; a bare #game=1 link lets the app fit the country.
      if (v && app.mode !== "game") app.setMode("game", { fromUrl: /(^|[#&])at=/.test(location.hash) });
      else if (!v && app.mode === "game") app.setMode(null);
    },
  });

  app.game = { get session() { return session; }, select };
}
