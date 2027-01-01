'use strict';

const fs = require('node:fs/promises'),
  path = require('node:path'),
  crypto = require('node:crypto');

const PREFIX = '/t/league-recap/';
const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; font-src 'self'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

const types = {
  '.mp4': 'video/mp4',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const rootAssets = new Set(['index.html', 'show.css', 'show.js', 'data.js', 'aces.webp']);

const inside = (base, file) => {
  const r = path.relative(base, file);
  return r !== '' && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r);
};

function deny(res) {
  res.writeHead(404, headers).end();
}

async function streamVideo(file, req, res) {
  const { size } = await fs.stat(file);
  const response = { ...headers, 'Content-Type': types['.mp4'], 'Accept-Ranges': 'bytes' };

  let start = 0,
    end = size - 1;
  const range = req.method === 'GET' && req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
    }
    if (!match || start > end)
      return res.writeHead(416, { ...response, 'Content-Range': 'bytes */' + size }).end();
    response['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  }

  res.writeHead(range ? 206 : 200, { ...response, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD' || !size) return res.end();

  const stream = require('node:fs').createReadStream(file, { start, end });
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy()).pipe(res);
}

const assetPattern = '(index\\.html|show\\.css|show\\.js|data\\.js|aces\\.webp|media/[a-f0-9]{20}\\.(?:png|jpe?g|webp|gif|mp4))?';
const publicPattern = new RegExp('^(\\d{4})/' + assetPattern + '$');
const privatePattern = new RegExp('^(\\d{4})/([a-f0-9]{32})/' + assetPattern + '$');

async function serveRelease(base, expected, name, req, res, liveData) {
  const release = await fs.realpath(expected);
  if (release !== expected || !inside(base, release)) return deny(res);

  const manifestPath = await fs.realpath(path.join(release, 'manifest.json'));
  if (manifestPath !== path.join(release, 'manifest.json')) return deny(res);
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (
    !Array.isArray(manifest) ||
    !manifest.includes(name) ||
    (!rootAssets.has(name) && !name.startsWith('media/'))
  )
    return deny(res);

  const file = await fs.realpath(path.join(release, name));
  if (file !== path.join(release, name) || !inside(release, file)) return deny(res);
  if (name.endsWith('.mp4')) return await streamVideo(file, req, res);

  const data = name === 'data.js' && liveData ? liveData : await fs.readFile(file);
  res.writeHead(200, {
    ...headers,
    'Content-Type': types[path.extname(name)],
    'Content-Length': data.length,
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function serveLeagueRecap(root, req, res, pathname, publicRoot, publishedData) {
  if (!pathname.startsWith(PREFIX)) return false;
  const suffix = pathname.slice(PREFIX.length);
  const published = suffix.match(publicPattern);
  const privateMatch = suffix.match(privatePattern);
  if (!['GET', 'HEAD'].includes(req.method) || (!published && !privateMatch)) {
    deny(res);
    return true;
  }

  (async () => {
    try {
      if (published) {
        if (!publicRoot) return deny(res);
        const [, year, name = 'index.html'] = published;
        const base = await fs.realpath(publicRoot);
        return await serveRelease(base, path.join(base, year), name, req, res, publishedData?.get(year));
      }

      if (!root) return deny(res);
      const [, year, key, name = 'index.html'] = privateMatch;
      const base = await fs.realpath(root);
      const yearDir = path.join(base, year);
      const activePath = await fs.realpath(path.join(yearDir, 'active.json'));
      if (activePath !== path.join(yearDir, 'active.json')) return deny(res);

      const active = JSON.parse(await fs.readFile(activePath, 'utf8'));
      if (
        !/^[a-f0-9]{32}$/.test(active.key) ||
        !crypto.timingSafeEqual(Buffer.from(key), Buffer.from(active.key)) ||
        !/^[a-z0-9-]{1,64}$/.test(active.version)
      )
        return deny(res);

      return await serveRelease(base, path.join(yearDir, 'releases', active.version), name, req, res);
    } catch {
      deny(res);
    }
  })();

  return true;
}

module.exports = { serveLeagueRecap };
