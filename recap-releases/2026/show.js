'use strict';

(() => {
  const data = window.LEAGUE_SHOW;
  const $ = id => document.getElementById(id);
  const stage = $('slide'),
    deck = $('deck'),
    menu = $('menu'),
    blackout = $('blackout'),
    zoom = $('poster-zoom');

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = String(text);
    return node;
  };

  const fmt = n => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(n);

  const date = v => {
    if (!v) return '';
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(v)) {
      const [y, m, d] = v.slice(0, 10).split('-');
      return d + '.' + m + '.' + y;
    }

    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(v));
  };

  if (!data?.slides?.length) {
    stage.append(el('h1', '', 'Нет готового выпуска'));
    return;
  }

  let pos = 0,
    revealed = false,
    panel = 0;
  try {
    const saved = Number(sessionStorage.getItem('league-pos:' + location.pathname));
    if (Number.isInteger(saved) && saved >= 0 && saved < data.slides.length) pos = saved;
  } catch {}

  const updateEdition = () => {
    if (data.pageTitle) document.title = data.pageTitle;
    if (data.editionLabel) document.getElementById('edition-label').textContent = data.editionLabel;
    const year = String(data.year);
    $('edition').setAttribute('aria-label', year);
    $('edition').replaceChildren(
      ...Array.from(year, (digit, i) => {
        const card = el('span', 'year-card', digit);
        card.dataset.suit = '♠♥♣♦'[i];
        return card;
      })
    );
  };

  function statBlock(s) {
    const grid = el('div', 'stats');

    for (const item of s.stats) {
      const card = el('div', 'metric');
      card.append(el('span', 'label', item.label));
      const n = el('span', 'number', fmt(item.value));
      if (item.suffix) n.append(el('span', 'suffix', item.suffix));
      card.append(n);
      grid.append(card);
    }

    return grid;
  }

  function quoteBlock(quotes) {
    const wrap = el('div', 'quotes');

    for (const q of quotes) {
      const box = el('blockquote', 'quote-box');
      box.append(
        el('p', '', '«' + q.text + '»'),
        el('cite', '', q.author + ' · ' + date(q.date) + (q.excerpt ? ' · фрагмент' : ''))
      );
      wrap.append(box);
    }

    return wrap;
  }

  function chart(rows) {
    const container = el('div', 'chart');
    const max = Math.max(1, ...rows.map(r => r.value));

    for (const r of rows) {
      const row = el('div', 'barrow'),
        track = el('div', 'bartrack'),
        fill = el('div', 'barfill');
      fill.style.width = (100 * r.value) / max + '%';
      track.append(fill);
      row.append(el('span', '', r.label), track, el('b', '', fmt(r.value)));
      container.append(row);
    }

    return container;
  }

  function gallery(s) {
    const grid = el('div', 'gallery'),
      list = el('div', 'posters'),
      detail = el('div', 'detail'),
      buttons = [];

    function select(index) {
      panel = index;
      const item = s.invitations[index];
      buttons.forEach((b, i) => b.setAttribute('aria-current', String(i === index)));
      detail.replaceChildren(
        el('div', 'meta', date(item.date) + ' · ОРИГИНАЛЬНЫЙ ПОСТ'),
        el('h2', '', item.title)
      );

      if (item.image) {
        const b = el('button', 'image-button');
        b.type = 'button';
        b.setAttribute('aria-label', 'Увеличить афишу: ' + item.title);
        const img = el('img');
        img.src = item.image;
        img.alt = item.title;
        b.append(img, el('span', '', '⛶ Увеличить афишу'));
        b.addEventListener('click', () => {
          const enlarged = $('zoom-image');
          enlarged.src = item.image;
          enlarged.alt = item.title;
          $('zoom-caption').textContent = item.title;
          zoom.hidden = false;
          $('zoom-close').focus();
        });
        detail.append(b);
      } else if (item.photoPending)
        detail.append(el('p', 'pending', 'Оригинальную афишу предстоит добавить из архива.'));

      detail.append(el('p', '', item.text));
      if (item.poll) {
        const poll = el('div', 'poll');
        poll.append(el('h2', '', 'Опрос'), el('p', '', item.poll.question));
        for (const answer of item.poll.answers)
          poll.append(
            el('p', '', answer.text + (Number.isInteger(answer.voters) ? ' — ' + answer.voters : ''))
          );
        detail.append(poll);
      }

      detail.scrollTop = 0;
    }

    s.invitations.forEach((p, i) => {
      const b = el('button', 'poster');
      b.type = 'button';
      b.append(el('b', '', date(p.date)), el('span', '', p.title));
      if (p.image) {
        const im = el('img');
        im.src = p.image;
        im.alt = '';
        b.append(im);
      }

      b.addEventListener('click', () => select(i));
      buttons.push(b);
      list.append(b);
    });

    grid.append(list, detail);
    select(Math.min(panel, s.invitations.length - 1));
    return grid;
  }

  const revealNeeded = s => Boolean(s.punch || (s.type === 'interlude' && s.quotes?.length));

  function interlude(s) {
    if (s.kicker) stage.append(el('p', 'interlude-cap', s.kicker));
    stage.append(el('h1', 'interlude-title', s.headline));
    if (s.sub) stage.append(el('p', 'interlude-sub', s.sub));

    if (s.interlude === 'search') {
      const progress = el('div', 'search-progress');
      progress.append(el('span'));
      stage.append(progress);
    }

    const reveal = el('div', 'punch interlude-reveal');
    if (s.quotes?.length) reveal.append(quoteBlock(s.quotes));
    if (s.punch) reveal.append(el('p', '', s.punch));
    stage.append(reveal);
  }

  function weather(s) {
    const w = s.weather,
      icons = { heat: '🌡', storms: '☈', wind: '➤', drinks: '🥃', pressure: '♠' };

    const header = el('div', 'broadcast-bar');
    header.append(
      el('span', 'broadcast-live', '● STRC NEWS'),
      el('span', 'broadcast-parody', 'ПАРОДИЯ • НЕ МЕТЕОДАННЫЕ')
    );
    stage.append(header, el('h1', 'weather-title', s.headline));

    const layout = el('div', 'weather-layout'),
      map = el('div', 'weather-map'),
      table = el('div', 'weather-table');
    map.append(el('div', 'weather-station', w.station), table);
    table.append(el('div', 'map-grid'), el('div', 'map-center', '♠ ♥ ♣ ♦'));
    ['♦', '♠', '♣', '♥', '◉', '♦'].forEach((symbol, i) =>
      table.append(el('span', 'map-chip chip-' + i, symbol))
    );
    table.append(el('span', 'map-label map-label-top', '↙'), el('span', 'map-label map-label-bottom', '↗'));
    const radar = el('div', 'radar-sweep');
    table.append(radar);
    map.append(el('small', 'map-caption', 'Схематичная карта стола · условная визуализация'));

    const grid = el('div', 'weather-conditions');
    for (const c of w.conditions) {
      const card = el('div', 'weather-condition');
      card.append(
        el('span', 'weather-icon', icons[c.icon]),
        el('span', 'weather-label', c.label),
        el('strong', 'weather-value', c.value)
      );
      grid.append(card);
    }
    layout.append(map, grid);
    stage.append(layout, el('p', 'weather-ticker', w.ticker));

    const alert = el('div', 'punch weather-alert');
    alert.append(el('p', 'alert-eyebrow', '⚠ ЭКСТРЕННОЕ СООБЩЕНИЕ • ПАРОДИЯ'), el('h2', '', w.warning));
    const source = el('div', 'weather-poll');
    source.append(
      el(
        'p',
        'weather-poll-source',
        'РЕАЛЬНЫЙ ОПРОС ИЗ ЧАТА · ' +
          date(w.poll.date) +
          (Number.isInteger(w.poll.total) ? ' · ' + w.poll.total + ' голосов' : '')
      ),
      el('p', 'weather-poll-question', w.poll.question)
    );

    const votes = el('div', 'weather-votes');
    for (const a of w.poll.answers) {
      const v = el('div', 'weather-vote');
      v.append(el('span', '', a.text), el('b', '', a.voters == null ? '—' : a.voters));
      votes.append(v);
    }

    source.append(votes);
    alert.append(source, el('p', 'weather-verdict', s.punch));
    stage.append(alert);
  }

  const ballots = new Map();

  function ballot(s) {
    const key = 'votes:' + location.pathname + ':' + s.id + ':' + s.posters.map(p => p.image).join(',');
    if (!ballots.has(key)) {
      let saved;
      try {
        saved = JSON.parse(sessionStorage.getItem(key));
      } catch {}
      ballots.set(
        key,
        s.posters.map((_, i) => (Number.isSafeInteger(saved?.[i]) && saved[i] > 0 ? saved[i] : 0))
      );
    }

    const votes = ballots.get(key);
    const grid = el('div', 'ballot');
    const cards = s.posters.map((p, i) => {
      const card = el('div', 'candidate'),
        open = el('button', 'candidate-photo'),
        img = el('img');
      img.src = p.image;
      img.alt = p.title;
      open.setAttribute('aria-label', 'Увеличить афишу №' + (i + 1) + ' · ' + p.title);
      open.append(img);

      open.onclick = () => {
        $('zoom-image').src = p.image;
        $('zoom-image').alt = p.title;
        $('zoom-caption').textContent = '№' + (i + 1) + ' · «' + p.caption + '»';
        zoom.hidden = false;
        $('zoom-close').focus();
      };

      const row = el('div', 'tally'),
        minus = el('button', '', '−'),
        plus = el('button', '', '+'),
        count = el('output');
      for (const [button, delta] of [
        [minus, -1],
        [plus, 1],
      ]) {
        button.setAttribute('aria-label', (delta > 0 ? 'Добавить голос за ' : 'Убрать голос за ') + p.title);
        button.onclick = () => {
          votes[i] = Math.max(0, votes[i] + delta);
          try {
            sessionStorage.setItem(key, JSON.stringify(votes));
          } catch {}
          update();
        };
      }

      row.append(el('b', '', '№' + (i + 1)), minus, count, plus);
      card.append(open, row, el('p', '', '«' + p.caption + '»'));
      grid.append(card);
      return { card, count, minus };
    });

    function update() {
      const best = Math.max(...votes);
      cards.forEach(({ card, count, minus }, i) => {
        count.textContent = votes[i];
        minus.disabled = !votes[i];
        card.classList.toggle('leading', best > 0 && votes[i] === best);
      });
    }

    update();
    stage.append(el('p', 'kicker', s.kicker), el('h1', '', s.headline), grid);
  }

  function story(s) {
    const frame = s.frames[panel];
    const media = el(frame.video ? 'video' : 'img', 'story-photo');
    const label = s.headline + ' · ' + frame.title;

    if (frame.video) {
      media.controls = true;
      media.playsInline = true;
      media.preload = 'metadata';
      media.setAttribute('aria-label', label);
    } else media.alt = label;
    media.src = frame.video || frame.image;

    const copy = el('div', 'story-copy');
    copy.append(
      el('p', 'kicker', s.kicker),
      el('h1', '', s.headline),
      el('h2', '', panel + 1 + ' / ' + s.frames.length + '   ·   ' + frame.title)
    );

    for (const q of frame.quotes) {
      const line = el('blockquote');
      line.append(el('cite', '', q.author + '  ·  ' + q.date.slice(11, 16)), el('p', '', q.text));
      copy.append(line);
    }

    if (panel === s.frames.length - 1 && s.punch) copy.append(el('p', 'punch', s.punch));
    stage.append(media, copy);
  }

  function pauseVideo() {
    stage.querySelector('video')?.pause();
  }

  function render(frameIndex = 0) {
    pauseVideo();
    const s = data.slides[pos];
    revealed = !revealNeeded(s);
    panel = frameIndex;

    deck.dataset.mode = s.type;
    stage.className = 'slide-' + s.type;
    stage.dataset.variant = pos === 0 || s.type === 'finale' ? 'hero' : '';
    stage.dataset.tone =
      s.type === 'player'
        ? ['blue', 'violet', 'gold', 'teal'][pos % 4]
        : s.type === 'quote'
          ? 'violet'
          : s.type === 'gallery'
            ? 'gold'
            : s.type === 'finale'
              ? 'gold'
              : 'blue';
    stage.replaceChildren();

    $('section').textContent = s.section;
    $('counter').textContent =
      String(pos + 1).padStart(2, '0') + ' / ' + String(data.slides.length).padStart(2, '0');
    [...$('progress').children].forEach((b, i) => {
      b.classList.toggle('seen', i <= pos);
      b.classList.toggle('current', i === pos);
    });

    if (s.type === 'interlude') interlude(s);
    else if (s.type === 'weather') weather(s);
    else if (s.type === 'story') story(s);
    else if (s.type === 'ballot') ballot(s);
    else {
      if (s.kicker) stage.append(el('p', 'kicker', s.kicker));
      if (s.player) stage.append(el('div', 'player-name', s.player));
      stage.append(el('h1', '', s.headline));
      if (s.sub) for (const line of s.sub.split(/\r?\n/)) stage.append(el('p', 'sub', line));

      if (s.stats?.length) stage.append(statBlock(s));
      if (s.chart?.length) stage.append(chart(s.chart));
      if (s.quotes?.length) stage.append(quoteBlock(s.quotes));
      if (s.invitations?.length) {
        stage.append(
          gallery(s),
          el('p', 'gallery-bottom', 'Выбери афишу • полный текст и опрос справа • прокрутка внутри карточки')
        );
      }
      if (s.punch) stage.append(el('p', 'punch', s.punch));
    }

    $('previous').disabled = pos === 0 && !(s.frames && panel);
    $('next').disabled =
      pos === data.slides.length - 1 && !revealNeeded(s) && !(s.frames && panel < s.frames.length - 1);
    [...$('chapter-list').children].forEach((b, i) => b.setAttribute('aria-current', String(i === pos)));

    try {
      sessionStorage.setItem('league-pos:' + location.pathname, String(pos));
    } catch {}
  }

  function go(n) {
    pos = Math.min(data.slides.length - 1, Math.max(0, n));
    menu.hidden = true;
    zoom.hidden = true;
    render();
  }

  function next() {
    if (!zoom.hidden) {
      zoom.hidden = true;
      return;
    }
    if (!blackout.hidden) {
      blackout.hidden = true;
      return;
    }
    if (!menu.hidden) {
      menu.hidden = true;
      return;
    }

    if (panel + 1 < data.slides[pos].frames?.length) return render(panel + 1);
    if (!revealed) {
      revealed = true;
      stage.querySelector('.punch')?.classList.add('shown');
      return;
    }

    if (pos < data.slides.length - 1) go(pos + 1);
  }

  function previous() {
    if (!zoom.hidden) {
      zoom.hidden = true;
      return;
    }

    if (data.slides[pos].frames && panel > 0 && (!revealed || !revealNeeded(data.slides[pos])))
      return render(panel - 1);
    if (!revealed && pos === 0) return;
    if (revealed && revealNeeded(data.slides[pos])) {
      revealed = false;
      stage.querySelector('.punch')?.classList.remove('shown');
      return;
    }

    if (pos > 0) go(pos - 1);
  }

  async function full() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await deck.requestFullscreen();
    } catch {}
  }

  $('next').addEventListener('click', next);
  $('previous').addEventListener('click', previous);
  $('fullscreen').addEventListener('click', full);

  $('zoom-close').addEventListener('click', () => {
    zoom.hidden = true;
  });
  zoom.addEventListener('click', e => {
    if (e.target === zoom) zoom.hidden = true;
  });

  $('menu-button').addEventListener('click', () => {
    pauseVideo();
    menu.hidden = !menu.hidden;
  });
  $('close-menu').addEventListener('click', () => {
    menu.hidden = true;
  });

  blackout.addEventListener('click', () => {
    blackout.hidden = true;
  });

  for (const [i, s] of data.slides.entries()) {
    const b = el('button', '', String(i + 1).padStart(2, '0') + ' · ' + s.headline);
    b.addEventListener('click', () => go(i));
    $('chapter-list').append(b);
  }

  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'VIDEO' && [' ', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;

    if (e.key === 'Escape') {
      menu.hidden = true;
      blackout.hidden = true;
      zoom.hidden = true;
      return;
    }
    if (!zoom.hidden) return;

    if (e.key.toLowerCase() === 'b') {
      e.preventDefault();
      pauseVideo();
      blackout.hidden = !blackout.hidden;
      return;
    }

    if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      full();
      return;
    }

    if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      pauseVideo();
      menu.hidden = !menu.hidden;
      return;
    }

    if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && e.target.tagName !== 'BUTTON')) {
      e.preventDefault();
      next();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      previous();
    } else if (e.key === 'Home') {
      e.preventDefault();
      go(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      go(data.slides.length - 1);
    }
  });

  for (let i = 0; i < data.slides.length; i++) $('progress').append(el('span', 'segment'));
  updateEdition();
  render();
})();
