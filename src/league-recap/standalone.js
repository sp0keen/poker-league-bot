'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const mime = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4'
};

const serialize = data => JSON.stringify(data).replace(/[<\u2028\u2029]/g, c =>
  '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
);

// Only the curated release is embedded. The original chat, notes, DB, manifest and key stay outside.
function writeStandalone(release, data, manifest, file) {
  const target = path.resolve(file);
  const rel = path.relative(release, target);
  if (!/\.html$/i.test(target) || rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)))
    throw new Error('Standalone must be an HTML file outside the release');
  const allowed = new Set(manifest);
  const asset = name => {
    if (!allowed.has(name) || (name !== 'aces.webp' && !/^media\/[a-f0-9]{20}\.(png|jpe?g|webp|gif|mp4)$/.test(name)))
      throw new Error('Invalid standalone asset ' + name);
    return 'data:' + mime[path.extname(name)] + ';base64,' + fs.readFileSync(path.join(release, name)).toString('base64');
  };

  const copy = structuredClone(data);
  for (const slide of copy.slides) {
    for (const item of slide.invitations || slide.frames || slide.posters || []) {
      if (item.image) item.image = asset(item.image);
      if (item.video) item.video = asset(item.video);
    }
  }

  const hero = asset('aces.webp');
  const css = fs.readFileSync(path.join(release, 'show.css'), 'utf8').replaceAll('url(aces.webp)', 'url(' + hero + ')');
  const script = fs.readFileSync(path.join(release, 'show.js'), 'utf8');
  if (/<\/style/i.test(css) || /<\/script/i.test(script)) throw new Error('Unsafe inline template');
  let html = fs.readFileSync(path.join(release, 'index.html'), 'utf8');
  const replace = (needle, replacement) => {
    if (!html.includes(needle)) throw new Error('Standalone template mismatch: ' + needle);
    html = html.replace(needle, () => replacement);
  };
  replace('href="aces.webp"', 'href="' + hero + '"');
  replace('<link rel="stylesheet" href="show.css" />', '<style>\n' + css + '\n</style>');
  replace('<script defer src="data.js"></script>', '');
  replace('<script defer src="show.js"></script>', '');
  replace('</body>', '<script>window.LEAGUE_SHOW=' + serialize(copy) + ';</script>\n<script>\n' + script + '\n</script>\n</body>');

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const pending = target + '.' + randomBytes(5).toString('hex') + '.tmp';
  fs.writeFileSync(pending, html, { mode: 0o600, flag: 'wx' });
  fs.renameSync(pending, target);
  return target;
}

module.exports = { writeStandalone, serialize };
