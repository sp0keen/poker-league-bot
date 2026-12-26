const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { startScoreboardServer } = require('../src/scoreboard');

test('only authenticated host can control the active table', async t => {
  const table = { ownerId: 7, state: { boardKey: 'example', hostKey: 'first-secret' } };
  const server = startScoreboardServer({
    port: 0, host: '127.0.0.1', gameEvents: new EventEmitter(),
    getActiveGames: () => [table],
    toView: () => ({ gameNo: 1 }),
    control: active => ({ owner: active.ownerId })
  });
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/t/example/';
  const post = (path, body, key = '') => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Board-Host': key }, body: JSON.stringify(body)
  });
  const request = { action: 'pause', id: 7 };
  assert.equal((await post('control', request)).status, 401);
  assert.equal((await post('control', request, 'example')).status, 403);
  assert.equal((await post('control', request, 'first-secret')).status, 200);
  table.ownerId = 8;
  table.state.hostKey = 'second-secret';
  assert.equal((await post('control', request, 'first-secret')).status, 403);
  const view = await (await fetch(base + 'state')).json();
  assert.equal(view.status, 'live');
  assert.equal(view.hostKey, undefined);
  assert.deepEqual(await (await post('control', request, 'second-secret')).json(), { owner: 8 });
});
