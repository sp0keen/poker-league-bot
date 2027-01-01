'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  os = require('node:os');
const { test } = require('node:test');
const { once, EventEmitter } = require('node:events');

const { leagueStats } = require('../src/league-recap/stats');
const { parseChat, quote, invitation } = require('../src/league-recap/chat');
const { compileScenario } = require('../src/league-recap/scenario');
const { startScoreboardServer } = require('../src/scoreboard');

const make = (id, name, place, rebuys, knockouts, points) => ({ id, name, place, rebuys, knockouts, points });
const g = {
  date: '2026-01-01T10:00:00Z',
  endedAt: '2026-01-01T12:00:00Z',
  events: [],
  buyIn: 0,
  chipStack: 1000,
  players: new Map([
    ['1', make('1', 'Alice', 1, 0, 2, 7)],
    ['2', make('2', 'Bob', 2, 1, 0, 2)],
  ]),
};

const stamp = Math.floor(Date.parse('2026-01-01T12:01:00Z') / 1000);
const messages = [
  {
    type: 'message',
    id: 10,
    date: '2026-01-01T15:00:00',
    date_unixtime: String(stamp),
    from: 'Alice',
    text: ['test ', { type: 'bold', text: 'сип' }],
  },
  {
    type: 'message',
    id: 11,
    date: '2026-01-01T15:01:00',
    date_unixtime: String(stamp),
    from: 'Alice',
    poll: { question: 'Go?', total_voters: 2, answers: [{ text: 'Yes', voters: 2 }] },
    text: '',
  },
  {
    type: 'message',
    id: 12,
    date: '2026-01-01T15:01:00',
    date_unixtime: String(stamp),
    from: 'Alice',
    photo: 'not downloaded',
    text: '',
  },
];

test('league aggregates reuse personal report totals and keep coverage', () => {
  const l = leagueStats([g]);

  assert.deepEqual(l.totals, {
    games: 1,
    players: 2,
    participations: 2,
    reentries: 1,
    knockouts: 2,
    entries: 3,
    hours: 2,
    timedGames: 1,
  });
  assert.equal(l.players.get('Alice').points, 7);
  assert.equal(l.players.get('Bob').reentries, 1);
  assert.equal(l.longest.hours, 2);
});

test('chat normalization, source-bound quote, poll and missing photo', () => {
  const chat = parseChat({ messages }, '2026-01-02T00:00:00Z');

  assert.equal(chat.metrics.messages, 3);
  assert.equal(chat.metrics.sip, 1);
  assert.equal(quote(chat, { id: 10, excerpt: 'сип' }).text, 'сип');
  assert.throws(() => quote(chat, { id: 10, excerpt: 'made up' }), /does not match/);

  const post = invitation(chat, { id: 10, title: 'Post', pollId: 11, photoId: 12 });
  assert.equal(post.poll.answers[0].voters, 2);
  assert.equal(post.photoPending, true);
  assert.equal(parseChat({ messages }, '2025-12-31T23:59:59Z').metrics.messages, 0);
});

test('scenario binds metrics, keeps notes private and rejects invalid references', () => {
  const league = leagueStats([g]),
    chat = parseChat({ messages }, '2026-01-02');

  const s = {
    slides: [
      {
        id: 'one',
        type: 'player',
        headline: 'Hello',
        player: 'Alice',
        stats: [{ label: 'Games', ref: 'player.games' }],
        notes: 'Private',
        quotes: [{ id: 10 }],
      },
    ],
  };

  const r = compileScenario(s, league, chat);
  assert.equal(r.slides[0].stats[0].value, 1);
  assert.equal(r.notes[0].text, 'Private');
  assert.equal(r.slides[0].notes, undefined);

  assert.throws(
    () =>
      compileScenario(
        { slides: [{ ...s.slides[0], stats: [{ label: 'Bad', ref: 'player.fake' }] }] },
        league,
        chat
      ),
    /Unknown metric/
  );

  assert.throws(
    () => compileScenario({ slides: [{ ...s.slides[0], player: 'Missing' }] }, league, chat),
    /Missing player/
  );
});

