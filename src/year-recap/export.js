const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { parseArgs } = require('node:util');
const { buildReports, readGames } = require('./stats');
const { parseLinks } = require('./links');
const { renderReport } = require('./render');
const { WEB_ROOT } = require('../paths');

const ASSETS = {
  'recap.css': path.join(WEB_ROOT, 'css', 'recap.css'),
  'recap.js': path.join(WEB_ROOT, 'js', 'recap.js'),
  'aces.webp': path.join(WEB_ROOT, 'img', 'aces.webp')
};

function atomicWrite(file, content, mode = 0o644) {
  const temp = path.join(path.dirname(file), `.recap-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, content, { mode, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function writeAssets(directory) {
  for (const [asset, source] of Object.entries(ASSETS)) {
    atomicWrite(path.join(directory, asset), fs.readFileSync(source));
  }
}

function canonical(file) {
  try {
    return fs.realpathSync(file);
  } catch (error) {
    const parent = path.dirname(file);
    if (error.code !== 'ENOENT' || parent === file) throw error;
    return path.join(canonical(parent), path.basename(file));
  }
}

function inside(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function readPrevious(file, year) {
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return new Map();
    throw error;
  }
  const previous = parseLinks(content);
  if (previous.year !== year) throw new Error('Для каждого года нужен свой файл ссылок.');
  const keys = new Map();
  const occupied = new Set();
  for (const [id, url] of previous.urls) {
    const key = new URL(url).pathname.split('/').filter(Boolean).at(-1);
    if (!/^[a-f0-9]{32}$/.test(key) || occupied.has(key)) {
      throw new Error('В предыдущей выгрузке обнаружен некорректный или повторяющийся ключ.');
    }
    keys.set(id, key);
    occupied.add(key);
  }
  return keys;
}

function writeExport(reports, { year, out, links, baseUrl, asOf }) {
  const target = new URL(baseUrl);
  if (target.protocol !== 'https:' || target.username || target.password || target.search || target.hash) {
    throw new Error('Укажите публичный базовый адрес HTTPS без параметров и логина.');
  }
  const base = target.href.replace(/\/+$/, '');
  const publicDir = canonical(path.resolve(out));
  const yearDir = path.join(publicDir, String(year));
  const linksFile = canonical(path.resolve(links));
  const pending = `${linksFile}.pending`;
  const lock = `${linksFile}.lock`;
  if (inside(publicDir, linksFile) || inside(publicDir, canonical(pending)) || inside(publicDir, canonical(lock))) {
    throw new Error('Файл ссылок должен находиться за пределами публичного каталога.');
  }

  fs.mkdirSync(path.dirname(linksFile), { recursive: true });
  const fd = fs.openSync(lock, 'wx', 0o600);
  try {
    const keys = readPrevious(linksFile, year);
    for (const [id, key] of readPrevious(pending, year)) keys.set(id, key);
    fs.mkdirSync(yearDir, { recursive: true });
    if (canonical(yearDir) !== yearDir) throw new Error('Папка года должна быть обычным каталогом.');
    if (!keys.size && fs.readdirSync(yearDir).some(name => /^[a-f0-9]{32}$/.test(name))) {
      throw new Error('Найдены готовые отчёты. Восстановите файл ссылок или укажите пустой каталог для нового выпуска.');
    }

    const occupied = new Set(keys.values());
    const urls = Object.create(null);
    for (const id of reports.keys()) {
      let key = keys.get(id);
      if (!key) {
        do {
          key = randomBytes(16).toString('hex');
        } while (occupied.has(key) || fs.existsSync(path.join(yearDir, key)));
        keys.set(id, key);
        occupied.add(key);
      }
      urls[id] = `${base}/${year}/${key}/`;
    }

    const content = `${JSON.stringify({ year, urls }, null, 2)}\n`;
    atomicWrite(pending, content, 0o600);
    writeAssets(yearDir);
    for (const [id, report] of reports) {
      const directory = path.join(yearDir, keys.get(id));
      fs.mkdirSync(directory, { recursive: true });
      if (canonical(directory) !== directory) throw new Error('Папка отчёта должна быть обычным каталогом.');
      atomicWrite(path.join(directory, 'index.html'), renderReport(report, { year, asOf, url: urls[id] }));
    }
    fs.renameSync(pending, linksFile);
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}

function exportRecap(Database, options) {
  const { db: snapshot, year, out } = options;
  if (!Number.isInteger(year) || year < 2015 || year > 9998) throw new Error('Укажите год в формате ГГГГ.');
  if (!Number.isFinite(Date.parse(options.asOf))) throw new Error('Укажите корректную дату выгрузки.');
  const source = canonical(path.resolve(snapshot));
  if (inside(canonical(path.resolve(out)), source)) {
    throw new Error('Снимок БД должен находиться за пределами публичного каталога.');
  }
  const links = canonical(path.resolve(options.links));
  if ([links, `${links}.pending`, `${links}.lock`].includes(source)) throw new Error('Пути к БД и файлу ссылок должны различаться.');

  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    const reports = buildReports(readGames(db, year));
    if (!reports.size) return 0;
    writeExport(reports, options);
    return reports.size;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try {
    const { values } = parseArgs({ options: {
      db: { type: 'string' }, out: { type: 'string' }, links: { type: 'string' },
      'base-url': { type: 'string' }, year: { type: 'string' }, 'as-of': { type: 'string' }
    } });
    if (!['db', 'out', 'links', 'base-url', 'year'].every(key => values[key])) {
      throw new Error('Использование: node year-recap/export.js --db <снимок> --out <публичная папка> --links <закрытый JSON> --base-url <HTTPS-адрес> --year <год> [--as-of <ISO-дата>]');
    }
    const Database = require('better-sqlite3');
    const total = exportRecap(Database, {
      ...values, year: Number(values.year), baseUrl: values['base-url'], asOf: values['as-of'] || new Date().toISOString()
    });
    console.log(total ? `Готово отчётов: ${total}.` : 'За выбранный год нет сохранённых результатов. Файлы выгрузки не изменены.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { exportRecap, writeAssets };
