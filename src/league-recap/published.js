'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { loadLeague } = require('./stats');

const hashName = name => crypto.createHash('sha256').update(name).digest('hex');
const readData = file => {
  const match = /^window\.LEAGUE_SHOW=([\s\S]+);\s*$/.exec(fs.readFileSync(file, 'utf8'));
  if (!match) throw new Error('Invalid compiled show');
  return JSON.parse(match[1]);
};

function refreshShow(data, bindings, league, cutoff) {
  const players = new Map([...league.players].map(([name, metrics]) => [hashName(name), metrics]));
  const metric = ref => {
    const [scope, field, ...rest] = ref.ref.split('.');
    const obj = scope === 'league' ? league.totals : scope === 'record' ? league.longest : scope === 'player' ? players.get(ref.player) : null;
    if (rest.length || !obj || !Object.hasOwn(obj, field) || !Number.isFinite(obj[field])) throw new Error('Missing published metric ' + ref.ref);
    return obj[field];
  };
  const show = structuredClone(data);
  const slides = new Map(show.slides.map(s => [s.id, s]));
  for (const binding of bindings) {
    const slide = slides.get(binding.id);
    if (!slide) throw new Error('Unknown published slide');
    for (const item of binding.stats || []) {
      if (!slide.stats[item.index]) throw new Error('Unknown published statistic');
      slide.stats[item.index].value = metric(item);
    }
    if (binding.months) slide.chart = league.months;
    for (const item of binding.replacements || []) {
      const values = item.refs.map(metric);
      if (values.every((v, i) => v === item.baseline[i])) continue;
      if (!['headline', 'sub', 'punch', 'kicker'].includes(item.field) || typeof slide[item.field] !== 'string' || !slide[item.field].includes(item.from))
        throw new Error('Invalid published text binding');
      slide[item.field] = slide[item.field].replace(item.from, item.template.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)])));
    }
  }
  show.lastGame = league.lastGame;
  show.cutoff = cutoff;
  return show;
}

function preparePublishedShows(Database, root, dbFile, log = console, now = Date.now()) {
  const result = new Map();
  if (!fs.existsSync(root)) return result;
  for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory() || !/^\d{4}$/.test(dir.name)) continue;
    const year = Number(dir.name), release = path.join(root, dir.name);
    try {
      const data = readData(path.join(release, 'data.js'));
      if (data.year !== year) throw new Error('Published year mismatch');
      const bindings = JSON.parse(fs.readFileSync(path.join(release, 'bindings.json'), 'utf8'));
      const cutoff = new Date(Math.min(now, Date.UTC(year + 1, 0, 1) - 3 * 3600000 - 1)).toISOString();
      const league = loadLeague(Database, dbFile, year, cutoff);
      const refreshed = refreshShow(data, bindings, league, cutoff);
      result.set(dir.name, Buffer.from('window.LEAGUE_SHOW=' + JSON.stringify(refreshed).replace(/[\u2028\u2029]/g, c => c === '\u2028' ? '\\u2028' : '\\u2029') + ';\n'));
      log.log('League recap ' + year + ': refreshed from database, ' + league.totals.games + ' games');
    } catch (error) {
      // The authorized bundled snapshot remains available; never stop the bot.
      log.error('League recap ' + year + ': using bundled snapshot; ' + error.message);
    }
  }
  return result;
}
module.exports = { preparePublishedShows, refreshShow, readData, hashName };
