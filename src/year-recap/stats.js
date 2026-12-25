const { NOMINAL_CHIP_STACK, prizeBreakdown } = require('../chipStructure');
const { financialResult } = require('../finance');

const TIME_ZONE = 'Europe/Moscow';
const calendar = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, year: 'numeric', month: 'numeric', weekday: 'short'
});

function readGames(db, year) {
  // The oldest backups can predate the optional history columns.
  const columns = db.prepare('PRAGMA table_info(games)').all().map(row => row.name);
  const endedAt = columns.includes('ended_at') ? 'g.ended_at' : 'NULL';
  const log = columns.includes('events_log') ? 'g.events_log' : 'NULL';
  const buyIn = columns.includes('buy_in') ? 'g.buy_in' : '0';
  const chipStack = columns.includes('chip_stack') ? 'g.chip_stack' : String(NOMINAL_CHIP_STACK);
  const recordedAt = `COALESCE(NULLIF(${endedAt}, ''), g.date)`;
  const rows = db.prepare(`
    SELECT g.id, g.date, ${endedAt} AS ended_at, ${log} AS events_log,
           ${buyIn} AS buy_in, ${chipStack} AS chip_stack,
           r.telegram_id, r.player_name, r.place, r.rebuys, r.knockouts, r.total_points
    FROM games g JOIN results r ON r.game_id = g.id
    WHERE julianday(${recordedAt}) >= julianday(?) AND julianday(${recordedAt}) < julianday(?)
    ORDER BY julianday(g.date), g.id, r.rowid
  `).iterate(`${year - 1}-12-31T21:00:00Z`, `${year}-12-31T21:00:00Z`);

  const games = new Map();
  for (const row of rows) {
    if (!games.has(row.id)) {
      games.set(row.id, {
        date: row.date,
        endedAt: row.ended_at,
        events: parseEvents(row.events_log),
        buyIn: row.buy_in,
        chipStack: row.chip_stack,
        players: new Map()
      });
    }
    const id = String(row.telegram_id);
    games.get(row.id).players.set(id, {
      id, name: row.player_name, place: row.place, rebuys: row.rebuys,
      knockouts: row.knockouts, points: row.total_points
    });
  }
  return [...games.values()];
}

function parseEvents(raw) {
  try {
    const events = JSON.parse(raw);
    return Array.isArray(events) && events.every(event => event && typeof event.type === 'string')
      ? events : null;
  } catch {
    return null;
  }
}

function participationMs(game, player) {
  const start = Date.parse(game.date);
  const end = Date.parse(game.endedAt);
  if (!game.events?.length || !Number.isFinite(start) || !(end > start)) return null;

  const events = game.events.filter(event =>
    String(event.id) === player.id && ['JOIN', 'REBUY', 'BUST'].includes(event.type));
  let joinedAt = events[0]?.type === 'JOIN' ? null : start;
  let previousAt = start;
  let total = 0;
  let rebuys = 0;

  for (const [index, event] of events.entries()) {
    const at = Date.parse(event.at);
    if (!Number.isFinite(at) || at < previousAt || at > end) return null;
    previousAt = at;
    if (event.type === 'BUST') {
      if (joinedAt === null) return null;
      total += at - joinedAt;
      joinedAt = null;
      continue;
    }
    if (joinedAt !== null || (event.type === 'JOIN' && index !== 0)) return null;
    joinedAt = at;
    if (event.type === 'REBUY') rebuys++;
  }

  if (rebuys !== player.rebuys || (joinedAt !== null) !== (player.place === 1)) return null;
  return joinedAt === null ? total : total + end - joinedAt;
}

function increment(counts, key) {
  counts.set(key, (counts.get(key) || 0) + 1);
}

function leaders(counts) {
  if (!counts.size) return null;
  const count = Math.max(...counts.values());
  return { count, keys: [...counts.keys()].filter(key => counts.get(key) === count) };
}

function seasonShift(results) {
  if (results.length < 8) return null;
  const size = Math.min(8, Math.floor(results.length / 2));
  const podiums = rows => rows.filter(row => row.place <= 3).length;
  const first = podiums(results.slice(0, size));
  const last = podiums(results.slice(-size));
  if (Math.abs(first - last) < Math.ceil(size / 2)) return null;
  return { size, first, last };
}

