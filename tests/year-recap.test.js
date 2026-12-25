const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { participationMs, readGames, buildReports } = require('../src/year-recap/stats');
const { exportRecap } = require('../src/year-recap/export');
const { renderReport } = require('../src/year-recap/render');
const { fixtureDatabase, profiles } = require('./fixtures/year-recap');
const { loadRecapLinks, menuHasRecap, recapReply } = require('../src/year-recap/links');
const { prepareRecap } = require('../src/year-recap/production');
const { startScoreboardServer } = require('../src/scoreboard');

const dependencyRequire = process.env.POKER_TEST_DEPENDENCIES
  ? createRequire(path.join(process.env.POKER_TEST_DEPENDENCIES, 'package.json')) : require;
const Database = dependencyRequire('better-sqlite3');
const asOf = '2026-12-22T09:00:00Z';

function tempDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'poker-recap-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('bot startup exports the working database and serves recap through the scoreboard', async t => {
  const directory = tempDirectory(t);
  const database = fixtureDatabase(Database);
  await database.backup(path.join(directory, 'poker.db'));
  database.close();
  const env = { SCOREBOARD_URL: 'https://league.example' };
  const log = { log() {}, error: assert.fail };
  const recap = prepareRecap(Database, env, directory, log);
  assert.equal(recap.links.size, 17);
  assert.deepEqual(prepareRecap(Database, env, directory, log).links, recap.links);

  const server = startScoreboardServer({
    port: 0, host: '127.0.0.1', gameEvents: new EventEmitter(), getActiveGames: () => [], recapRoot: recap.out
  });
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const playerUrl = new URL(recap.links.get('1'));
  assert.match(playerUrl.pathname, /^\/t\/recap\/2026\/[a-f0-9]{32}\/$/);
  const page = await fetch(origin + playerUrl.pathname);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Лера/);
  const style = await fetch(new URL('../recap.css', origin + playerUrl.pathname), { method: 'HEAD' });
  assert.equal(style.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal((await fetch(origin + '/t/recap/2026/recap-2026.json')).status, 404);
  assert.equal((await fetch(origin + '/t/example/state')).status, 200);
  const winterBackground = await fetch(origin + '/t/winter-preview.png');
  assert.equal(winterBackground.status, 200);
  assert.equal(winterBackground.headers.get('content-type'), 'image/png');
  await winterBackground.arrayBuffer();
});

test('play time includes blind timer pauses and excludes the gap before re-entry', () => {
  const game = {
    date: '2026-10-04T18:00:00+03:00', endedAt: '2026-10-04T21:40:00+03:00',
    events: [
      { type: 'JOIN', id: 2, at: '2026-10-04T18:20:00+03:00' },
      { type: 'BUST', id: '2', by: null, at: '2026-10-04T19:50:00+03:00' },
      { type: 'REBUY', id: '2', at: '2026-10-04T20:05:00+03:00' },
      { type: 'BUST', id: '2', by: '1', at: '2026-10-04T21:10:00+03:00' }
    ]
  };
  assert.equal(participationMs(game, { id: '2', place: 2, rebuys: 1 }), 155 * 60000);
  assert.equal(participationMs(game, { id: '1', place: 1, rebuys: 0 }), 220 * 60000);
  assert.equal(participationMs(game, { id: '2', place: 2, rebuys: 0 }), null);
  assert.equal(participationMs(game, { id: '1', place: 2, rebuys: 0 }), null);
  assert.equal(participationMs({ ...game, events: game.events.toReversed() }, { id: '2', place: 2, rebuys: 1 }), null);
  assert.equal(participationMs({ ...game, endedAt: null }, { id: '1', place: 1, rebuys: 0 }), null);
  assert.equal(participationMs({ ...game, events: [] }, { id: '1', place: 1, rebuys: 0 }), null);
});

