// The turn loop and its autosave. Run: node --test tests/game
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSession, SAVE_KEY } from "../../web/js/ext/game/session.js";
import { serialise } from "../../web/js/ext/game/state.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../../web/data/my/${f}.json`, import.meta.url), "utf8"));
const DATA = Object.fromEntries(["counties", "states", "lenses", "disasters", "world"].map((f) => [f, read(f)]));

// localStorage in miniature.
const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    map: m,
  };
};

// The same few moves every turn, so two runs can be compared.
const moves = (s) => {
  const ids = s.game.districts.map((d) => d.id);
  const y = s.game.year;
  s.build(ids[y % ids.length], "park");
  s.build(ids[(y * 7) % ids.length], "university");
  s.build(ids[(y * 13) % ids.length], "defences");
};

test("a session plays 15 turns, saving after each, and reports the end", () => {
  const storage = memory();
  const s = createSession({ data: DATA, storage });
  const events = [];
  s.on((e) => events.push(e));
  s.start(4);
  let turns = 0;
  while (!s.game.over) {
    moves(s);
    assert.ok(s.endTurn());
    turns++;
    assert.equal(storage.getItem(SAVE_KEY), serialise(s.game), "saved after the turn");
  }
  assert.equal(turns, 15);
  assert.equal(s.endTurn(), null, "no turn after the last");
  assert.equal(events.filter((e) => e === "turn").length, 15);
  assert.equal(events.at(-1), "over");
  assert.equal(typeof s.verdict(), "string");
});

test("save, reload and continue gives the same game as playing straight through", () => {
  const straight = createSession({ data: DATA, storage: memory() });
  straight.start(21);
  while (!straight.game.over) { moves(straight); straight.endTurn(); }

  const storage = memory();
  const first = createSession({ data: DATA, storage });
  first.start(21);
  for (let k = 0; k < 6; k++) { moves(first); first.endTurn(); }
  moves(first); // moves made before closing the page are kept too

  const second = createSession({ data: DATA, storage }); // a fresh page load
  assert.ok(second.hasSave());
  second.resume();
  assert.equal(serialise(second.game), serialise(first.game));
  second.endTurn();
  while (!second.game.over) { moves(second); second.endTurn(); }
  assert.equal(serialise(second.game), serialise(straight.game));
});

test("bad or missing saves and broken storage never stop play", () => {
  const storage = memory();
  const s = createSession({ data: DATA, storage });
  assert.equal(s.hasSave(), false);
  assert.equal(s.resume(), null);
  storage.setItem(SAVE_KEY, "{not json");
  assert.equal(s.resume(), null);
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 99, districts: [] }));
  assert.equal(s.resume(), null);

  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("quota"); }, removeItem() {} };
  const b = createSession({ data: DATA, storage: broken });
  b.start(1);
  assert.ok(b.endTurn());
  assert.equal(b.hasSave(), false);

  const none = createSession({ data: DATA });
  none.start(1);
  assert.ok(none.endTurn());
});

test("new game clears the save; moves without a game are refused", () => {
  const storage = memory();
  const s = createSession({ data: DATA, storage });
  assert.deepEqual(s.build("0101", "park"), { ok: false, reason: "no game" });
  assert.equal(s.endTurn(), null);
  s.start(3);
  assert.equal(s.build("0101", "castle").reason, "unknown building");
  s.clear();
  assert.equal(s.game, null);
  assert.equal(storage.map.size, 0);
});

test("a save from before trees were scored resumes with a finite score", () => {
  const store = memory();
  const s = createSession({ data: DATA, storage: store });
  s.start(5);
  s.build(s.game.districts[0].id, "park");
  const old = JSON.parse(serialise(s.game));
  for (const d of old.districts) delete d.forestAt;
  delete old.start.forest;
  store.setItem(SAVE_KEY, JSON.stringify(old));
  const again = createSession({ data: DATA, storage: store });
  assert.ok(again.resume());
  assert.ok(Number.isFinite(again.score().total));
  assert.ok(again.game.districts.every((d) => d.forestAt.length === 4));
});
