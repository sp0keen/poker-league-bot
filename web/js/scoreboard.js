/* ============ иконки ============ */
const lineIcon = paths => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const ICONS = {
  levels: lineIcon('<path d="M3 19h6v-5h6V9h6V4"/>'),
  chat: lineIcon('<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z"/>'),
  eye: lineIcon('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'),
  activity: lineIcon('<path d="M2 12h5l4-9 4 18 3-9h4"/>'),
  expand: lineIcon('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  shrink: lineIcon('<path d="M4 9h5V4m6 0v5h5m0 6h-5v5M9 20v-5H4"/>'),
  muted: lineIcon('<path d="M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6"/>'),
  sound: lineIcon('<path d="M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6m3-9q6 6 0 12"/>'),
  spade:`<svg viewBox="0 0 64 72" fill="currentColor"><path d="M32 2C26 14 4 26 4 43c0 9 7 16 15.5 16 5 0 9-2.4 11-6-.6 6-3 11-8.5 15h20c-5.5-4-7.9-9-8.5-15 2 3.6 6 6 11 6C53 59 60 52 60 43 60 26 38 14 32 2z"/></svg>`,
  users:`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="7.5" r="3.6"/><path d="M2 19.5c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5V21H2z"/><circle cx="17" cy="8.5" r="2.8" opacity=".75"/><path d="M17.2 12.8c3 .2 5 2.3 5 5.4V20h-4.4v-.6c0-2.6-.9-4.8-2.6-6.3.6-.2 1.3-.3 2-.3z" opacity=".75"/></svg>`,
  reentry:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3.5V8h4.5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20.5V16h-4.5"/></svg>`,
  chips:`<svg viewBox="0 0 24 24" fill="currentColor"><ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 8.2c1.6 1.4 4.6 2.3 8 2.3s6.4-.9 8-2.3V10c0 1.7-3.6 3-8 3s-8-1.3-8-3z"/><path d="M4 12.7c1.6 1.4 4.6 2.3 8 2.3s6.4-.9 8-2.3v1.8c0 1.7-3.6 3-8 3s-8-1.3-8-3z"/><path d="M4 17.2c1.6 1.4 4.6 2.3 8 2.3s6.4-.9 8-2.3V19c0 1.7-3.6 3-8 3s-8-1.3-8-3z"/><path d="M9.3 4.6h2v-1h1.4v1h2v1.2h-2v1h-1.4v-1h-2z" fill="#0d1d33"/></svg>`,
  trophy:`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 2h12v2h3.5v2.5c0 3-2.2 5.4-5 5.8A6 6 0 0 1 13 15.8V18h3.5v2.5h-9V18H11v-2.2a6 6 0 0 1-3.5-3.5c-2.8-.4-5-2.8-5-5.8V4H6zm0 4H4.5v.5c0 1.8 1.1 3.3 2.5 3.8A6 6 0 0 1 6 8zm12 0v2c0 .8-.3 1.6-1 2.3 1.4-.5 2.5-2 2.5-3.8V6z"/><rect x="6" y="21" width="12" height="1.6" rx=".8"/></svg>`,
  clock:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.8 2.4"/></svg>`,
  skull:`<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.8 2 3 5.7 3 10.5c0 2.8 1.3 5 3.3 6.3V19c0 .8.7 1.5 1.5 1.5H9V22h1.8v-1.5h2.4V22H15v-1.5h1.2c.8 0 1.5-.7 1.5-1.5v-2.2c2-1.3 3.3-3.5 3.3-6.3C21 5.7 17.2 2 12 2z"/><circle cx="8.6" cy="11.3" r="2.3" fill="#0d1d33"/><circle cx="15.4" cy="11.3" r="2.3" fill="#0d1d33"/><path d="M12 14l-1.3 2.4h2.6z" fill="#0d1d33"/></svg>`,
  /* докупка (re-entry): фишка с плюсом */
  buyin:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="13" r="8.2"/><circle cx="11" cy="13" r="4.4" stroke-dasharray="2.2 2.2"/><path d="M11 4.8v2.4M11 18.8v2.4M2.8 13h2.4M16.8 13h2.4" stroke-width="2.4"/><circle cx="19" cy="5" r="4.2" fill="currentColor" stroke="none"/><path d="M19 3v4M17 5h4" stroke="#0d1d33" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  join:`<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9.5" cy="7.5" r="3.8"/><path d="M2 20c0-4 3.3-6.8 7.5-6.8S17 16 17 20v1H2z"/><path d="M19 7v3h3v2h-3v3h-2v-3h-3v-2h3V7z"/></svg>`,
  play:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><path d="M10 8.3v7.4l6-3.7z" fill="currentColor"/></svg>`,
  up:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V4M5 10.5 12 3.5l7 7"/></svg>`
};
function paintIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = ICONS[el.dataset.icon]; el.firstElementChild.setAttribute('aria-hidden', 'true'); });
}

/* Локальное демо без сервера. В эфире таблица и выплаты приходят из бота. */
// scoring.js
const PLACEMENT_POINTS = {
  4:[6,2,0,-1], 5:[7,4,2,0,-1], 6:[8,6,3,1,0,-2], 7:[9,7,5,3,1,0,-2],
  8:[10,8,6,4,2,1,0,-2], 9:[11,9,7,5,4,2,1,-1,-3], 10:[12,10,8,7,5,3,2,1,-1,-3]
};
const placementPoints = (place, N) => (PLACEMENT_POINTS[N] || [])[place - 1] || 0;
// chipStructure.js: prizeBreakdown
function prizeBreakdown(bank, N) {
  const round100 = v => Math.round(v / 100) * 100;
  const shares = N <= 4 ? [0.65, 0.35] : [0.5, 0.3, 0.2];
  const amounts = shares.slice(0, -1).map(s => round100(bank * s));
  let last = bank - amounts.reduce((s, a) => s + a, 0);
  const prev = amounts[amounts.length - 1];
  if (last > prev) { amounts[0] += last - prev; last = prev; }
  amounts.push(last);
  return amounts.map((amount, i) => ({ place: i + 1, amount }));
}

const MIN = 60000;

/* ============ источник данных ============ */
// /t/<ключ> — живое табло турнира из бота (SSE). Открытый напрямую файл — демо на выдуманных данных
const LIVE_KEY = (location.pathname.match(/^\/t\/([A-Za-z0-9_-]+)/) || [])[1] || null;
let clockOffset = 0; // серверное время − локальное: таймеры считаются от серверных моментов
const now = () => Date.now() + clockOffset;

