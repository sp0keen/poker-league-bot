'use strict';

const fs = require('node:fs'),
  path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { parseArgs } = require('node:util');

const { WEB_ROOT } = require('../paths');
const { loadLeague } = require('./stats');
const { parseChat } = require('./chat');
const { compileScenario } = require('./scenario');
const { writeStandalone } = require('./standalone');

const assets = {
  'index.html': 'recap-show/index.html',
  'show.css': 'css/league-recap.css',
  'show.js': 'js/league-recap.js',
  'aces.webp': 'img/aces.webp',
};

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

const inside = (root, file) => {
  const rel = path.relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};

function safeMedia(root, source, release, manifest, video = false) {
  const allowed = video
    ? /^media\/[A-Za-z0-9_.-]+\.mp4$/i
    : /^media\/[A-Za-z0-9_.-]+\.(png|jpe?g|webp|gif)$/i;
  if (typeof source !== 'string' || !allowed.test(source)) throw new Error('Invalid private media path');

  const resolved = fs.realpathSync(path.resolve(root, source));
  if (!inside(root, resolved) || !fs.statSync(resolved).isFile())
    throw new Error('Media is outside private source directory');
  if (fs.statSync(resolved).size > (video ? 64 : 20) * 1024 * 1024)
    throw new Error('Media exceeds size limit');

  const body = fs.readFileSync(resolved);
  const name =
    'media/' +
    createHash('sha256').update(body).digest('hex').slice(0, 20) +
    path.extname(resolved).toLowerCase();

  if (!manifest.includes(name)) {
    fs.mkdirSync(path.join(release, 'media'), { recursive: true });
    fs.writeFileSync(path.join(release, name), body);
    manifest.push(name);
  }

  return name;
}

function buildShow(Database, opts) {
  const { year, db, chatFile, scenarioFile, out, cutoff, standalone } = opts;
  if (!Number.isInteger(year) || year < 2015 || year > 9998 || !Number.isFinite(Date.parse(cutoff)))
    throw new Error('Invalid year or cutoff');

  const output = path.resolve(out);
  for (const file of [db, chatFile, scenarioFile])
    if (inside(output, path.resolve(file))) throw new Error('Sources must be outside export tree');

  const league = loadLeague(Database, db, year, cutoff);
  const chat = parseChat(readJson(chatFile), cutoff);
  const scenario = readJson(scenarioFile);
  const { slides, notes } = compileScenario(scenario, league, chat);

  const yearDir = path.join(output, String(year)),
    active = path.join(yearDir, 'active.json');
  const previous = fs.existsSync(active) ? readJson(active) : null;
  if (previous && !/^[a-f0-9]{32}$/.test(previous.key))
    throw new Error('Invalid existing key; preserve the active release');

  const key = previous?.key || randomBytes(16).toString('hex');
  const version = Date.now().toString(36) + '-' + randomBytes(5).toString('hex');
  const release = path.join(yearDir, 'releases', version);
  fs.mkdirSync(release, { recursive: true });

  const manifest = Object.keys(assets);
  for (const [name, source] of Object.entries(assets))
    fs.copyFileSync(path.join(WEB_ROOT, source), path.join(release, name));

  const privateRoot = fs.realpathSync(path.dirname(scenarioFile));
  for (const s of slides)
    for (const item of s.invitations || s.frames || s.posters || []) {
      if (item.image) item.image = safeMedia(privateRoot, item.image, release, manifest);
      if (item.video) item.video = safeMedia(privateRoot, item.video, release, manifest, true);
    }

  const data = {
    year,
    cutoff,
    lastGame: league.lastGame,
    chatLast: chat.metrics.last,
    draft: scenario.draft !== false,
    pageTitle: String(scenario.pageTitle || 'STRC Poker • Общие итоги'),
    editionLabel: String(scenario.editionLabel || 'ИТОГИ ГОДА'),
    slides,
  };

  fs.writeFileSync(
    path.join(release, 'data.js'),
    'window.LEAGUE_SHOW=' +
      JSON.stringify(data).replace(/[\u2028\u2029]/g, c => (c === '\u2028' ? '\\u2028' : '\\u2029')) +
      ';\n'
  );
  manifest.push('data.js');
  fs.writeFileSync(path.join(release, 'manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(
    path.join(release, 'notes.txt'),
    notes.map(n => n.headline + '\n' + n.text).join('\n\n'),
    'utf8'
  );

  const standalonePath = standalone ? writeStandalone(release, data, manifest, standalone) : null;

  const pending = active + '.' + version + '.tmp';
  fs.writeFileSync(pending, JSON.stringify({ key, version }), { mode: 0o600, flag: 'wx' });
  fs.renameSync(pending, active);

  return {
    year,
    version,
    release,
    standalone: standalonePath,
    slides: slides.length,
    totals: league.totals,
    missingPhotos: slides.flatMap(s => s.invitations || []).filter(p => p.photoPending).length,
  };
}

if (require.main === module) {
  try {
    const { values: v } = parseArgs({
      options: {
        year: { type: 'string' },
        db: { type: 'string' },
        chat: { type: 'string' },
        scenario: { type: 'string' },
        out: { type: 'string' },
        'as-of': { type: 'string' },
        standalone: { type: 'string' },
      },
    });

    if (!['year', 'db', 'chat', 'scenario', 'out'].every(k => v[k]))
      throw new Error(
        'Usage: recap:show --year YYYY --db snapshot --chat export.json --scenario scenario.json --out directory [--as-of ISO] [--standalone FILE.html]'
      );

    const r = buildShow(require('better-sqlite3'), {
      year: Number(v.year),
      db: v.db,
      chatFile: v.chat,
      scenarioFile: v.scenario,
      out: v.out,
      cutoff: v['as-of'] || new Date().toISOString(),
      standalone: v.standalone,
    });

    console.log(
      JSON.stringify({
        version: r.version,
        standalone: r.standalone,
        slides: r.slides,
        totals: r.totals,
        missingPhotos: r.missingPhotos,
      })
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}

module.exports = { buildShow };
