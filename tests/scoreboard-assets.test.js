const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { startScoreboardServer } = require('../src/scoreboard');
const { PROJECT_ROOT, WEB_ROOT } = require('../src/paths');

test('local scoreboard pages and assets live under web only', () => {
  assert.equal(PROJECT_ROOT, path.resolve(__dirname, '..'));
  assert.equal(WEB_ROOT, path.join(PROJECT_ROOT, 'web'));
  const board = path.join(WEB_ROOT, 'boards', 'scoreboard.html');
  const html = fs.readFileSync(board, 'utf8');
  for (const resource of ['../css/scoreboard.css', '../js/scoreboard-theme.js', '../js/scoreboard.js']) {
    assert.ok(html.includes(resource), resource);
    assert.ok(fs.existsSync(path.resolve(path.dirname(board), resource)), resource);
  }
  for (const page of ['scoreboard.html', 'scoreboard-winter.html']) {
    assert.ok(fs.existsSync(path.join(WEB_ROOT, 'boards', page)));
    assert.ok(!fs.existsSync(path.join(PROJECT_ROOT, page)), 'Root must not contain board pages');
  }
});

test('server keeps tournament URLs, serves allowlisted assets and preserves legacy winter URLs', async t => {
  const server = startScoreboardServer({
    port: 0, host: '127.0.0.1', gameEvents: new EventEmitter(),
    getActiveGames: () => [], botUsername: 'test_scoreboard_bot'
  });
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const url of ['/t/example', '/t/example/']) {
    const page = await fetch(origin + url);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('content="test_scoreboard_bot"'));
    assert.ok(html.includes('href="/t/assets/css/scoreboard.css"'));
    assert.ok(html.includes('href="/t/assets/css/handBoard.css"'));
    assert.ok(html.includes('src="/t/assets/js/scoreboard-theme.js"'));
    assert.ok(html.includes('src="/t/assets/js/scoreboard.js"'));
  }
  const assets = {
    'css/scoreboard.css': 'text/css',
    'css/handBoard.css': 'text/css',
    'css/scoreboard-winter.css': 'text/css',
    'js/scoreboard-theme.js': 'text/javascript',
    'js/scoreboard.js': 'text/javascript',
    'audio/warning.mp3': 'audio/mpeg',
    'audio/reentry.mp3': 'audio/mpeg',
    'audio/level.mp3': 'audio/mpeg',
    'audio/chat.mp3': 'audio/mpeg',
    'audio/knockout.mp3': 'audio/mpeg',
    'audio/join.mp3': 'audio/mpeg',
    'audio/registration-closed.mp3': 'audio/mpeg',
    'audio/pause.mp3': 'audio/mpeg',
    'audio/resume.mp3': 'audio/mpeg',
    'audio/win.mp3': 'audio/mpeg',
    'audio/sound-on.mp3': 'audio/mpeg',
    'audio/sound-off.mp3': 'audio/mpeg',
    'img/host-felt.jpg': 'image/jpeg',
    'img/host-card.jpg': 'image/jpeg',
    'img/winter-preview.png': 'image/png',
    'img/winter-garland.svg': 'image/svg+xml',
    'img/winter-poker.svg': 'image/svg+xml',
    'img/winter-hat.svg': 'image/svg+xml'
  };
  for (const [asset, type] of Object.entries(assets)) {
    const response = await fetch(origin + '/t/assets/' + asset);
    assert.equal(response.status, 200, asset);
    assert.ok(response.headers.get('content-type').startsWith(type), asset);
    assert.ok((await response.arrayBuffer()).byteLength > 0, asset);
  }
  const legacy = await fetch(origin + '/t/scoreboard-winter.css');
  assert.equal(legacy.status, 200);
  assert.ok((await legacy.text()).includes('/t/assets/img/winter-preview.png'));
  for (const file of ['winter-preview.png','winter-garland.svg','winter-poker.svg','winter-hat.svg']) {
    const response = await fetch(origin + '/t/' + file);
    assert.equal(response.status, 200, file);
    await response.arrayBuffer();
  }
  assert.equal((await fetch(origin + '/t/assets/img/not-public.json')).status, 404);
  assert.equal((await fetch(origin + '/t/assets/js/package.json')).status, 404);
});