// демо — в том же виде, что отдаёт бот (scoreboardView в index.js)
function demoGame() {
  const loadedAt = Date.now();
  const q = new URLSearchParams(location.search);
  const levelLeftMs = q.has('turbo') ? 8 * MIN + 34000 : 12 * MIN + 34000;
  const startedAt = loadedAt - (6 * 20 * MIN - levelLeftMs); // идёт 6-й уровень
  const at = m => new Date(startedAt + m * MIN).toISOString();
  // ?level=15 — крупные блайнды, ?turbo — уровни с ускорением, ?noante — игра без анте
  const demoLevel = Number(q.get('level'));
  const turbo = q.has('turbo'), noAnte = q.has('noante');
  const sbs = [5,10,15,25,50,75,100,150,200,300,400,500,750,1000,1500,2000,3000];
  const levels = (noAnte ? sbs.map(sb => ({ sb, bb: sb * 2, ante: 0 })) : [{ sb: 5, bb: 10, ante: 0 }, ...sbs.map(sb => ({ sb, bb: sb * 2, ante: sb * 2 }))])
    .map((l, i) => ({ ...l, minutes: turbo ? (i < 4 ? 20 : i < 8 ? 15 : 12) : 20 }));
  const lvl = i => ({ type: 'LEVEL', sb: levels[i].sb, bb: levels[i].bb, ante: levels[i].ante });
  return {
    status: 'live', gameNo: 12, startedAt: new Date(startedAt).toISOString(), endedAt: null,
    buyIn: 0, chipStack: 1000, maxRebuys: 2, levels, lastRebuyLevel: noAnte ? 7 : 8,
    blindLevel: demoLevel > 1 ? Math.min(demoLevel, levels.length) - 1 : 5,
    timer: { levelEndsAt: loadedAt + levelLeftMs, pausedRemainingMs: q.has('paused') ? levelLeftMs : null },
    players: { p1:'Вова', p2:'Никита', p3:'Yuriy Shorin', p4:'Данил Шеронов', p5:'Настя', p6:'Ксюша', p7:'Фил', p8:'Артём', p9:'Мария', p10:'Александр' },
    rebuys: { p1:0, p2:0, p3:1, p4:0, p5:2, p6:0, p7:0, p8:0, p9:0, p10:0 },
    knockouts: { p1:2, p2:1, p3:0, p4:1, p5:0, p6:1, p7:0, p8:0, p9:0, p10:0 },
    busted: ['p7', 'p5'],
    log: [
      { type:'BUST', id:'p5', by:'p1', at:at(18) }, { ...lvl(1), at:at(20) }, { type:'REBUY', id:'p5', at:at(21) },
      { type:'JOIN', id:'p8', at:at(34) }, { ...lvl(2), at:at(40) }, { type:'BUST', id:'p3', by:'p2', at:at(52) },
      { type:'REBUY', id:'p3', at:at(53) }, { ...lvl(3), at:at(60) }, { type:'BUST', id:'p7', by:'p4', at:at(71) },
      { ...lvl(4), at:at(80) }, { type:'BUST', id:'p5', by:'p6', at:at(88) }, { type:'REBUY', id:'p5', at:at(89) },
      { type:'BUST', id:'p5', by:'p1', at:at(97) }, { ...lvl(5), at:at(100) }
    ]
  };
}

/* ============ производные ============ */
function derive(g) {
  const ids = Object.keys(g.players);
  const N = ids.length;
  const busted = g.busted.filter(id => g.players[id] != null);
  const remaining = ids.filter(id => !busted.includes(id));
  const rebuys = id => g.rebuys[id] || 0, ko = id => g.knockouts[id] || 0;
  const totalRebuys = ids.reduce((s, id) => s + rebuys(id), 0);
  const stake = g.buyIn || g.chipStack;
  const bank = stake * (N + totalRebuys);                 // totalInvested в боте
  const totalChips = g.chipStack * (N + totalRebuys);     // фишки сохраняются: всё, что выдали
  const avg = remaining.length ? Math.round(totalChips / remaining.length) : 0;
  const prizes = g.prizes || prizeBreakdown(bank, N);
  const prizeFor = place => { const p = prizes.find(x => x.place === place); return p && p.amount > 0 ? p.amount : null; };
  const finished = g.status === 'finished' && remaining.length === 1;

  let standings = g.standings;
  if (!standings) {
    standings = [...remaining, ...busted.slice().reverse()].map((id, i) => {
      const place = finished || i >= remaining.length ? i + 1 : null;
      const points = (place ? placementPoints(place, N) : 0) - 2 * rebuys(id) + ko(id);
      return { id, place, points };
    });
    if (!finished) standings.sort((a, b) => (a.place ?? 0) - (b.place ?? 0) || b.points - a.points);
  }
  const rows = standings.map(r => ({
    ...r, live: r.place == null, prize: prizeFor(r.place), rebuys: rebuys(r.id), ko: ko(r.id)
  }));

  const rebuysBefore = (id, idx) => g.log.slice(0, idx).filter(e => e.type === 'REBUY' && e.id === id).length;
  return { rebuysBefore, N, remaining, busted, totalRebuys, bank, totalChips, avg, prizes, rows, finished };
}

