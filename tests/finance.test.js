const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { financialResult } = require('../src/finance');

// Запускаем настоящий db.js с отдельной БД в памяти: рабочие файлы poker.db не открываются.
const sourcePath = path.join(__dirname, '..', 'src', 'db.js');
const sourceRequire = createRequire(sourcePath);
const dependencyRequire = process.env.POKER_TEST_DEPENDENCIES
  ? createRequire(path.join(process.env.POKER_TEST_DEPENDENCIES, 'package.json'))
  : sourceRequire;

function fixture() {
  const SQLite = dependencyRequire('better-sqlite3');
  const mod = { exports: {} };
  const load = request => request === 'better-sqlite3'
    ? class { constructor() { return new SQLite(':memory:'); } }
    : sourceRequire(request);
  vm.runInThisContext(`(function(require,module,exports,__dirname){${fs.readFileSync(sourcePath, 'utf8')}\n})`, { filename: sourcePath })(
    load, mod, mod.exports, path.dirname(sourcePath)
  );
  return mod.exports;
}

function addGame(api, { id, handStats, handHistory, date = new Date().toISOString(), stack = 2000, buyIn = 0, rebuys = [0, 0, 0, 0, 0, 0] }) {
  const players = Object.fromEntries(rebuys.map((_, i) => [i + 1, `Игрок ${i + 1}`]));
  Object.entries(players).forEach(([id, name]) => api.registerPlayer(Number(id), null, name));
  api.saveGameResults({
    gameId: id, date, handStats, handHistory, players, chipStack: stack, buyIn, log: []
  }, rebuys.map((rebuys, i) => ({
    telegramId: i + 1, name: players[i + 1], place: i + 1, rebuys, knockouts: 0, placementPts: 0, total: 0
  })), rebuys.length);
}

test('ROI uses net profit; a bust is -100%, no games has no ROI', () => {
  assert.deepEqual(financialResult(12000, 2000), { profit: 10000, roi: 500 });
  assert.deepEqual(financialResult(0, 6000), { profit: -6000, roi: -100 });
  assert.deepEqual(financialResult(2000, 2000), { profit: 0, roi: 0 });
  assert.deepEqual(financialResult(0, 0), { profit: 0, roi: null });
});

test('six free entries of 2000 produce a 12000 bank split 6000/3600/2400', () => {
  const api = fixture();
  try {
    addGame(api, { id: 'free' });
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(id => api.getPlayerChipsWinnings(id)), [6000, 3600, 2400, 0, 0, 0]);
    assert.equal(api.getPlayerChipsInvested(1), 2000);
    assert.deepEqual(financialResult(api.getPlayerChipsWinnings(1), api.getPlayerChipsInvested(1)), { profit: 4000, roi: 200 });
    assert.equal(api.getPlayerInvested(1), 0);
    assert.equal(api.getPlayerWinnings(1), 0);
  } finally { api.closeDatabase(); }
});

test('each re-entry adds a stack to personal costs and the prize pool', () => {
  const api = fixture();
  try {
    addGame(api, { id: 'reentries', rebuys: [0, 1, 2, 0, 1, 2] });
    assert.deepEqual([1, 2, 3].map(id => api.getPlayerChipsInvested(id)), [2000, 4000, 6000]);
    assert.deepEqual([1, 2, 3].map(id => api.getPlayerChipsWinnings(id)), [12000, 7200, 4800]);
    assert.deepEqual(financialResult(api.getPlayerChipsWinnings(3), api.getPlayerChipsInvested(3)), { profit: -1200, roi: -20 });
    assert.equal([1, 2, 3, 4, 5, 6].reduce((s, id) => s + api.getPlayerChipsWinnings(id), 0), 24000);
  } finally { api.closeDatabase(); }
});

test('paid and free games keep chip units separate from rubles, including ratings', () => {
  const api = fixture();
  try {
    addGame(api, { id: 'paid', buyIn: 100, rebuys: [1, 0, 0, 0, 0, 0] });
    addGame(api, { id: 'free', stack: 1000 });
    assert.equal(api.getPlayerChipsInvested(1), 5000);
    assert.equal(api.getPlayerChipsWinnings(1), 10000);
    assert.equal(api.getPlayerInvested(1), 200);
    assert.equal(api.getPlayerWinnings(1), 400); // 700 bank, округление 350 до 400
    assert.deepEqual(financialResult(api.getPlayerChipsWinnings(1), api.getPlayerChipsInvested(1)), { profit: 5000, roi: 100 });
    for (const p of api.getRatingPage('winningsChips', 0, 20)) {
      assert.equal(p.winningsChips, api.getPlayerChipsWinnings(p.telegram_id));
      assert.equal(p.winningsRub, api.getPlayerWinnings(p.telegram_id));
    }
  } finally { api.closeDatabase(); }
});

