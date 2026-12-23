const fs = require('node:fs');
const path = require('node:path');
const { exportRecap } = require('./export');
const { loadRecapLinks } = require('./links');

const YEAR_RECAP_ENABLED = true;
const YEAR = 2026;
const URL_PATH = '/t/recap';
const STORAGE = '.recap-production';
const ASSET_TYPES = {
  'recap.css': 'text/css; charset=utf-8',
  'recap.js': 'text/javascript; charset=utf-8',
  'aces.webp': 'image/webp'
};

function prepareRecap(Database, env, root, log = console) {
  if (!YEAR_RECAP_ENABLED) return {};

  // Сохраняем поддержку отдельного хостинга и явного файла ссылок.
  if (env.YEAR_RECAP_LINKS_FILE) {
    return { links: loadRecapLinks(env.YEAR_RECAP_LINKS_FILE, log.error) };
  }
  if (!env.SCOREBOARD_URL) return {};

  const storage = path.join(root, STORAGE);
  const out = path.join(storage, 'site');
  const linksFile = path.join(storage, `recap-${YEAR}.json`);
  try {
    const count = exportRecap(Database, {
      year: YEAR,
      db: path.join(root, 'poker.db'),
      out,
      links: linksFile,
      baseUrl: env.SCOREBOARD_URL.replace(/\/+$/, '') + URL_PATH,
      asOf: new Date().toISOString()
    });
    log.log(`Recap ${YEAR}: готово отчётов — ${count}`);
    return { out, links: count ? loadRecapLinks(linksFile, log.error) : null };
  } catch (error) {
    log.error(`Recap ${YEAR}: ошибка сборки — ${error.message}`);
    return { out, links: fs.existsSync(linksFile) ? loadRecapLinks(linksFile, log.error) : null };
  }
}

function serveRecap(root, req, res, pathname) {
  if (!root || !pathname.startsWith(URL_PATH + '/')) return false;
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
  const match = pathname.slice(URL_PATH.length).match(
    /^\/(\d{4})\/(?:(recap\.css|recap\.js|aces\.webp)|([a-f0-9]{32})\/(?:index\.html)?)$/
  );
  if (!match || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(404, headers).end();
    return true;
  }

  const [, year, asset, key] = match;
  const file = asset ? path.join(root, year, asset) : path.join(root, year, key, 'index.html');
  fs.readFile(file, (error, content) => {
    if (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500, headers).end();
      return;
    }
    res.writeHead(200, {
      ...headers,
      'Content-Type': asset ? ASSET_TYPES[asset] : 'text/html; charset=utf-8',
      'Content-Length': content.length
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  });
  return true;
}

module.exports = { prepareRecap, serveRecap };
