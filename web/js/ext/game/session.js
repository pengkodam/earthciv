// The turn loop: holds the game being played, applies the player's moves through rules.js, and saves after every move
// to one slot in `storage` (the browser's localStorage, or any object with getItem / setItem / removeItem). No DOM, so
// node can drive it; the interface listens with on().

import { load, newGame, serialise, upgrade } from "./state.js";
import { baseline, build as buildRule, canBuild, endTurn as endTurnRule, score, verdict } from "./rules.js";

export const SAVE_KEY = "myciv-game-v1";

export function createSession({ data, storage = null, key = SAVE_KEY }) {
  let game = null;
  let baseKey = null, baseGame = null;
  const listeners = new Set();
  const emit = (event, detail) => { for (const fn of listeners) fn(event, detail, game); };

  // A save that is missing, unreadable or from another version is treated as no save; storage that throws (a private
  // window, a full quota) only loses the autosave, never the game.
  const read = () => {
    try {
      const text = storage?.getItem(key);
      return text ? load(text) : null;
    } catch {
      return null;
    }
  };
  const save = () => {
    try {
      storage?.setItem(key, serialise(game));
      return true;
    } catch {
      return false;
    }
  };

  const api = {
    get game() { return game; },
    hasSave: () => read() !== null,

    start(seed = Math.floor(Math.random() * 2 ** 31)) {
      game = newGame(data, seed);
      save();
      emit("start");
      return game;
    },

    // Picks up the saved game; returns null (and keeps the current one) when there is none.
    resume() {
      const saved = read();
      if (!saved) return null;
      // A save from before trees were scored gets them from the same seed's new game (its 2026 tree cover).
      game = upgrade(saved, newGame(data, saved.seed));
      emit("resume");
      return game;
    },

    clear() {
      try { storage?.removeItem(key); } catch { /* nothing saved to clear */ }
      game = null;
      emit("clear");
    },

    canBuild: (districtId, type) => (game ? canBuild(game, districtId, type) : { ok: false, reason: "no game" }),

    build(districtId, type) {
      if (!game) return { ok: false, reason: "no game" };
      const r = buildRule(game, districtId, type);
      if (r.error) return { ok: false, reason: r.error };
      game = r.game;
      save();
      emit("build", { districtId, type });
      return { ok: true };
    },

    endTurn() {
      if (!game || game.over) return null;
      const r = endTurnRule(game);
      game = r.game;
      save();
      emit("turn", r.report);
      if (game.over) emit("over", { score: score(game), verdict: api.verdict() });
      return r.report;
    },

    score: () => (game ? score(game) : null),
    // The same game with nothing built, played to the same point (cached per seed and year).
    baseline() {
      if (!game) return null;
      const k = `${game.seed}:${game.year}:${game.over}`;
      if (baseKey !== k) {
        baseKey = k;
        baseGame = baseline(newGame(data, game.seed), game.over ? Infinity : game.year);
      }
      return baseGame;
    },
    verdict: () => (game?.over ? verdict(game, api.baseline()) : null),

    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return api;
}