/* ============ рендер ============ */
const $ = id => document.getElementById(id);
const fmt = n => Number(n).toLocaleString('ru-RU');
const blinds = l => `${fmt(l.sb)} / ${fmt(l.bb)}`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`; };
const hhmmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(x => String(x).padStart(2,'0')).join(':'); };
const clock = iso => new Date(iso).toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' });

let prevRows = new Map(); // подпись строки таблицы на прошлом рендере — чтобы подсветить изменившиеся

/* ============ анимации ============ */
// Первый рендер — без анимаций (иначе при открытии всё "въезжает"); дальше — только то, что изменилось.
// Кривая как у Apple: быстрый старт и долгое мягкое торможение
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
let REDUCED = motionPreference.matches;
const EASE = 'cubic-bezier(.22,1,.36,1)';
let animate = false;

// FLIP: запоминаем, где элементы были (offsetTop не зависит от масштаба холста), перестраиваем
// список и плавно довозим каждый со старого места на новое; новые — через onEnter
function positions(container) {
  const map = new Map();
  for (const el of container.children) map.set(el.dataset.key, el.offsetTop);
  return map;
}

function flip(container, before, onEnter) {
  if (!animate || REDUCED) return;
  for (const el of container.children) {
    const was = before.get(el.dataset.key);
    if (was == null) { if (onEnter) onEnter(el); continue; }
    const dy = was - el.offsetTop;
    if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 700, easing: EASE });
  }
}

// смена значения: старое уплывает вверх и растворяется, новое поднимается снизу из лёгкого размытия.
// Если за время анимации пришло ещё одно значение — покажем сразу последнее
function swap(el, value, { html = false, delay = 0, after } = {}) {
  const shown = el._value !== undefined ? el._value : html ? el.innerHTML : el.textContent;
  if (shown === value) return;
  el._value = value;
  const put = () => { if (html) el.innerHTML = el._value; else el.textContent = el._value; if (after) after(); };
  if (!animate || REDUCED) return put();
  if (el._busy) return;
  el._busy = true;
  const out = el.animate(
    [{ opacity: 1, transform: 'none', filter: 'blur(0)' }, { opacity: 0, transform: 'translateY(-32%)', filter: 'blur(6px)' }],
    { duration: 260, delay, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }
  );
  // значение обязано смениться, даже если браузер не рисует кадры (вкладка в фоне) и анимация
  // не доиграла — поэтому кроме onfinish ещё и страховочный таймер
  const done = () => {
    if (!el._busy) return;
    put();
    out.cancel();
    el._busy = false;
    el.animate(
      [{ opacity: 0, transform: 'translateY(32%)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }],
      { duration: 620, easing: EASE }
    );
  };
  out.onfinish = done;
  setTimeout(done, delay + 400);
}

const signedPoints = points => (points > 0 ? '+' : '') + points;

function renderResults(g, d, unit) {
  $('nav-clock').textContent = d.finished ? 'Итоги' : 'Таймер';
  $('results').hidden = !d.finished;
  $('countdown').hidden = d.finished;
  $('levelcard').classList.toggle('finished', d.finished);
  if (!d.finished) return;

  const [winner, ...others] = d.rows;
  $('winner-name').textContent = g.players[winner.id];
  $('winner-name').title = g.players[winner.id];
  $('winner-prize').textContent = winner.prize ? `${fmt(winner.prize)} ${unit}` : '';
  $('winner-stats').textContent = `Очки ${signedPoints(winner.points)} · Нокауты ${winner.ko} · Ре-энтри ${winner.rebuys}`;
  $('runners').innerHTML = others.filter(r => r.prize).map(r =>
    `<div class="runner"><i class="medal">${r.place}</i><b title="${esc(g.players[r.id])}">${esc(g.players[r.id])}</b>` +
    `<strong>${fmt(r.prize)} ${unit}</strong></div>`).join('');
}

let pinnedPlayer = null;
$('standings').addEventListener('click', event => {
  const id = event.target.closest('tr')?.dataset.key;
  if (!id || !game?.hand || game.status !== 'live') return;
  pinnedPlayer = pinnedPlayer === id ? null : id;
  renderHand(game);
});

function renderHand(g) {
  const h = g.status === 'live' ? g.hand : null;
  const seating = g.status === 'live' && (g.timer?.seating || h?.breakReason === 'seating');
  $('hand-bar').classList.toggle('seating', seating);
  $('players').classList.toggle('has-hands', !!h);
  $('hand-bar').hidden = !h && !seating;
  $('stack-col').hidden = $('bet-col').hidden = !h;
  if (!h || !Object.hasOwn(g.players, pinnedPlayer)) pinnedPlayer = null;
  if (seating) {
    $('hand-name').textContent = 'Рассадка';
    return;
  }
  if (!h) return;
  const id = pinnedPlayer || h.actor;
  const phase = h.stage === 'between' ? ({reentry:'Re-entry',finished:'Итоги'}[h.breakReason]||'Между раздачами') : h.stage === 'done' ? 'Итог' : h.stage === 'show' ? 'Вскрытие'
    : ['Префлоп', 'Флоп', 'Тёрн', 'Ривер'][h.street];
  $('hand-name').textContent = 'Раздача №' + h.n + ' · ' + phase + (h.ante ? ' · Анте ' + fmt(h.ante) : '');
  $('h-pot').textContent = 'Банк ' + fmt(h.pot);
  $('h-actor').textContent = id ? g.players[id] : 'Раздача';
  $('h-action').textContent = id ? 'Стек ' + fmt(h.stack[id]) + ' · Ставка ' + fmt(h.put[id] || 0) : phase;
  for (const tr of $('standings').rows) {
    tr.classList.toggle('actor', tr.dataset.key === h.actor);
    tr.classList.toggle('pin', tr.dataset.key === pinnedPlayer);
  }
}

function renderStatic(g, d, fresh) {
  const lv = g.levels, cur = Math.min(g.blindLevel, lv.length - 1), unit = g.buyIn ? '₽' : 'фишек';
  const hasAnte = lv.some(l => l.ante);

  // длина уровней — как выбрал организатор: ровные (все по N мин) или с ускорением (20 → 15 → 12)
  // длины уровней по порядку без повторов: ровные — "Уровни по 20 мин", с ускорением — "Уровни 20 → 15 → 12 мин"
  const lengths = lv.map(l => l.minutes).filter((m, i, a) => m && m !== a[i - 1]);
  const scheduleLabel = !lengths.length ? null : lengths.length === 1 ? `Уровни по ${lengths[0]} мин` : `Уровни ${lengths.join(' → ')} мин`;
  const title = g.gameNo ? `Турнир №${g.gameNo}` : 'Турнир';
  $('title').textContent = title;
  document.title = `${title} — табло`;
  $('subline').innerHTML = ['Texas Hold’em', g.buyIn ? `Бай-ин ${fmt(g.buyIn)} ₽` : 'Бесплатный', scheduleLabel,
    g.multiplier && g.multiplier !== 1 ? `Очки ×${fmt(g.multiplier)}` : null,
    g.maxRebuys && g.lastRebuyLevel >= 0 ? `До ${g.maxRebuys} ре-энтри на игрока` : null, hasAnte ? 'Анте = BB' : null]
    .filter(Boolean).map(value => `<span>${esc(value)}</span>`).join('');
  $('h-stack').textContent = fmt(g.chipStack);

  swap($('s-bank'), `${fmt(d.bank)}<small>${unit}</small>`, { html: true, after: fitBank });
  swap($('s-prizes'), d.prizes.filter(p => p.amount > 0)
    .map(p => `<span><i class="medal">${p.place}</i><b>${fmt(p.amount)}</b></span>`).join(''), { html: true, delay: 60 });
  swap($('s-players'), g.status === 'finished' ? 'Итоги' : `В игре ${d.remaining.length} из ${d.N}`);
  swap($('s-reentry'), d.finished || g.lastRebuyLevel < 0 ? String(d.totalRebuys) : `${d.totalRebuys} / ${g.maxRebuys * d.N}`);
  $('avg-label').textContent = d.finished ? 'Всего входов' : 'Средний стек';
  swap($('s-avg'), fmt(d.finished ? d.N + d.totalRebuys : d.avg), { delay: 60 });
  const bb = lv[cur].bb;
  const depth = bb && d.remaining.length ? d.totalChips / (d.remaining.length * bb) : 0;
  $('avg-bb').textContent = d.finished || !depth ? '' : `${fmt(Math.round(depth * 10) / 10)} BB`;
  swap($('s-total'), fmt(d.totalChips), { delay: 120 });

  const h = g.status === 'live' ? g.hand : null;
  const stacks = h ? Object.values(h.stack).sort((a, b) => b - a) : [];
  const topStack = stacks[0] > stacks[1] ? stacks[0] : null;
  const tbody = $('standings');
  const rowsBefore = positions(tbody);
  const rowSig = r => [r.points, r.place, r.rebuys, r.ko, r.live].join('|');
  const changed = new Set(d.rows.filter(r => prevRows.has(r.id) && prevRows.get(r.id) !== rowSig(r)).map(r => r.id));
  tbody.innerHTML = d.rows.map(r => {
    const cls = r.live ? '' : r.place === 1 ? 'winner' : 'out';
    const pts = signedPoints(r.points);
    const chips = h?.stack[r.id];
    const stackBb = Number.isFinite(chips) && Number.isFinite(bb) && bb > 0 ? chips / bb : null;
    const bbText = stackBb === null ? '' : stackBb > 0 && stackBb < 0.1 ? '&lt;0,1' : fmt(Math.round(stackBb * 10) / 10);
    const ptsCls = r.points > 0 ? 'pos' : r.points < 0 ? 'neg' : '';
    return `<tr class="${cls}" data-key="${esc(r.id)}"><td class="place">${r.live ? '<span class="live" role="img" aria-label="В игре"></span>' : r.place}</td>` +
      `<td class="name" title="${esc(g.players[r.id])}">${esc(g.players[r.id])}${h?.waiting?.includes(r.id)?' <small title="Ожидает большой блайнд">Ждёт ББ</small>':''}</td><td class="r pts ${ptsCls}">${pts}</td>` +
      `<td class="r">${r.prize ? fmt(r.prize) : '—'}</td>` +
      (h ? `<td class="stack${h.stack[r.id] === topStack ? ' leader' : ''}"><span class="stack-chips">${Number.isFinite(chips) ? fmt(chips) : "-"}</span>${bbText ? ` <span class="stack-bb">(${bbText} BB)</span>` : ""}</td>` +
        `<td class="bet">${h.put[r.id] ? fmt(h.put[r.id]) : '—'}</td>` : '') +
      `<td class="c">${r.rebuys}</td><td class="c">${r.ko}</td></tr>`;
  }).join('');
  renderHand(g);
  tbody.closest('table').style.setProperty('--players', d.rows.length);
  flip(tbody, rowsBefore, tr => tr.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: EASE }));
  if (animate && !REDUCED) {
    for (const tr of tbody.children) {
      if (!changed.has(tr.dataset.key)) continue;
      const event = fresh.find(e => String(e.id) === tr.dataset.key);
      const tint = { BUST: '#ff526738', REBUY: '#ffcf7438', JOIN: '#64e6bc38' }[event?.type] || '#3d8bff38';
      tr.animate([{ backgroundColor: tint }, { backgroundColor: 'transparent' }], { duration: 1800, delay: 250, easing: 'ease-out', fill: 'backwards' });
      tr.querySelector('.pts').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 700, delay: 250, easing: EASE });
    }
  }
  prevRows = new Map(d.rows.map(r => [r.id, rowSig(r)]));

  // центр
  renderResults(g, d, unit);
  const nowLv = lv[cur], nxt = lv[cur + 1];
  const ante = l => l.ante ? fmt(l.ante) : '—';
  $('next').hidden = !nxt || g.status === 'finished';
  swap($('c-blinds'), blinds(nowLv), { after: fitBlinds });
  swap($('c-ante'), ante(nowLv), { delay: 90, after: fitBlinds });
  swap($('n-blinds'), nxt ? blinds(nxt) : '—', { delay: 220, after: fitBlinds });
  swap($('n-ante'), nxt ? ante(nxt) : '—', { delay: 300, after: fitBlinds });

  const lastRe = g.lastRebuyLevel;
  $('re-limit').textContent = d.finished ? `Финиш на ${cur + 1}-м уровне` :
    lastRe < 0 ? 'Без ре-энтри' : `Ре-энтри до конца ${lastRe + 1}-го уровня`;
  const ladder = $('ladder');
  const ladderSig = JSON.stringify([lv, lastRe]);
  if (ladder.dataset.sig !== ladderSig) {
    ladder.dataset.sig = ladderSig;
    ladder.innerHTML = lv.map((l, i) =>
      `<div class="step${i === lastRe ? ' reend' : ''}"><div class="dot"><span>${i + 1}</span></div><div class="b">${l.sb}/${l.bb}</div><div class="m">${l.minutes} мин</div></div>`).join('');
  }
  [...ladder.children].forEach((step, i) => {
    step.classList.toggle('past', i < cur);
    step.classList.toggle('cur', i === cur);
    step.setAttribute('aria-current', i === cur ? 'step' : 'false');
  });
  positionLadder();

  // события — сколько влезает, новые сверху. Номер уровня в логе не хранится — считаем по порядку
  const rebuyNo = {}, lastBustIdx = {};
  let levelNo = 0;
  g.log.forEach((e, i) => { if (e.type === 'BUST') lastBustIdx[e.id] = i; });
  const name = id => `<b>${esc(g.players[id] || 'Игрок')}</b>`;
  const items = g.log.map((e, i) => {
    if (e.type === 'BUST') {
      const final = d.busted.includes(e.id) && lastBustIdx[e.id] === i;
      const place = final ? d.N - d.busted.indexOf(e.id) : null;
      return { e, cls: 'bust', icon: 'skull',
        text: e.by ? `${name(e.by)} выбивает ${name(e.id)}` : `${name(e.id)} выбывает`,
        sub: final ? `Вылет · <span class="hl">${place} место</span>` : `Осталось ре-энтри: <span class="hl">${Math.max(0, g.maxRebuys - d.rebuysBefore(e.id, i))}</span>` };
    }
    if (e.type === 'REBUY') {
      rebuyNo[e.id] = (rebuyNo[e.id] || 0) + 1;
      return { e, cls: 'rebuy', icon: 'buyin', text: `${name(e.id)} делает ре-энтри`,
        sub: `Стек: ${fmt(g.chipStack)} · <span class="hl">${rebuyNo[e.id]} / ${g.maxRebuys}</span>` };
    }
    if (e.type === 'JOIN') {
      return { e, cls: 'join', icon: 'join', text: `${name(e.id)} присоединяется к турниру`, sub: `Стек: ${fmt(g.chipStack)}` };
    }
    levelNo++;
    return { e, cls: 'level', icon: 'up', text: 'Повышен уровень блайндов',
      sub: `Уровень ${levelNo} → ${levelNo + 1} &nbsp;|&nbsp; ${e.sb}/${e.bb}` + (e.ante ? ` &nbsp;Анте ${e.ante}` : '') };
  }).filter(it => it.e.at);
  const list = $('events');
  const evBefore = positions(list);
  list.innerHTML = items.slice(-20).reverse().map((it, i) =>
    `<div class="ev ${it.cls}${i < fresh.length ? ' fresh' : ''}" data-key="${esc(eventKey(it.e))}"><div class="time">${clock(it.e.at)}</div><div class="ico" data-icon="${it.icon}"></div>` +
    `<div class="txt"><div class="main-t">${it.text}</div><div class="sub">${it.sub}</div></div></div>`).join('');
  if (fresh.length) list.scrollTop = 0;
  paintIcons(list);
  fitEvents();
  flip(list, evBefore, el => el.animate(
    [{ opacity: 0, transform: 'translateY(-24px) scale(.96)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }],
    { duration: 800, delay: 180, easing: EASE, fill: 'backwards' }
  ));
}

const mobileLadder = matchMedia('(max-width: 700px)');
function positionLadder() {
  const ladder = $('ladder');
  const count = ladder.childElementCount;
  const visible = Math.min(count, Number(getComputedStyle(ladder).getPropertyValue('--visible')));
  const from = Math.max(0, Math.min(game.blindLevel - Math.floor((visible - 1) / 2), count - visible));
  ladder.style.setProperty('--count', visible);
  const viewport = ladder.parentElement;
  if (mobileLadder.matches) {
    ladder.style.transform = 'none';
    const position = [game.blindLevel, visible, count].join(':');
    if (viewport.dataset.position !== position) {
      viewport.dataset.position = position;
      viewport.scrollLeft = from * viewport.clientWidth / visible;
    }
    return;
  }
  delete viewport.dataset.position;
  viewport.scrollLeft = 0;
  ladder.style.transform = `translateX(${-from * 100 / visible}%)`;
}

// Распределяем остаток высоты между целыми событиями в видимой части ленты.
function fitEvents() {
  const list = $('events');
  list.style.removeProperty('--extra');
  if (list.scrollHeight <= list.clientHeight || list.scrollTop) return;
  let height = 0, count = 0;
  for (const item of list.children) {
    const h = item.getBoundingClientRect().height;
    if (height + h > list.clientHeight) break;
    height += h;
    count++;
  }
  if (count) list.style.setProperty('--extra', `${(list.clientHeight - height) / (count * 2)}px`);
}

function fitBank() {
  const bank = $('s-bank');
  bank.style.removeProperty('font-size');
  if (bank.scrollWidth > bank.clientWidth) {
    const size = parseFloat(getComputedStyle(bank).fontSize);
    bank.style.fontSize = Math.floor(size * bank.clientWidth / bank.scrollWidth) + 'px';
  }
}

// Сохраняем единый кегль для блайндов и анте даже на последних уровнях.
function fitBlinds() {
  if ($('countdown').hidden) return;
  for (const group of [document.querySelector('.blinds'), $('next')]) {
    if (group.hidden) continue;
    const values = [...group.querySelectorAll('strong')];
    values.forEach(el => el.style.removeProperty('font-size'));
    const size = parseFloat(getComputedStyle(values[0]).fontSize);
    const scale = Math.min(1, ...values.map(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const width = range.getBoundingClientRect().width;
      if (group.id === 'next' && width <= el.clientWidth + 1) return 1;
      return width ? (el.clientWidth * .94) / width : 1;
    }));
    if (scale < 1) values.forEach(el => el.style.fontSize = Math.floor(size * scale) + 'px');
  }
}

let game = null;

// нечего показывать: стол не найден (неверная ссылка / давно закончился) или отменён
function isBlank(g) {
  return !g || g.status === 'missing' || g.status === 'cancelled' || !g.levels || !g.levels.length;
}

let lastLevel = null;   // уровень на экране — чтобы заметить смену
let lastPaused = false;
let seenLog = null;
let warnedLevel = null; // на каком уровне уже прозвучало "осталась минута"
let prevLeft = null;    // остаток на прошлом тике — предупреждаем при переходе через минуту, а не при открытии страницы

const eventKey = e => [e.type, e.id || '', e.at].join('|');

// Демо меняет журнал на месте. Запоминаем границу, общую для анимаций, ленты и звука.
function newEvents(log) {
  const prev = seenLog;
  seenLog = { length: log.length, last: log.length ? eventKey(log[log.length - 1]) : null };
  if (!animate || !prev) return [];
  if (prev.length && (log.length < prev.length || eventKey(log[prev.length - 1]) !== prev.last)) {
    clearEffect(); // отмена или замена события
    return [];
  }
  return log.slice(prev.length).reverse(); // последнее действие первым, как в ленте
}

let effectTimeout;
function clearEffect() {
  clearTimeout(effectTimeout);
  delete $('stage').dataset.effect;
  $('event-cue').hidden = true;
  $('event-cue').replaceChildren();
  $('results').querySelector('.confetti')?.remove();
}

motionPreference.addEventListener('change', e => {
  REDUCED = e.matches;
  if (REDUCED) clearEffect();
});

function celebrateWinner() {
  const layer = document.createElement('div');
  layer.className = 'confetti';
  layer.setAttribute('aria-hidden', 'true');
  $('results').append(layer);
  const fall = layer.clientHeight + 60;
  for (let i = 0; i < 40; i++) {
    const piece = document.createElement('span');
    piece.textContent = '♠✦♥✧♣✦♦✧'[i % 8];
    piece.style.color = i % 3 ? 'var(--gold)' : 'var(--blue)';
    piece.style.left = Math.random() * 100 + '%';
    layer.append(piece);
    const drift = (Math.random() - .5) * 100;
    piece.animate([
      { transform: 'translateY(0)', opacity: 0 },
      { transform: `translate(${drift}px, ${fall * .32}px) rotate(${drift * 2}deg)`, opacity: .8, offset: .4 },
      { transform: `translate(0, ${fall}px) rotate(${drift * 4}deg)`, opacity: 0 }
    ], { duration: 2300 + Math.random() * 900, delay: Math.random() * 1200, fill: 'both' });
  }
}

function showEffect(type, g, event) {
  clearEffect();
  if (document.hidden || $('stage').inert) return;
  const cue = $('event-cue');
  if (type === 'WIN') {
    if (!REDUCED) celebrateWinner();
  } else {
    const name = id => g.players[id] || 'Игрок';
    const labels = {
      BUST: event?.by ? `${name(event.by)} выбивает ${name(event.id)}` : `${name(event?.id)} выбывает`,
      REBUY: `${name(event?.id)} делает ре-энтри`,
      JOIN: `${name(event?.id)} присоединяется к турниру`,
      LEVEL: g.blindLevel === g.lastRebuyLevel + 1 ? 'Регистрация закрыта' : 'Повышение блайндов'
    };
    const target = '<svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="4"><circle cx="50" cy="50" r="32"/><path d="M50 2v29m0 38v29M2 50h29m38 0h29"/><circle cx="50" cy="50" r="5" fill="currentColor"/></svg>';
    cue.dataset.effect = type;
    cue.innerHTML = type === 'BUST' ? target : ICONS[{ REBUY: 'buyin', JOIN: 'join', LEVEL: 'up' }[type]];
    const title = document.createElement('b');
    title.textContent = labels[type];
    cue.append(title);
    if (type === 'LEVEL') {
      const level = g.levels[g.blindLevel];
      const details = document.createElement('span');
      details.textContent = blinds(level) + (level.ante ? ` · Анте ${fmt(level.ante)}` : '');
      cue.append(details);
    }
    const fallingSymbol = { REBUY: '$', JOIN: '+', LEVEL: '↑' }[type];
    if (!REDUCED) {
      for (let i = 0; i < 22; i++) {
        const symbol = document.createElement('i');
        if (type === 'BUST') symbol.innerHTML = target;
        else symbol.textContent = fallingSymbol;
        symbol.style.left = `${Math.random() * 96}%`;
        symbol.style.animationDelay = `${Math.random() * .65}s`;
        symbol.style.animationDuration = `${1.6 + Math.random() * .55}s`;
        symbol.style.setProperty('--drift', `${(Math.random() - .5) * 10}vw`);
        cue.append(symbol);
      }
    }
    void cue.offsetWidth;
    cue.hidden = false;
  }
  // Перезапускаем эффект даже для двух нокаутов подряд.
  void $('stage').offsetWidth;
  $('stage').dataset.effect = type;
  effectTimeout = setTimeout(clearEffect, type === 'WIN' ? 4600 : 2900);
}

function render(g) {
  game = g;
  const overlay = $('overlay');
  $('stage').hidden = isBlank(g);
  const paused = g?.status === 'live' && !$('stage').hidden && !g.timer?.seating && g.timer?.pausedRemainingMs != null;
  $('pause-overlay').hidden = !paused;
  if ((paused || $('stage').hidden) && !$('chat-panel').hidden) toggleChat(false);
  $('stage').inert = paused || !$('auth-gate').hidden;
  if ($('stage').hidden || paused) clearEffect();
  if ($('stage').hidden) {
    animate = false;
    overlay.querySelector('.msg').textContent = g && g.status === 'cancelled' ? 'Турнир отменён' : 'Турнир не найден или уже закончился';
    overlay.hidden = false;
    return;
  }
  overlay.hidden = true;
  const finishedNow = animate && !$('countdown').hidden && g.status === 'finished';
  const levelUp = animate && g.blindLevel > lastLevel && g.status === 'live';
  const fresh = newEvents(g.log);
  if (animate && g.status === 'live' && paused !== lastPaused) {
    playSound(paused ? 'pause' : 'resume');
  }
  lastPaused = paused;
  if (levelUp) {
    if (lastLevel <= g.lastRebuyLevel && g.blindLevel > g.lastRebuyLevel) {
      playSound('registration-closed');
    } else {
      playLevelUp();
    }
  }
  if (g.blindLevel !== lastLevel) {
    warnedLevel = null;
    prevLeft = null;
  }
  lastLevel = g.blindLevel;
  if (g.status === 'live') playNewEvents(fresh);
  // При смене сортировки с очков на места показываем весь итог одновременно.
  if (g.status === 'finished') animate = false;
  renderStatic(g, derive(g), fresh);
  fitBlinds();
  renderTimers();
  if (finishedNow) {
    showEffect('WIN', g);
    playSound('win');
  } else if (g.status === 'live' && !paused) {
    const playerEvent = fresh.find(e => ['BUST', 'REBUY', 'JOIN'].includes(e.type));
    if (playerEvent) showEffect(playerEvent.type, g, playerEvent);
    else if (levelUp) showEffect('LEVEL', g);
  }
  animate = true;
}

// демо: смена уровня (в живой версии её делает бот и присылает новое состояние)
function demoNextLevel(g) {
  if (g.blindLevel >= g.levels.length - 1) return;
  g.blindLevel++;
  const l = g.levels[g.blindLevel];
  g.log.push({ type: 'LEVEL', sb: l.sb, bb: l.bb, ante: l.ante, at: new Date().toISOString() });
  g.timer.levelEndsAt = Date.now() + l.minutes * MIN;
  render(g);
}

function demoBust(g, id, by, at) {
  g.busted.push(id);
  g.knockouts[by]++;
  g.log.push({ type: 'BUST', id, by, at });
  if (g.busted.length === Object.keys(g.players).length - 1) {
    g.status = 'finished';
    g.endedAt = at;
  }
}

function renderTimers() {
  // После подключения используем время сервера, в том числе на паузе и после финала.
  updateTheme(now());
  const g = game;
  if (isBlank(g)) return;
  const lv = g.levels, cur = g.blindLevel, t = g.timer;
  const ended = g.status === 'finished';
  const paused = !ended && Boolean(t) && t.pausedRemainingMs != null;
  const left = !t ? 0 : paused ? t.pausedRemainingMs : Math.max(0, t.levelEndsAt - now());
  // уровень по таймеру в живом режиме меняет бот (раз в несколько секунд) — до этого просто 00:00
  if (!LIVE_KEY && !ended && !paused && t && cur < lv.length - 1 && left <= 0) return demoNextLevel(g);

  const start = t?.playStartedAt ?? new Date(g.startedAt).getTime();
  const current = t?.seating ? (t.pauseStartedAt ?? start) : now();
  $('elapsed-t').textContent = hhmmss((ended && g.endedAt ? new Date(g.endedAt).getTime() : current) - start);

  const hasNext = cur < lv.length - 1;
  if (!ended && !paused && hasNext && warnedLevel !== cur && prevLeft > WARN_MS && left <= WARN_MS && left > 0) {
    warnedLevel = cur;
    playWarning();
  }
  const message = ended ? 'Турнир завершён' : !hasNext ? 'Последний уровень' : '';
  $('n-in').textContent = message || (t ? mmss(left) : '—');
  $('n-in').classList.toggle('message', !!message);
  $('n-in').setAttribute('aria-label', message || 'До следующего уровня');
  $('levelcard').classList.toggle('paused', paused);
  $('levelcard').classList.toggle('seating', !ended && !!t?.seating);
  $('levelcard').classList.toggle('warning', !message && !!t && left <= WARN_MS);
  const levelTitle = `Уровень ${cur + 1}`;
  if ($('level-title').textContent !== levelTitle) $('level-title').textContent = levelTitle;
  const duration = lv[cur].minutes * MIN;
  const timed = !message && t && duration > 0;
  const elapsed = timed ? Math.max(0, Math.min(1, 1 - left / duration)) : 0;
  // Плавно ведём фон только между соседними тиками. При смене уровня и паузе сразу ставим точное значение.
  const timer = $('level-timer');
  timer.classList.toggle('running', !!timed && !paused && left > 0 && prevLeft >= left && prevLeft - left < 2000);
  timer.style.setProperty('--elapsed', elapsed);
  const ladder = $('ladder');
  ladder.style.setProperty('--elapsed', elapsed);
  ladder.classList.toggle('running', timer.classList.contains('running'));
  prevLeft = timed && !paused ? left : null;
  if (!disconnected) setStatus(ended ? 'Завершён' : t?.seating ? 'Рассадка' : paused ? 'Пауза' : LIVE_KEY ? 'В эфире' : 'Демо', ended || paused);

  const late = $('late');
  if (ended) {
    late.classList.add('closed');
    $('late-cap').textContent = 'Финиш';
    $('late-t').textContent = g.endedAt ? clock(g.endedAt) : '—';
  } else if (cur > g.lastRebuyLevel) {
    late.classList.add('closed');
    $('late-cap').textContent = 'До закрытия RE';
    $('late-t').textContent = 'Закрыта';
  } else {
    late.classList.remove('closed');
    $('late-cap').textContent = 'До закрытия RE';
    const after = lv.slice(cur + 1, g.lastRebuyLevel + 1).reduce((s, l) => s + l.minutes * MIN, 0);
    $('late-t').textContent = t ? hhmmss(left + after) : '—';
  }
}

/* ============ звук ============ */
const WARN_MS = 60000;
let autoplayBlocked = navigator.getAutoplayPolicy?.('mediaelement') !== 'allowed';
let soundOn = true;
try { soundOn = localStorage.getItem('board-sound') !== 'off'; } catch (e) {}


const soundBase = new URL('../audio/', document.currentScript.src);
const sounds = new Map();
for (const name of ['warning', 'reentry', 'level', 'chat', 'knockout', 'join', 'sound-on', 'sound-off',
  'registration-closed', 'pause', 'resume', 'win']) {
  const clip = new Audio(new URL(name + '.mp3', soundBase));
  clip.preload = 'auto';
  sounds.set(name, clip);
}

function playSound(name) {
  if (name !== 'sound-off' && !soundOn) return;
  const clip = sounds.get(name);
  clip.currentTime = 0;
  clip.play().then(() => {
    autoplayBlocked = false;
    updateSoundButton();
  }).catch(err => {
    if (err.name === 'NotAllowedError' && soundOn) {
      autoplayBlocked = true;
      updateSoundButton();
    }
  });
}

function playWarning() {
  playSound('warning');
}

function playLevelUp() {
  playSound('level');
}

function playNewEvents(fresh) {
  const busted = fresh.some(e => e.type === 'BUST');
  if (busted) playSound('knockout');
  if (fresh.some(e => e.type === 'REBUY')) {
    if (busted) setTimeout(() => playSound('reentry'), 1300);
    else playSound('reentry');
  }
  if (fresh.some(e => e.type === 'JOIN')) playSound('join');
}

function updateSoundButton() {
  const btn = $('sound');
  const waiting = soundOn && autoplayBlocked;
  const active = soundOn && !waiting;
  btn.toggleAttribute('data-waiting', waiting);
  btn.title = waiting ? 'Нажмите, чтобы включить звук' : active ? 'Выключить звук' : 'Включить звук';
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', String(active));
  btn.innerHTML = active || waiting ? ICONS.sound : ICONS.muted;
}

$('sound').addEventListener('click', e => {
  e.stopPropagation();
  if (!soundOn || !autoplayBlocked) soundOn = !soundOn;
  autoplayBlocked = false;
  for (const clip of sounds.values()) clip.pause();
  try { localStorage.setItem('board-sound', soundOn ? 'on' : 'off'); } catch (err) {}
  playSound(soundOn ? 'sound-on' : 'sound-off');
  updateSoundButton();
});
// Первый жест на табло разрешает звук без отдельного нажатия на динамик.
function unlockSound(event) {
  if (!soundOn || !autoplayBlocked || event.target.closest('#sound')) return;
  if (event.type === 'keydown' && ['Enter', ' '].includes(event.key)) return;
  autoplayBlocked = false;
  updateSoundButton();
  playSound('sound-on');
}
addEventListener('click', unlockSound);
addEventListener('keydown', unlockSound);
updateSoundButton();

/* полноэкранный режим табло */
function updateFullscreenButton() {
  const btn = $('fullscreen');
  const active = !!document.fullscreenElement;
  btn.title = active ? 'Выйти из полноэкранного режима' : 'На весь экран';
  btn.setAttribute('aria-label', btn.title);
  btn.innerHTML = active ? ICONS.shrink : ICONS.expand;
}

$('fullscreen').addEventListener('click', async e => {
  e.stopPropagation();
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
  } catch (err) {
    $('fullscreen').title = 'Полноэкранный режим недоступен';
  }
});
$('fullscreen').hidden = !document.fullscreenEnabled;
document.addEventListener('fullscreenchange', updateFullscreenButton);
updateFullscreenButton();

/* Мобильная навигация. На больших экранах все секции уже видны рядом. */
const boardNav = $('board-nav');
// Контурные варианты только для мобильной навигации.
const navIcons = {
  users: lineIcon('<circle cx="9" cy="7" r="3.5"/><path d="M2 21v-2a7 5 0 0 1 14 0v2M16 4a3 3 0 0 1 0 6m2 4q4 1 4 5v2"/>'),
  chips: lineIcon('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14a8 3 0 0 0 16 0V5M4 10a8 3 0 0 0 16 0M4 15a8 3 0 0 0 16 0"/>'),
  trophy: lineIcon('<path d="M6 3h12v5a6 6 0 0 1-12 0zM6 5H2q0 6 5 6m11-6h4q0 6-5 6M12 14v7M7 21h10"/>')
};
for (const icon of boardNav.querySelectorAll('[data-icon]')) {
  const outline = navIcons[icon.dataset.icon];
  if (outline) {
    icon.innerHTML = outline;
    icon.removeAttribute('data-icon');
  }
}
const sections = [...boardNav.querySelectorAll('button')].map(button => ({
  button, panel: $(button.getAttribute('aria-controls'))
}));
let currentSection = sections[0];
let selectedByTap = false;
function followManualScroll() {
  selectedByTap = false;
}
for (const event of ['touchmove', 'wheel', 'keydown', 'pointerdown', 'resize']) {
  addEventListener(event, followManualScroll, { passive: true });
}

function highlightSection(section) {
  if (currentSection === section) return;
  currentSection.button.removeAttribute('aria-current');
  section.button.setAttribute('aria-current', 'location');
  currentSection = section;
}

for (const section of sections) {
  section.button.addEventListener('click', () => {
    selectedByTap = true;
    if (!$('chat-panel').hidden) toggleChat(false);
    if (section.panel.id === 'event-feed') $('events').scrollTop = 0;
    const behavior = REDUCED ? 'instant' : 'smooth';
    if (section === sections[0]) window.scrollTo({ top: 0, behavior });
    else section.panel.scrollIntoView({ block: 'start', behavior });
    highlightSection(section);
    if (!REDUCED) section.panel.animate(
      [{ borderColor: 'var(--blue)', boxShadow: 'inset 0 0 0 1px var(--blue)' }, {}],
      { duration: 850, easing: 'ease-out' }
    );
  });
}

function syncBoardNav() {
  if (!boardNav.offsetHeight) return;
  boardNav.classList.toggle('is-stuck', boardNav.getBoundingClientRect().top <= 0);
  // При плавной прокрутке промежуточные панели не должны перехватывать подсветку.
  if (selectedByTap) return;
  const top = boardNav.getBoundingClientRect().bottom;
  if (scrollY + innerHeight >= document.documentElement.scrollHeight - 1) {
    // У конца страницы несколько кнопок могут приводить к одной позиции прокрутки.
    if (currentSection.panel.getBoundingClientRect().top < top) highlightSection(sections.at(-1));
    return;
  }
  const visible = sections.find(section => section.panel.getBoundingClientRect().bottom > top + 1);
  if (visible) highlightSection(visible);
}
addEventListener('scroll', syncBoardNav, { passive: true });

addEventListener('resize', () => {
  if (isBlank(game)) return;
  syncBoardNav();
  positionLadder();
  fitBank();
  fitEvents();
  fitBlinds();
});

let disconnected = false;
function setStatus(label, pending = false) {
  if ($('status').textContent !== label) $('status').textContent = label;
  $('status').classList.toggle('pending', pending);
  $('pause-offline').hidden = !disconnected;
}

const hostEntry = $('host-entry');
let hostKey = new URLSearchParams(location.hash.slice(1)).get('host');
const miniLaunch = new URLSearchParams(location.search).has('mini');

const actions = $('actions');
const actionDialog = $('action-dialog');
const actionChoices = $('action-choices');
const mobileActions = matchMedia('(max-width: 700px)');
const actionIcons = {
  pause: lineIcon('<path d="M8 5v14M16 5v14"/>'),
  resume: lineIcon('<path d="M6 4v16l14-8z"/>'),
  bust: lineIcon('<circle cx="12" cy="12" r="8"/><path d="M12 1v6m0 10v6M1 12h6m10 0h6"/>'),
  rebuy: lineIcon('<path d="M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5M4 14a8 8 0 0 0 14 4l3-3m0 5v-5h-5"/>'),
  undo: lineIcon('<path d="M9 5l-6 6 6 6M3 11h11a7 7 0 0 1 7 7"/>'),
  join: lineIcon('<circle cx="8" cy="7" r="4"/><path d="M1 21a7 7 0 0 1 14 0M19 7v8m-4-4h8"/>')
};
let controlOptions = null;
let sessionReauthShown=false;
let controlPending = false;
let controlRevision = 0;

function showChoices(title, choices = []) {
  $('action-title').textContent = title;
  actionChoices.replaceChildren();
  for (const [label, select] of choices) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = select;
    actionChoices.append(button);
  }
  if (!actionDialog.open) actionDialog.showModal();
}

async function sendControl(request) {
  const init = miniLaunch && window.Telegram?.WebApp?.initData;
  const auth = init ? { 'X-Telegram-Init-Data': init } : hostKey?{ 'X-Board-Host': hostKey }:{};
  const response = await fetch(`/t/${LIVE_KEY}/control`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(request)
  });
  if (response.status === 403 && hostKey && !init) {
    hostKey = null;
    history.replaceState(history.state, '', location.pathname + location.search);
    if (!chatName) showLoginWidget();
  }
  if(response.status===401&&!init&&!hostKey&&chatName&&!sessionReauthShown){sessionReauthShown=true;showLoginWidget();}
  if ([401, 403, 404].includes(response.status)) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Не удалось выполнить действие');
  return result;
}

function updateActions() {
  const options = controlOptions;
  const available = !!LIVE_KEY && game?.status === 'live' && !!options && !disconnected;
  const player=options?.role==='player';
  actions.hidden = player || !mobileActions.matches || !available;
  hostEntry.hidden = !available || (mobileActions.matches && !player);
  if (available) {
    const href = '/t/' + LIVE_KEY + '/host' +
      (miniLaunch && window.Telegram?.WebApp?.initData ? '?mini' : hostKey?'#'+encodeURIComponent(hostKey):'');
    hostEntry.href = $('host-mobile').href = href;
    hostEntry.lastChild.textContent=player?'Пульт':'Пульт хоста';
  }
  if (actions.hidden) {
    actionDialog.close();
    return;
  }
  const paused = options.paused;
  const enabled = {
    pause: options.timer, bust: options.active?.length > 1, rebuy: options.eligible?.length,
    undo: options.last, join: options.available?.length
  };
  for (const button of actions.querySelectorAll('button')) {
    const action = button.dataset.action;
    const resume = action === 'pause' && paused;
    button.innerHTML = actionIcons[resume ? 'resume' : action];
    if (action === 'pause') button.setAttribute('aria-label', resume ? 'Продолжить' : 'Пауза');
    button.title = button.getAttribute('aria-label');
    button.disabled = controlPending || disconnected || !enabled[action] || (paused && !resume);
  }
}

async function refreshActions() {
  const revision = ++controlRevision;
  const init = miniLaunch && window.Telegram?.WebApp?.initData;
  const options = LIVE_KEY && (hostKey || init || chatName) && game?.status === 'live'
    ? await sendControl({ action: 'options' }).catch(() => null) : null;
  if (revision !== controlRevision) return;
  controlOptions = options;
  if (options?.hostName && !init) chatName = options.hostName;
  updateActions();
}

async function runAction(action, revision, id, by) {
  if (controlPending) return;
  controlPending = true;
  updateActions();
  actionDialog.close();
  try {
    const result = await sendControl({ action, id, by, revision });
    if (!result) throw new Error('Доступ к управлению закрыт');
  } catch (error) {
    showChoices(error.message);
  } finally {
    controlPending = false;
    refreshActions();
  }
}

actions.addEventListener('click', event => {
  const action = event.target.closest('button')?.dataset.action;
  if (!action || !controlOptions) return;
  const options = controlOptions;
  if (action === 'pause') return runAction(action, options.revision);
  if (action === 'undo') return showChoices('Отменить последнее действие? ' + options.last,
    [['Отменить действие', () => runAction(action, options.revision)]]);
  const choose = player => {
    if (action !== 'bust') return runAction(action, options.revision, player.id);
    const choices = options.active.filter(p => p.id !== player.id)
      .map(p => [p.name, () => runAction(action, options.revision, player.id, p.id)]);
    choices.push(['Без knockout', () => runAction(action, options.revision, player.id, null)]);
    showChoices('Кто выбил ' + player.name + '?', choices);
  };
  const list = { bust: options.active, rebuy: options.eligible, join: options.available }[action];
  showChoices({ bust: 'Кто выбыл?', rebuy: 'Кто возвращается?', join: 'Кого добавить?' }[action],
    list.map(p => [p.name, () => choose(p)]));
});
$('action-close').onclick = () => actionDialog.close();
mobileActions.addEventListener('change', updateActions);

function receive(data) {
  if (disconnected) {
    clearEffect();
    animate = false;
    prevLeft = null;
  }
  disconnected = false;
  if (data.serverNow) clockOffset = data.serverNow - Date.now();
  if (Number.isFinite(data.viewers)) $('viewer-count').textContent = data.viewers;
  render(data);
  refreshActions();
}

/* ============ чат зрителей ============ */
let chatName = '';
try { chatName = localStorage.getItem('board-auth-name-v1') || ''; } catch (e) {}

function acceptTelegramAuth(user) {
  const hash = user.hash;
  const profile = { ...user }; delete profile.hash;
  fetch(`/t/${LIVE_KEY}/auth`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ user: profile, hash }) })
    .then(res => res.ok ? res.json() : null)
    .then(data => {
      if (!data) return;
      localStorage.setItem('board-auth-name-v1', data.name || 'Зритель');
      location.reload();
    })
    .catch(() => {});
}
window.onTelegramAuth = acceptTelegramAuth;
function showLoginWidget() {
  $('auth-gate').hidden=false;
  $('stage').inert=true;
  $('telegram-auth').textContent='';
  const widget=document.createElement('script');
  widget.src='https://telegram.org/js/telegram-widget.js?22';widget.async=true;
  widget.dataset.telegramLogin=document.querySelector('meta[name="telegram-bot-username"]').content;widget.dataset.size='large';
  widget.dataset.userpic='false';widget.dataset.onauth='onTelegramAuth(user)';
  $('telegram-auth').appendChild(widget);
}
async function authorizeMiniBoard() {
  if(!LIVE_KEY)return;
  const app=window.Telegram?.WebApp;
  app?.ready();app?.expand();
  if(!app?.initData){if(!chatName)showLoginWidget();else{$('auth-gate').hidden=true;if(game)render(game);}return;}
  try {
    const response=await fetch(`/t/${LIVE_KEY}/auth`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:app.initData})});
    if(!response.ok)throw Error('Авторизация не прошла');
    const data=await response.json();chatName=data.name||'Зритель';
    try{localStorage.setItem('board-auth-name-v1',chatName);}catch{};
    $('auth-gate').hidden=true;$('stage').inert=false;if(game)render(game);refreshActions();
  }catch{chatName='';showLoginWidget();}
}
if(LIVE_KEY&&new URLSearchParams(location.search).has('mini')){
  $('auth-gate').hidden=false;$('stage').inert=true;$('telegram-auth').textContent='Вход через Telegram…';
  const sdk=document.createElement('script');sdk.src='https://telegram.org/js/telegram-web-app.js';sdk.onload=authorizeMiniBoard;sdk.onerror=authorizeMiniBoard;document.head.append(sdk);
}else if(!chatName&&LIVE_KEY&&!hostKey)showLoginWidget();


function showChatMessage(message) {
  const toast = document.createElement('div');
  toast.className = 'chat-toast';
  const name = document.createElement('b');
  name.textContent = message.name || 'Зритель';
  const text = document.createElement('span');
  text.textContent = message.text;
  toast.append(name, text);
  $('chat-toasts').appendChild(toast);
  playSound('chat');
  setTimeout(() => toast.remove(), 10500);
}

function toggleChat(open) {
  $('chat-panel').hidden = !open;
  $('chat-launch').setAttribute('aria-expanded', String(open));
  $(open ? 'chat-input' : 'chat-launch').focus();
}
$('chat-launch').addEventListener('click', () => toggleChat($('chat-panel').hidden));
addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('chat-panel').hidden) toggleChat(false);
});
$('chat-form').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  if (!LIVE_KEY) {
    showChatMessage({ name: 'Демо', text });
    input.value = '';
    return;
  }
  if (!chatName) {
    chatName = (prompt('Как вас подписать в чате?', 'Зритель') || 'Зритель').trim().slice(0, 32) || 'Зритель';
    try { localStorage.setItem('board-auth-name-v1', chatName); } catch (err) {}
  }
  try {
    const res = await fetch(`/t/${LIVE_KEY}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: chatName, text })
    });
    $('chat-error').hidden = res.ok;
    if (res.ok) input.value = '';
  } catch (err) { $('chat-error').hidden = false; }
});