test('historical stacks are preserved; ROI is weighted by total costs', () => {
  const api = fixture();
  try {
    addGame(api, { id: 'old', stack: 500, rebuys: [2, 0, 0, 0] });
    addGame(api, { id: 'new', stack: 2000, rebuys: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    assert.equal(api.getPlayerChipsInvested(1), 5500);
    assert.equal(api.getPlayerChipsWinnings(1), 13000); // 2000 + 11000
    assert.equal(financialResult(api.getPlayerChipsWinnings(1), api.getPlayerChipsInvested(1)).roi, 136);
    assert.equal(api.getPlayerChipsInvested(999), 0);
    assert.equal(api.getPlayerChipsWinnings(999), 0);
  } finally { api.closeDatabase(); }
});

test('rating ROI matches profiles, sorts negative returns above missing ROI, and paginates', () => {
  const api = fixture();
  try {
    addGame(api, { id: 'paid', buyIn: 100, rebuys: [1, 0, 0, 0, 0, 0] });
    addGame(api, { id: 'free', stack: 1000 });
    api.registerPlayer(99, null, 'Без игр');
    for (const [mode, won, invested] of [
      ['roiChips', api.getPlayerChipsWinnings, api.getPlayerChipsInvested],
      ['roiRub', api.getPlayerWinnings, api.getPlayerInvested]
    ]) {
      const rows = api.getRatingPage(mode, 0, 20);
      assert.equal(rows.at(-1).telegram_id, 99);
      for (const p of rows) {
        assert.equal(p[mode] == null ? null : Math.round(p[mode]), financialResult(won(p.telegram_id), invested(p.telegram_id)).roi);
      }
      const values = rows.filter(p => p[mode] != null).map(p => p[mode]);
      assert.deepEqual(values, [...values].sort((a, b) => b - a));
      assert.deepEqual(api.getRatingPage(mode, 2, 2), rows.slice(2, 4));
      assert.equal(rows.find(p => p.telegram_id === 6)[mode], -100);
    }
    addGame(api, { id: 'free-only', rebuys: [0, 0, 0, 0, 0, 0, 0] });
    const freeOnly = api.getRatingPage('roiRub', 0, 20).find(p => p.telegram_id === 7);
    assert.equal(freeOnly.roiRub, null);
  } finally { api.closeDatabase(); }
});

test('Moscow midnight starts a new season and preserves the previous results', () => {
  const api = fixture();
  try {
    const before = '2026-12-31T20:59:59Z';
    const after = '2026-12-31T21:00:00Z';
    assert.equal(api.seasonYear(before), 2026);
    assert.equal(api.seasonYear(after), 2027);
    addGame(api, { id: 'old', date: before, buyIn: 100, rebuys: [1, 0, 0, 0] });
    assert.deepEqual(api.getRatingPage('points', 0, 10, 2027), []);
    assert.equal(api.getTitleHolders(2027).podium.length, 0);
    addGame(api, { id: 'new', date: after });
    const old = api.getRatingPage('wins', 0, 10, 2026)[0];
    const current = api.getRatingPage('points', 0, 10, 2027)[0];
    assert.equal(old.rebuys, 1);
    assert.equal(old.rub, 200);
    assert.equal(current.rebuys, 0);
    assert.equal(current.roiRub, null);
    assert.equal(api.getPlayerAdvancedStats(1, 2027).games, 1);
    assert.equal(api.getPlayerBestGame(1, 2026).game_id, 'old');
    assert.equal(api.getRatingPage('points', 0, 10)[0].games, 2);
  } finally {
    api.closeDatabase();
  }

});

test('hand counts survive approval, accumulate by opportunities and follow game deletion', () => {
  const api = fixture();
  try {
    addGame(api, { id: 'legacy' });
    assert.deepEqual(api.getHandStats(1), [0, 0, 0, 0, 0, 0, 0]);
    const handHistory = [{ order: ['1', '2'], hand: { n: 1, level: { sb: 10, bb: 20, ante: 20 } } }];
    addGame(api, { id: 'first', handStats: { 1: [1, 1, 1, 1, 1, 1, 1] }, handHistory });
    assert.deepEqual(JSON.parse(api.db.prepare("SELECT hands_json FROM games WHERE id='first'").get().hands_json), handHistory);
    addGame(api, { id: 'second', handStats: { 1: [10, 4, 3, 0, 5, 1, 2] } });
    assert.deepEqual(api.getHandStats(1), [11, 5, 4, 1, 6, 2, 3]);
    assert.deepEqual(api.getHandStats(2), [0, 0, 0, 0, 0, 0, 0]);
    api.deleteGame('first');
    assert.deepEqual(api.getHandStats(1), [10, 4, 3, 0, 5, 1, 2]);
  } finally { api.closeDatabase(); }
});