test('year selection uses tournament finish in Moscow, keeps incomplete history and deduplicates results', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE games (id TEXT, date TEXT, ended_at TEXT, events_log TEXT);
      CREATE TABLE results (game_id TEXT, telegram_id INTEGER, player_name TEXT, place INTEGER,
                            rebuys INTEGER, knockouts INTEGER, total_points REAL);
      INSERT INTO games VALUES
        ('before', '2025-12-31T19:00:00Z', '2025-12-31T20:59:59.999Z', NULL),
        ('opening', '2025-12-31T19:00:00Z', '2025-12-31T21:00:00Z', 'bad JSON'),
        ('legacy', '2026-05-01T10:00:00Z', NULL, NULL),
        ('last', '2026-12-31T20:00:00Z', '2026-12-31T20:59:59.999Z', NULL),
        ('after', '2026-12-31T20:00:00Z', '2027-01-01T00:00:00+03:00', NULL);
      INSERT INTO results VALUES
        ('before', 15, 'Игрок', 1, 0, 0, 20), ('opening', 15, 'Старое имя', 1, 0, 0, 18),
        ('legacy', 15, 'Новое имя', 2, 0, 0, 4), ('legacy', 15, 'Новое имя', 2, 0, 0, 4),
        ('last', 15, 'Новое имя', 3, 0, 0, 3), ('after', 15, 'Игрок', 1, 0, 0, 20);
    `);
    const report = buildReports(readGames(db, 2026)).get('15');
    assert.equal(report.count, 3);
    assert.equal(report.wins, 1);
    assert.equal(report.name, 'Новое имя');
    assert.deepEqual(report.time, { ms: 0, count: 0 });
    assert.equal(report.ideal.points, 18);

    db.exec('ALTER TABLE games DROP COLUMN ended_at; ALTER TABLE games DROP COLUMN events_log;');
    const legacy = buildReports(readGames(db, 2026)).get('15');
    assert.equal(legacy.count, 3);
    assert.equal(legacy.ideal.points, 20);
    assert.deepEqual(legacy.roi, { chips: -67, rub: null });
    const html = renderReport(legacy, { year: 2026, asOf });
    assert.match(html, /id="roi"/);
    assert.doesNotMatch(html, /Доходность в рублях/);
    const summary = html.match(/id="summary"[^]*?<\/section>/)[0];
    assert.equal([...summary.matchAll(/<dt>/g)].length, 4);
    assert.match(summary, /<dt>Очки за сезон<\/dt>\s*<dd>27<\/dd>/);
    assert.match(summary, /<dt>Доходность<\/dt>\s*<dd>-67\s*%<\/dd>/);
  } finally {
    db.close();
  }
});

test('season ROI weighs entry costs and uses ruble prizes only from paid games', () => {
  const db = fixtureDatabase(Database);
  try {
    db.exec(`
      DELETE FROM games;
      DELETE FROM results;
      INSERT INTO games VALUES
        ('first', '2026-03-01T10:00:00Z', NULL, NULL, 1000, 500),
        ('second', '2026-04-01T10:00:00Z', NULL, NULL, 2000, 1000),
        ('free', '2026-05-01T10:00:00Z', NULL, NULL, 0, 1000);
      INSERT INTO results VALUES
        ('first', 1, 'Лера', 1, 0, 0, 5), ('first', 2, 'Миша', 2, 1, 0, 3),
        ('first', 3, 'Саша', 3, 0, 0, 2), ('first', 4, 'Аня', 4, 0, 0, 1),
        ('second', 1, 'Лера', 3, 1, 0, 2), ('second', 2, 'Миша', 1, 0, 0, 5),
        ('second', 3, 'Саша', 2, 0, 0, 3), ('second', 4, 'Аня', 4, 0, 0, 1),
        ('free', 1, 'Лера', 4, 0, 0, 1), ('free', 2, 'Миша', 1, 0, 0, 5),
        ('free', 3, 'Саша', 2, 0, 0, 3), ('free', 4, 'Аня', 3, 0, 0, 2);
    `);
    const reports = buildReports(readGames(db, 2026));
    const report = reports.get('1');
    assert.deepEqual(report.roi, { chips: -54, rub: -34 });
    assert.deepEqual(reports.get('4').roi, { chips: -100, rub: -100 });
    const html = renderReport(report, { year: 2026, asOf });
    assert.match(html, /id="roi"[^]*?-54\s*% в фишках/);
    assert.match(html, /На каждые 100 фишек взносов — 46 фишек призовых/);
    assert.match(html, /<dt>Доходность в рублях<\/dt>\s*<dd>-34\s*%<small>В платных турнирах на каждые 100 ₽ взносов — 66 ₽ призовых/);
  } finally {
    db.close();
  }
});

test('recap covers five attendance levels and conditional cards', () => {
  const db = fixtureDatabase(Database);
  try {
    const reports = buildReports(readGames(db, 2026));
    assert.deepEqual(profiles.map(profile => reports.get(String(profile.id)).count), [1, 2, 6, 22, 60]);
    for (const report of reports.values()) assert.equal(report.time.count, report.count);
    const html = id => renderReport(reports.get(String(id)), { year: 2026, asOf });
    assert.doesNotMatch(html(1), /id="season-ends"|id="style"|id="calendar"/);
    assert.match(html(1), /id="roi"[^]*?\+200\s*% в фишках/);
    assert.match(html(1), /Доходность за сезон/);
    assert.match(html(1), /На каждые 100 фишек взносов — 300 фишек призовых/);
    assert.match(html(1), /Доходность в рублях/);
    const summary = html(1).match(/id="summary"[^]*?<\/section>/)[0];
    assert.equal([...summary.matchAll(/<dt>/g)].length, 4);
    assert.match(summary, /<dt>За столом<\/dt>\s*<dd>/);
    assert.match(summary, /<dt>Доходность<\/dt>\s*<dd>\+200\s*%<\/dd>/);
    assert.match(html(1), /Твои нокауты/);
    assert.doesNotMatch(html(1), /id="roster"/);
    const single = reports.get('1');
    const partial = { ...single, duels: { knockedOut: { names: ['Аня'], count: 1 } } };
    assert.match(renderReport(partial, { year: 2026, asOf }), /id="roster"/);
    assert.match(html(2), /id="season-ends"/);
    assert.match(html(2), /id="roster"/);
    assert.match(html(2), /id="duels"/);
    assert.doesNotMatch(html(2), /id="shift"|id="style"/);
    assert.doesNotMatch(html(2), /Доходность в рублях/);
    assert.equal(reports.get('3').wins, 0);
    assert.match(html(3), /id="ideal"/);
    assert.match(html(5), /id="style"/);
    assert.match(html(5), /id="shift"/);
    assert.match(html(2), /id="duration"/);
    assert.match(html(5), /id="time"[^]*?60 турниров/);
    assert.match(html(5), /id="duration"[^]*?158 ч 35 мин/);
    assert.match(html(5), /Март и август[^]*?По 6 турниров в каждом\. Это самые активные месяцы сезона/);
    assert.match(html(5), /<dt>За столом<\/dt>\s*<dd>158 ч 35 мин<\/dd>/);
    assert.doesNotMatch(html(5), /Личное время известно для/);
    assert.match(html(5), /По записанным нокаутам/);
    const movies = profiles.map(({ id }) => html(id).match(/id="summary"[^]*?«([^»]+)»/)[1]);
    assert.equal(new Set(movies).size, profiles.length);
  } finally {
    db.close();
  }
});

test('chat moments use the 2026 season and the player’s own results', () => {
  const db = fixtureDatabase(Database);
  try {
    const reports = buildReports(readGames(db, 2026));
    const year = 2026;
    const regular = reports.get('5');
    const html = renderReport(regular, { year, asOf });
    assert.match(html, /data-hand[^]*?7♦[^]*?2♣/);
    assert.match(html, /id="calendar"[^]*?id="poll"[^]*?8 голосов[^]*?Шерон[^]*?id="finish"/);
    assert.match(html, /id="summary"[^]*?04:40[^]*?15:50[^]*?16:11/);
    assert.doesNotMatch(renderReport(regular, { year: 2027, asOf }), /data-hand|id="poll"|сип-часы|А завтра кто-то/);

    const single = reports.get('1');
    assert.doesNotMatch(renderReport(single, { year, asOf }), /class="delivery"|Три с половиной фишки/);
    const game = { ...single.results[0], date: '2026-12-13T16:16:17.800Z', place: 2, rebuys: 1 };
    const finalist = renderReport({ ...single, results: [game] }, { year, asOf });
    assert.match(finalist, /class="delivery"/);
    assert.match(finalist, /Три с половиной фишки/);
    assert.doesNotMatch(renderReport({ ...single, results: [{ ...game, place: 1 }] }, { year, asOf }), /Три с половиной фишки/);
  } finally {
    db.close();
  }
});

test('recap compares only recorded and valid knockout pairs and preserves ties', () => {
  const results = new Map([
    ['10', { id: '10', name: 'Игрок', place: 2, rebuys: 0, knockouts: 0, points: 2 }],
    ['11', { id: '11', name: 'Анна', place: 1, rebuys: 0, knockouts: 1, points: 5 }],
    ['12', { id: '12', name: 'Борис', place: 3, rebuys: 0, knockouts: 0, points: 1 }]
  ]);
  const report = buildReports(['06', '07'].map((month, index) => ({
    date: `2026-${month}-15T15:00:00Z`, endedAt: null, players: results,
    events: [{ type: 'BUST', id: 10, by: index ? 12 : '11' }, { type: 'BUST', id: 10, by: 999 }]
  }))).get('10');
  assert.deepEqual(report.duels.knockedBy, { count: 1, names: ['Анна', 'Борис'] });
  assert.deepEqual(report.opponents.top, { count: 2, names: ['Анна', 'Борис'] });
  assert.deepEqual(report.calendar.month.keys, [6, 7]);
  const html = renderReport({ ...report, name: '<img src=x onerror=alert(1)>' }, { year: 2026, asOf });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  assert.match(html, /Анна, Борис[^<]+у каждого/);
});

test('export keeps URLs on rebuild and separates the read-only snapshot and private mapping', async t => {
  const directory = tempDirectory(t);
  const snapshot = path.join(directory, 'snapshot.db');
  const db = fixtureDatabase(Database);
  await db.backup(snapshot);
  db.close();
  const original = fs.readFileSync(snapshot);
  const options = {
    db: snapshot, year: 2026, baseUrl: 'https://league.example/recap/',
    asOf, out: path.join(directory, 'public'), links: path.join(directory, 'private', '2026.json')
  };
  assert.throws(() => exportRecap(Database, { ...options, links: path.join(options.out, 'links.json') }), /за пределами/);
  assert.throws(() => exportRecap(Database, { ...options, out: directory }), /за пределами/);
  assert.throws(() => exportRecap(Database, { ...options, baseUrl: 'http://league.example/recap' }), /HTTPS/);
  assert.equal(exportRecap(Database, options), 17);
  const first = fs.readFileSync(options.links, 'utf8');
  const { urls } = JSON.parse(first);
  assert.notEqual(urls[1], urls[2]);
  assert.match(urls[1], /^https:\/\/league\.example\/recap\/2026\/[a-f0-9]{32}\/$/);
  const yearDir = path.join(options.out, '2026');
  const key = new URL(urls[1]).pathname.split('/').filter(Boolean).at(-1);
  const report = path.join(yearDir, key, 'index.html');
  assert.match(fs.readFileSync(report, 'utf8'), /Лера/);
  assert.match(fs.readFileSync(report, 'utf8'), /id="roi"/);
  assert.doesNotMatch(fs.readFileSync(report, 'utf8'), /class="lead">(?:Лёша|Миша)/);
  assert.ok(!fs.readFileSync(report, 'utf8').includes(urls[2]));
  const frequentKey = new URL(urls[5]).pathname.split('/').filter(Boolean).at(-1);
  const frequentReport = fs.readFileSync(path.join(yearDir, frequentKey, 'index.html'), 'utf8');
  assert.match(frequentReport, /id="time"[^]*?60 турниров/);
  assert.match(frequentReport, /id="duration"[^]*?158 ч 35 мин/);
  assert.match(frequentReport, /<dt>За столом<\/dt>\s*<dd>158 ч 35 мин<\/dd>/);
  assert.doesNotMatch(frequentReport, /Личное время известно для/);
  const entries = fs.readdirSync(yearDir, { withFileTypes: true });
  assert.equal(entries.filter(entry => entry.isDirectory()).length, 17);
  assert.deepEqual(entries.filter(entry => entry.isFile()).map(entry => entry.name).sort(),
    ['aces.webp', 'recap.css', 'recap.js']);
  assert.deepEqual(fs.readdirSync(options.out), ['2026']);
  assert.equal(exportRecap(Database, options), 17);
  assert.equal(fs.readFileSync(options.links, 'utf8'), first);
  assert.throws(() => exportRecap(Database, { ...options, links: `${options.links}.missing` }), /Восстановите файл ссылок/);
  assert.equal(exportRecap(Database, { ...options, year: 2025 }), 0);
  assert.equal(fs.readFileSync(options.links, 'utf8'), first);
  assert.deepEqual(fs.readFileSync(snapshot), original);
});

test('bot exposes only the current sender’s URL in a private chat and handles old buttons', t => {
  const file = path.join(tempDirectory(t), 'links.json');
  const urls = { 11: 'https://league.example/a/', 12: 'https://league.example/b/' };
  const logs = [];
  const load = () => loadRecapLinks(file, error => logs.push(error));
  assert.equal(load(), null);
  fs.writeFileSync(file, '{');
  assert.equal(load(), null);
  fs.writeFileSync(file, JSON.stringify({ year: 2026, urls: { 11: 'http://league.example/a/' } }));
  assert.equal(load(), null);
  assert.equal(logs.length, 3);
  fs.writeFileSync(file, JSON.stringify({ year: 2026, urls }));
  const links = load();
  assert.equal(menuHasRecap(links, 'group'), false);
  assert.equal(menuHasRecap(links, 'private'), true);
  assert.equal(menuHasRecap(null, 'private'), false);
  const show = (_, text, extra) => ({ text, extra });
  const mainMenu = (_, text) => text;
  const request = (id, chatType = 'private') => ({ chat: { type: chatType }, from: { id }, message: { text: '12' } });
  const urlOf = id => recapReply(links, request(id), show, mainMenu).extra.reply_markup.inline_keyboard[0][0].url;
  assert.equal(urlOf(11), urls[11]);
  assert.equal(urlOf(12), urls[12]);
  assert.equal(recapReply(links, request(11, 'group'), show, mainMenu), undefined);
  assert.match(recapReply(links, request(13), show, mainMenu), /нет итогов/);
  assert.match(recapReply(null, request(11), show, mainMenu), /Главное меню/);
});