function playingStyle(results) {
  if (results.length < 5) return null;
  const candidates = [
    { type: 'no-reentry', count: results.filter(row => row.rebuys === 0).length },
    { type: 'knockout', count: results.filter(row => row.knockouts > 0).length }
  ].sort((a, b) => b.count - a.count);
  return candidates[0].count / results.length >= 0.7 ? candidates[0] : null;
}

function buildReports(games) {
  const history = new Map();
  for (const game of games) {
    const buyIn = game.buyIn ?? 0;
    const chipStack = game.chipStack ?? NOMINAL_CHIP_STACK;
    const entries = [...game.players.values()].reduce((total, player) => total + 1 + player.rebuys, 0);
    const chipPrizes = prizeBreakdown(chipStack * entries, game.players.size);
    const rubPrizes = buyIn > 0 ? prizeBreakdown(buyIn * entries, game.players.size) : [];
    for (const player of game.players.values()) {
      if (!history.has(player.id)) history.set(player.id, []);
      history.get(player.id).push({
        game, player,
        chipsInvested: chipStack * (1 + player.rebuys),
        chipsWon: chipPrizes[player.place - 1]?.amount ?? 0,
        rubInvested: buyIn * (1 + player.rebuys),
        rubWon: rubPrizes[player.place - 1]?.amount ?? 0
      });
    }
  }

  function opponentNames(counts) {
    const top = leaders(counts);
    return top && {
      count: top.count,
      names: top.keys.map(id => history.get(id).at(-1).player.name).sort((a, b) => a.localeCompare(b, 'ru'))
    };
  }

  const reports = new Map();
  for (const [id, entries] of history) {
    const months = new Map();
    const weekdays = new Map();
    const places = new Map();
    const opponents = new Map();
    const knockedOut = new Map();
    const knockedBy = new Map();
    let ms = 0;
    let timedGames = 0;
    let chipsInvested = 0;
    let chipsWon = 0;
    let rubInvested = 0;
    let rubWon = 0;

    const results = entries.map(entry => {
      const { game, player } = entry;
      chipsInvested += entry.chipsInvested;
      chipsWon += entry.chipsWon;
      rubInvested += entry.rubInvested;
      rubWon += entry.rubWon;
      const { month, weekday } = Object.fromEntries(calendar.formatToParts(new Date(game.date))
        .map(part => [part.type, part.value]));
      increment(months, Number(month));
      increment(weekdays, weekday);
      increment(places, player.place);
      const duration = participationMs(game, player);
      if (duration !== null) {
        ms += duration;
        timedGames++;
      }

      for (const opponent of game.players.keys()) {
        if (opponent !== id) increment(opponents, opponent);
      }
      for (const event of game.events || []) {
        if (event.type !== 'BUST' || !event.by) continue;
        const victim = String(event.id);
        const by = String(event.by);
        if (victim === by || !game.players.has(victim) || !game.players.has(by)) continue;
        if (victim === id) increment(knockedBy, by);
        if (by === id) increment(knockedOut, victim);
      }
      return { date: game.date, place: player.place, points: player.points, knockouts: player.knockouts, rebuys: player.rebuys };
    });

    const bestPlace = results.reduce((best, row) => row.place < best.place ? row : best);
    const ideal = [...results].sort((a, b) => b.points - a.points || b.knockouts - a.knockouts || a.place - b.place)[0];
    reports.set(id, {
      name: entries.at(-1).player.name,
      count: results.length,
      wins: places.get(1) || 0,
      topThree: results.filter(row => row.place <= 3).length,
      places: [...places].sort(([a], [b]) => a - b),
      bestPlace,
      results,
      time: { ms, count: timedGames },
      roi: {
        chips: financialResult(chipsWon, chipsInvested).roi,
        rub: financialResult(rubWon, rubInvested).roi
      },
      calendar: {
        month: leaders(months),
        weekday: leaders(weekdays),
        monthlyCounts: Array.from({ length: 12 }, (_, index) => months.get(index + 1) || 0)
      },
      shift: seasonShift(results),
      style: playingStyle(results),
      ideal,
      opponents: {
        count: opponents.size,
        top: opponentNames(opponents),
        meetings: [...opponents].map(([key, count]) => ({ name: history.get(key).at(-1).player.name, count }))
      },
      duels: { knockedOut: opponentNames(knockedOut), knockedBy: opponentNames(knockedBy) }
    });
  }
  return reports;
}

module.exports = { TIME_ZONE, readGames, participationMs, buildReports };
