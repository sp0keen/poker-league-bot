const assert = require('node:assert/strict');
const { test } = require('node:test');
const { tournamentStandings } = require('../src/scoring');

function table(schedule = 'flat') {
  return {
    players: { a: 'Анна', b: 'Борис', c: 'Вера', d: 'Глеб', e: 'Даша' },
    rebuys: { a: 2, b: 0, c: 1, d: 0, e: 0 },
    knockouts: { a: 1, b: 3, c: 1, d: 0, e: 0 },
    busted: ['e', 'd'],
    structure: { schedule }
  };
}

test('active players rank by points ahead of all eliminated players', () => {
  const game = table();
  assert.deepEqual(tournamentStandings(game), [
    { id: 'b', place: null, points: 3 },
    { id: 'c', place: null, points: -1 },
    { id: 'a', place: null, points: -3 },
    { id: 'd', place: 4, points: 0 },
    { id: 'e', place: 5, points: -1 }
  ]);
  assert.deepEqual(game.busted, ['e', 'd']);
});

test('ninth place stays above tenth even with fewer points after re-entries', () => {
  const game = table();
  Object.assign(game.players, { f: 'Фил', g: 'Настя', h: 'Ира', i: 'Игорь', j: 'Олег' });
  game.busted = ['f', 'g'];
  game.rebuys.g = 2;
  assert.deepEqual(tournamentStandings(game).slice(-2), [
    { id: 'g', place: 9, points: -5 },
    { id: 'f', place: 10, points: -3 }
  ]);
});

test('fast5 rounds partial and final scores using the league rules', () => {
  const game = table('fast5');
  assert.deepEqual(tournamentStandings(game).map(r => r.points), [2, -1, -1, 0, -1]);
  game.busted.push('c', 'b');
  game.endedAt = '2026-12-25T18:00:00Z';
  assert.deepEqual(tournamentStandings(game).map(r => r.points), [2, 4, 1, 0, -1]);
});

test('the winner is first at the finish even when the runner-up scored more', () => {
  const game = table('turbo');
  game.busted.push('c', 'b');
  assert.equal(tournamentStandings(game).find(r => r.id === 'a').place, null);
  game.endedAt = '2026-12-25T18:00:00Z';
  assert.deepEqual(tournamentStandings(game), [
    { id: 'a', place: 1, points: 4 },
    { id: 'b', place: 2, points: 7 },
    { id: 'c', place: 3, points: 1 },
    { id: 'd', place: 4, points: 0 },
    { id: 'e', place: 5, points: -1 }
  ]);
});
