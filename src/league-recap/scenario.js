'use strict';

const { quote, invitation, pollById } = require('./chat');

const kinds = new Set([
  'title',
  'stat',
  'trend',
  'comparison',
  'quote',
  'gallery',
  'player',
  'finale',
  'interlude',
  'weather',
  'story',
  'ballot',
]);
const weatherIcons = new Set(['heat', 'storms', 'wind', 'drinks', 'pressure']);
const interludeVariants = new Set(['cut', 'search']);

function compileWeather(chat, spec) {
  if (
    !spec ||
    typeof spec.warning !== 'string' ||
    !spec.warning.trim() ||
    typeof spec.station !== 'string' ||
    !Array.isArray(spec.conditions) ||
    spec.conditions.length < 3 ||
    spec.conditions.length > 6
  )
    throw new Error('Invalid weather segment');

  const conditions = spec.conditions.map(c => {
    if (
      !c ||
      !weatherIcons.has(c.icon) ||
      typeof c.label !== 'string' ||
      typeof c.value !== 'string' ||
      !c.label.trim() ||
      !c.value.trim()
    )
      throw new Error('Invalid forecast condition');
    return { icon: c.icon, label: c.label, value: c.value };
  });

  return {
    station: spec.station,
    conditions,
    warning: spec.warning,
    ticker: String(spec.ticker || ''),
    poll: pollById(chat, spec.pollId),
  };
}

const slug = /^[a-z][a-z0-9-]{0,62}$/;

function compileScenario(scenario, league, chat) {
  if (!Array.isArray(scenario?.slides) || !scenario.slides.length) throw new Error('Scenario has no slides');

  const ids = new Set(),
    playerNames = new Set();

  const metric = (ref, player) => {
    if (typeof ref !== 'string') throw new Error('Invalid metric reference');
    const [scope, name, ...rest] = ref.split('.');
    const data =
      scope === 'league'
        ? league.totals
        : scope === 'chat'
          ? chat.metrics
          : scope === 'player'
            ? player
            : scope === 'record'
              ? league.longest
              : null;

    if (
      rest.length ||
      !data ||
      !Object.hasOwn(data, name) ||
      typeof data[name] !== 'number' ||
      !Number.isFinite(data[name])
    )
      throw new Error('Unknown metric ' + ref);
    return data[name];
  };

  const notes = [];
  const slides = scenario.slides.map(s => {
    if (
      typeof s.id !== 'string' ||
      !slug.test(s.id) ||
      ids.has(s.id) ||
      !kinds.has(s.type) ||
      typeof s.headline !== 'string'
    )
      throw new Error('Invalid slide ' + s.id);
    ids.add(s.id);

    const player = s.player ? league.players.get(s.player) : null;
    if (s.player && !player) throw new Error('Missing player ' + s.player);
    if (s.type === 'player') {
      if (!player || playerNames.has(s.player)) throw new Error('Duplicate or missing individual player');
      playerNames.add(s.player);
    }

    const result = {
      id: s.id,
      type: s.type,
      section: String(s.section || ''),
      headline: s.headline,
      sub: String(s.sub || ''),
      kicker: String(s.kicker || ''),
      punch: String(s.punch || ''),
      player: s.displayName || null,
      stats: (s.stats || []).map(m => ({
        label: String(m.label),
        value: metric(m.ref, player),
        suffix: String(m.suffix || ''),
      })),
      quotes: (s.quotes || []).map(q => quote(chat, q)),
      chart:
        s.chart === 'months'
          ? league.months
          : s.chart === 'chat'
            ? (chat.metrics.chatLeaders || []).slice(0, 5)
            : null,
      invitations: s.type === 'gallery' ? (s.invitations || []).map(x => invitation(chat, x)) : null,
      weather: s.type === 'weather' ? compileWeather(chat, s.weather) : null,
      interlude: s.type === 'interlude' ? String(s.interlude || 'cut') : null,
    };

    if (
      s.type === 'interlude' &&
      (!interludeVariants.has(result.interlude) || (!result.punch && !result.quotes.length))
    )
      throw new Error('Invalid interlude reveal');
    if (s.type === 'weather' && !result.punch) throw new Error('Weather warning requires a punchline');
    if (s.type === 'gallery' && !result.invitations.length) throw new Error('Gallery is empty');

    if (s.type === 'ballot') {
      if (!Array.isArray(s.posters) || s.posters.length !== 4) throw new Error('Expected four posters');
      result.posters = s.posters.map(p => {
        if (!p?.image || !p.title || !p.excerpt?.trim() || p.excerpt.length > 80)
          throw new Error('Invalid poster');
        return { image: p.image, title: String(p.title), caption: quote(chat, p).text };
      });
    }

    if (s.type === 'story') {
      if (!Array.isArray(s.frames) || !s.frames.length) throw new Error('Story is empty');
      result.frames = s.frames.map(frame => {
        if (
          !frame?.title ||
          Boolean(frame.image) === Boolean(frame.video) ||
          !Array.isArray(frame.quotes) ||
          !frame.quotes.length
        )
          throw new Error('Invalid story frame');
        const media = frame.video ? { video: frame.video } : { image: frame.image };
        return { title: String(frame.title), ...media, quotes: frame.quotes.map(q => quote(chat, q)) };
      });
    }

    notes.push({ id: s.id, headline: s.headline, text: String(s.notes || '') });
    return result;
  });

  return { slides, notes };
}

module.exports = { compileScenario };
