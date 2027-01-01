'use strict';

const { readGames, buildReports, TIME_ZONE } = require('../year-recap/stats');

const monthFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
});

const sum = (rows, key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);

function leagueStats(games) {
  const reports = buildReports(games);
  const players = new Map();
  for (const [id, r] of reports) {
    if (players.has(r.name)) throw new Error('Duplicate player name; select a stable identity before export');
    players.set(r.name, {
      games: r.count,
      wins: r.wins,
      top3: r.topThree,
      points: sum(r.results, 'points'),
      knockouts: sum(r.results, 'knockouts'),
      reentries: sum(r.results, 'rebuys'),
      hours: Math.round((r.time.ms / 3600000) * 10) / 10,
      timed: r.time.count,
    });
  }

  const metrics = [...players.values()];
  const totals = {
    games: games.length,
    players: players.size,
    participations: sum(metrics, 'games'),
    reentries: sum(metrics, 'reentries'),
    knockouts: sum(metrics, 'knockouts'),
    entries: 0,
    hours: 0,
    timedGames: 0,
  };
  totals.entries = totals.participations + totals.reentries;

  const months = new Map(),
    durations = [];
  for (const g of games) {
    const month = monthFormat.format(new Date(g.date));
    months.set(month, (months.get(month) || 0) + 1);

    const start = Date.parse(g.date),
      end = Date.parse(g.endedAt);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start)
      durations.push({ date: g.date, ms: end - start });
  }

  totals.hours = Math.round((sum(durations, 'ms') / 3600000) * 10) / 10;
  totals.timedGames = durations.length;
  const longest = durations.sort((a, b) => b.ms - a.ms)[0];

  return {
    totals,
    players,
    months: [...months].map(([label, value]) => ({ label, value })),
    longest: longest ? { date: longest.date, hours: Math.round((longest.ms / 3600000) * 100) / 100 } : null,
    lastGame: games.reduce((latest, g) => Math.max(latest, Date.parse(g.endedAt || g.date) || 0), 0) || null,
  };
}

function loadLeague(Database, file, year, cutoff) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const games = readGames(db, year).filter(g => Date.parse(g.endedAt || g.date) <= Date.parse(cutoff));
    if (!games.length) throw new Error('No finished tournaments in selected period');
    return leagueStats(games);
  } finally {
    db.close();
  }
}

module.exports = { leagueStats, loadLeague };