test('show uses existing scoreboard HTTP server and refuses wrong key, private notes, media and methods', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'league-show-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const key = 'a'.repeat(32),
    version = 'test',
    release = path.join(root, '2026', 'releases', version);
  await fs.mkdir(path.join(release, 'media'), { recursive: true });
  await fs.writeFile(path.join(root, '2026', 'active.json'), JSON.stringify({ key, version }));

  const media = 'media/' + 'b'.repeat(20) + '.png';
  const video = 'media/' + 'd'.repeat(20) + '.mp4';
  await fs.writeFile(path.join(release, video), '0123456789');
  await fs.writeFile(
    path.join(release, 'manifest.json'),
    JSON.stringify(['index.html', 'show.js', 'data.js', 'aces.webp', media, video])
  );
  await fs.writeFile(path.join(release, 'index.html'), 'stage');
  await fs.writeFile(path.join(release, 'show.js'), 'ok');
  await fs.writeFile(path.join(release, 'data.js'), 'private show');
  await fs.writeFile(path.join(release, 'aces.webp'), 'image');
  await fs.writeFile(path.join(release, 'notes.txt'), 'private notes');
  await fs.writeFile(path.join(release, media), 'media');

  const server = startScoreboardServer({
    port: 0,
    host: '127.0.0.1',
    gameEvents: new EventEmitter(),
    getActiveGames: () => [],
    botUsername: 'test',
    leagueRecapRoot: root,
  });
  t.after(() => server.close());
  await once(server, 'listening');

  const base = 'http://127.0.0.1:' + server.address().port,
    prefix = '/t/league-recap/2026/';
  for (const file of ['', 'show.js', 'data.js', 'aces.webp', media]) {
    const r = await fetch(base + prefix + key + '/' + file);
    assert.equal(r.status, 200, file);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    await r.arrayBuffer();
  }
  assert.equal((await fetch(base + prefix + key + '/', { method: 'HEAD' })).status, 200);

  const videoUrl = base + prefix + key + '/' + video;
  const part = await fetch(videoUrl, { headers: { Range: 'bytes=2-5' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-type'), 'video/mp4');
  assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await part.text(), '2345');
  assert.equal(await (await fetch(videoUrl, { headers: { Range: 'bytes=-2' } })).text(), '89');
  assert.equal((await fetch(videoUrl, { headers: { Range: 'bytes=11-' } })).status, 416);

  for (const p of [
    prefix,
    prefix + 'c'.repeat(32) + '/',
    prefix + key + '/notes.txt',
    prefix + key + '/manifest.json',
    prefix + key + '/media/no.png',
    prefix + key + '/%2e%2e/active.json',
    prefix + key + '/../../active.json',
  ])
    assert.equal((await fetch(base + p)).status, 404, p);
  assert.equal((await fetch(base + prefix + key + '/', { method: 'POST' })).status, 404);
  assert.equal((await fetch(base + '/t/example')).status, 200);

  await fs.writeFile(
    path.join(root, '2026', 'active.json'),
    JSON.stringify({ key: 'c'.repeat(32), version })
  );
  assert.equal((await fetch(base + prefix + key + '/')).status, 404);
  assert.equal((await fetch(base + prefix + 'c'.repeat(32) + '/')).status, 200);

  await fs.writeFile(path.join(root, '2026', 'active.json'), 'broken');
  assert.equal((await fetch(base + prefix + 'c'.repeat(32) + '/')).status, 404);
  assert.equal((await fetch(base + '/t/example')).status, 200);
});


test('interludes and weather require validated source quotes and a real poll', () => {
  const league = leagueStats([g]),
    chat = parseChat({ messages }, '2026-01-02');

  const weather = {
    id: 'forecast',
    type: 'weather',
    headline: 'Weather',
    punch: 'Parody',
    weather: {
      station: 'Studio',
      conditions: [
        { icon: 'heat', label: 'Heat', value: 'High' },
        { icon: 'storms', label: 'Rain', value: 'Cards' },
        { icon: 'wind', label: 'Wind', value: 'Strong' },
      ],
      warning: 'Warning',
      pollId: 11,
    },
  };
  const interlude = { id: 'cut', type: 'interlude', headline: 'Cut', interlude: 'cut', quotes: [{ id: 10 }] };

  const r = compileScenario({ slides: [interlude, weather] }, league, chat);
  assert.equal(r.slides[0].quotes[0].text, 'test сип');
  assert.equal(r.slides[1].weather.poll.answers[0].voters, 2);
  assert.equal(r.slides[1].weather.poll.question, 'Go?');
  assert.equal(r.slides[1].weather.conditions.length, 3);

  assert.throws(
    () => compileScenario({ slides: [{ ...interlude, quotes: [] }] }, league, chat),
    /Invalid interlude reveal/
  );

  assert.throws(
    () =>
      compileScenario(
        { slides: [{ ...weather, weather: { ...weather.weather, pollId: 999 } }] },
        league,
        chat
      ),
    /Missing poll/
  );

  assert.throws(
    () =>
      compileScenario(
        {
          slides: [
            {
              ...weather,
              weather: {
                ...weather.weather,
                conditions: [{ icon: 'bad', label: 'a', value: 'b' }, ...weather.weather.conditions],
              },
            },
          ],
        },
        league,
        chat
      ),
    /Invalid forecast condition/
  );

  assert.throws(
    () => compileScenario({ slides: [{ ...interlude, id: undefined }] }, league, chat),
    /Invalid slide/
  );
});

test('story frames use only referenced chat messages', () => {
  const chat = parseChat({ messages }, '2026-12-31T23:59:59Z');
  const frame = { title: 'Morning', image: 'media/day.jpg', quotes: [{ id: 10 }] };
  const scenario = { slides: [{ id: 'day', type: 'story', headline: 'Day', frames: [frame] }] };

  const compiled = compileScenario(scenario, {}, chat);
  assert.deepEqual(compiled.slides[0].frames[0].quotes, [quote(chat, { id: 10 })]);

  frame.quotes = [{ id: 999 }];
  assert.throws(() => compileScenario(scenario, {}, chat), /Missing quote/);
});

test('ballot publishes only short excerpts verified against chat', () => {
  const chat = parseChat({ messages }, '2026-12-31T23:59:59Z');
  const posters = Array.from({ length: 4 }, (_, i) => ({
    id: 10,
    title: 'Post ' + i,
    image: 'media/' + i + '.jpg',
    excerpt: 'test',
  }));

  const scenario = { slides: [{ id: 'vote', type: 'ballot', headline: 'Vote', posters }] };
  assert.deepEqual(compileScenario(scenario, {}, chat).slides[0].posters[0], {
    title: 'Post 0',
    image: 'media/0.jpg',
    caption: 'test',
  });

  posters[0].excerpt = 'invented';
  assert.throws(() => compileScenario(scenario, {}, chat), /excerpt/);

  posters.pop();
  assert.throws(() => compileScenario(scenario, {}, chat), /four posters/);
});


test('standalone embeds only curated media; inline data cannot close the script', async t => {
  const { writeStandalone } = require('../src/league-recap/standalone');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'league-standalone-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const release = path.join(root, 'release');
  await fs.mkdir(path.join(release, 'media'), { recursive: true });
  const image = 'media/' + 'a'.repeat(20) + '.jpg';
  const video = 'media/' + 'b'.repeat(20) + '.mp4';
  const paths = ['index.html', 'show.css', 'show.js', 'data.js', 'aces.webp', image, video];
  await fs.copyFile(path.join(__dirname, '../web/recap-show/index.html'), path.join(release, 'index.html'));
  await fs.writeFile(path.join(release, 'show.css'), '.cover{background:url(aces.webp)}');
  await fs.writeFile(path.join(release, 'show.js'), 'window.rendered = true;');
  await fs.writeFile(path.join(release, 'aces.webp'), 'hero');
  await fs.writeFile(path.join(release, image), 'image');
  await fs.writeFile(path.join(release, video), 'video');
  await fs.writeFile(path.join(release, 'notes.txt'), 'PRIVATE NOTES SENTINEL');
  const data = { year: 2026, slides: [{ frames: [{ image }, { video }], headline: '</script><img src=x>' }] };
  const out = path.join(root, 'show.html');
  assert.equal(writeStandalone(release, data, paths, out), out);
  const html = await fs.readFile(out, 'utf8');
  assert.match(html, /data:image\/webp;base64,aGVybw==/);
  assert.match(html, /data:image\/jpeg;base64,aW1hZ2U=/);
  assert.match(html, /data:video\/mp4;base64,dmlkZW8=/);
  assert.doesNotMatch(html, /PRIVATE NOTES SENTINEL|<\/script><img src=x>|src="data.js"|src="show.js"|href="show.css"/);
  assert.match(html, /\\u003c\/script>/);
  assert.deepEqual(data.slides[0].frames, [{ image }, { video }]);
  assert.throws(() => writeStandalone(release, data, paths.filter(p => p !== video), out), /Invalid standalone asset/);
  assert.throws(() => writeStandalone(release, data, paths, path.join(release, 'bad.html')), /outside the release/);
});

// The Git-bundled release is served through the normal scoreboard HTTP server.
test('bundled league recap exposes only published assets and refreshes statistics', async t => {
  const { readData, refreshShow, hashName } = require('../src/league-recap/published');
  const publicRoot = path.resolve(__dirname, '../recap-releases');
  const release = path.join(publicRoot, '2026');
  const data = readData(path.join(release, 'data.js'));
  const bindings = JSON.parse(await fs.readFile(path.join(release, 'bindings.json'), 'utf8'));
  const manifest = JSON.parse(await fs.readFile(path.join(release, 'manifest.json'), 'utf8'));
  assert.equal(data.slides.length, 25);
  const metrics = { games: 12, wins: 3, top3: 4, points: 15, knockouts: 7, reentries: 8, hours: 9 };
  const playerMetrics = new Map([['Test Player', metrics]]);
  // Use one fictional identity for all player bindings in the synthetic season.
  for (const binding of bindings) {
    for (const item of [...binding.stats, ...(binding.replacements || []).flatMap(r => r.refs)]) {
      if (item.player) item.player = hashName('Test Player');
    }
  }
  const league = { totals: { games: 100, reentries: 20, knockouts: 50, hours: 150, entries: 200, players: 12 }, players: playerMetrics, months: [{label:'2026-12',value:100}], lastGame: 1 };
  const updated = refreshShow(data, bindings, league, '2026-12-31T20:59:59.999Z');
  assert.equal(updated.slides.find(s => s.id === 'scale').stats[0].value, 100);
  assert.equal(updated.slides.find(s => s.id === 'vova').stats[0].value, 7);
  assert.match(updated.slides.find(s => s.id === 'vova').punch, /7/);
  assert.deepEqual(updated.slides.find(s => s.id === 'chat-scale'), data.slides.find(s => s.id === 'chat-scale'));
  assert.deepEqual(updated.slides.find(s => s.id === 'volskaya-dec11'), data.slides.find(s => s.id === 'volskaya-dec11'));
  assert.equal(updated.slides.find(s => s.id === 'calendar').chart[0].value, 100);
  const buffer = Buffer.from('window.LEAGUE_SHOW=' + JSON.stringify(updated) + ';');
  const server = startScoreboardServer({port:0,host:'127.0.0.1',gameEvents:new EventEmitter(),getActiveGames:()=>[],botUsername:'test',leagueRecapPublicRoot:publicRoot,leagueRecapPublishedData:new Map([['2026',buffer]])});
  t.after(() => server.close());
  await once(server,'listening');
  const prefix = 'http://127.0.0.1:' + server.address().port + '/t/league-recap/2026/';
  assert.equal((await fetch(prefix)).status,200);
  assert.equal(await (await fetch(prefix+'data.js')).text(),buffer.toString());
  for(const name of manifest) assert.equal((await fetch(prefix+name,{method:'HEAD'})).status,200,name);
  for(const name of ['notes.txt','manifest.json','bindings.json','active.json','../../poker.db','media/no.png','a'.repeat(32)+'/'])
    assert.equal((await fetch(prefix+name)).status,404,name);
  const video=manifest.find(s=>s.endsWith('.mp4'));
  const r=await fetch(prefix+video,{headers:{Range:'bytes=0-9'}});
  assert.equal(r.status,206);
  assert.equal((await r.arrayBuffer()).byteLength,10);
  assert.equal((await fetch(prefix,{method:'POST'})).status,404);
});