if (!LIVE_KEY) $('viewer-count').textContent = '5';
paintIcons();
if (LIVE_KEY) {
  // EventSource сам переподключается после обрыва; сервер при подключении сразу шлёт состояние
  const src = new EventSource(`/t/${LIVE_KEY}/stream`);
  src.addEventListener('error', () => {
    disconnected = true;
    updateActions();
    setStatus('Нет связи', true);
  });
  src.addEventListener('state', e => receive(JSON.parse(e.data)));
  src.addEventListener('chat', e => showChatMessage(JSON.parse(e.data)));
} else {
  const demo = demoGame();
  if (new URLSearchParams(location.search).has('finished')) {
    const remaining = Object.keys(demo.players).filter(id => !demo.busted.includes(id));
    while (remaining.length > 1) {
      const id = remaining.pop();
      demoBust(demo, id, remaining[0], new Date(Date.now() - (remaining.length - 1) * MIN).toISOString());
    }
  }
  render(demo);
  refreshActions();
  // демо: → — следующий уровень, B — knockout, R — re-entry, P — пауза
  addEventListener('keydown', e => {
    if (e.target === $('chat-input') || game.status === 'finished') return;
    const g = game, at = new Date().toISOString();
    if (e.code === 'KeyP' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (g.timer.pausedRemainingMs == null) {
        g.timer.pausedRemainingMs = Math.max(0, g.timer.levelEndsAt - now());
      } else {
        g.timer.levelEndsAt = now() + g.timer.pausedRemainingMs;
        g.timer.pausedRemainingMs = null;
      }
      render(g);
      return refreshActions();
    }
    if (g.timer.pausedRemainingMs != null) return;
    if (e.key === 'ArrowRight') return demoNextLevel(g);
    const alive = Object.keys(g.players).filter(id => !g.busted.includes(id));
    if ((e.key === 'b' || e.key === 'и') && alive.length > 1) {
      const id = alive[alive.length - 1], by = alive[Math.floor(Math.random() * (alive.length - 1))];
      demoBust(g, id, by, at);
      render(g);
    }
    if ((e.key === 'r' || e.key === 'к') && g.busted.length && g.blindLevel <= g.lastRebuyLevel) {
      const id = g.busted.find(x => g.rebuys[x] < g.maxRebuys);
      if (!id) return;
      g.busted = g.busted.filter(x => x !== id); g.rebuys[id]++;
      g.log.push({ type: 'REBUY', id, at });
      render(g);
    }
  });
}
// после загрузки шрифтов меняются ширины и высоты строк — пересчитываем размеры цифр и сколько событий влезает
document.fonts.ready.then(() => { if (!isBlank(game)) render(game); });
setInterval(renderTimers, 1000);
