const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const crypto = require('node:crypto');
const { startScoreboardServer } = require('../src/scoreboard');

test('only authenticated host can control the active table', async t => {
  const botToken = 'test-token';
  const table = { ownerId: 7, state: { boardKey: 'example' } };
  const server = startScoreboardServer({
    port: 0, host: '127.0.0.1', gameEvents: new EventEmitter(), botToken,
    getActiveGames: () => [table],
    control: (active, user) => active.ownerId === user.id ? { ok: true } : null
  });
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/t/example/';
  const post = (path, body, cookie = '') => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body)
  });
  const request = { action: 'pause', id: 7 };
  assert.equal((await post('control', request)).status, 401);
  const login = async id => {
    const user = { id, auth_date: Math.floor(Date.now() / 1000), first_name: 'Test' };
    const key = crypto.createHash('sha256').update(botToken).digest();
    const hash = crypto.createHmac('sha256', key)
      .update('auth_date=' + user.auth_date + '\nfirst_name=Test\nid=' + id).digest('hex');
    const response = await post('auth', { user, hash });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  assert.equal((await post('control', request, await login(8))).status, 403);
  const host = await login(7);
  assert.equal((await post('control', request, host)).status, 200);
  table.ownerId = 8;
  assert.equal((await post('control', request, host)).status, 403);
});
