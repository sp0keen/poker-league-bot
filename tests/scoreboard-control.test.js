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
  const request = { action: 'options' };
  assert.equal((await post('control', request)).status, 401);
  assert.equal((await post('control', request, 'example')).status, 403);
  assert.equal((await post('control', request, 'first-secret')).status, 200);
  assert.equal((await post('control', {action:'pause'}, 'first-secret')).status,405);
  const command = { action: 'pause', revision: 'current' };
  assert.equal((await post('control', command)).status, 401);
  assert.equal((await post('control', command, 'example')).status, 403);
  assert.equal((await post('control', command, 'first-secret')).status, 200);
  const hands=require('../src/handTable');
  const dedicated=hands.issueLink(table.state);
  assert.equal((await post('control',request,dedicated)).status,200);
  table.ownerId = 8;
  delete table.state.hostDigest;
  table.state.hostKey = 'second-secret';
  assert.equal((await post('control', request, 'first-secret')).status, 403);
  assert.equal((await post('control', request, dedicated)).status, 403);
  const view = await (await fetch(base + 'state')).json();
  assert.equal(view.status, 'live');
  assert.equal(view.hostKey, undefined);
  assert.deepEqual(await (await post('control', request, 'second-secret')).json(), { owner: 8 });
});

test('mobile controls reject stale writes and preserve tracked hand stacks', async () => {
  const { createBoardControl } = require('../src/boardControl');
  const state = {
    players: { a: 'A', b: 'B', c: 'C' }, busted: [], rebuys: {}, knockouts: {}, log: [],
    timer: { levelEndsAt: Date.now() + 60000 }
  };
  const entry = { ownerId: 'a', state };
  const control = createBoardControl({
    playerName: () => null, canAddPlayer: () => false, setState() {}, refreshTimer() {},
    getReentryPolicy: () => ({ available: true, max: 2 })
  });
  const options = () => control(entry, { action: 'options' });
  const act = async (action, input = {}) => control(entry, { action, revision: (await options()).revision, ...input });
  const { revision } = await options();
  assert.deepEqual(await act('bust', { id: 'b', by: 'a' }), { ok: true });
  assert.equal(state.knockouts.a, 1);
  assert((await act('undo', { revision })).error);
  assert.deepEqual(await act('rebuy', { id: 'b' }), { ok: true });
  assert.deepEqual(await act('undo'), { ok: true });
  assert.deepEqual(state.busted, ['b']);
  assert.deepEqual(await act('undo'), { ok: true });
  state.tracker = { hand: { moves: [] }, stacks: { a: 10, b: 20, c: 30 } };
  const before = structuredClone(state);
  assert.deepEqual((await options()).active, []);
  assert((await act('bust', { id: 'b', by: 'a' })).error);
  assert((await act('join', { id: 'd' })).error);
  assert.deepEqual(state, before);
  assert.deepEqual(await act('pause'), { ok: true });
  assert.equal((await options()).paused, true);
  assert.deepEqual(await act('pause'), { ok: true });
  assert.equal((await options()).paused, false);
});
