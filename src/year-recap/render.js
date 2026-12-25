const { TIME_ZONE } = require('./stats');
const chat = require('./chat2026');

const number = new Intl.NumberFormat('ru-RU');
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', signDisplay: 'exceptZero' });
const date = new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, day: 'numeric', month: 'long' });
const fullDate = new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, dateStyle: 'long' });
const month = new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, month: 'long' });
const monthList = new Intl.ListFormat('ru-RU');
const weekday = { Mon: 'понедельник', Tue: 'вторник', Wed: 'среда', Thu: 'четверг', Fri: 'пятница', Sat: 'суббота', Sun: 'воскресенье' };
const pluralRules = new Intl.PluralRules('ru');

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function quantity(value, one, few, many) {
  const form = { one, few, many, other: many }[pluralRules.select(value)];
  return `${number.format(value)} ${form}`;
}

const tournaments = value => quantity(value, 'турнир', 'турнира', 'турниров');
const knockouts = value => quantity(value, 'нокаут', 'нокаута', 'нокаутов');
const capitalize = text => text[0].toLocaleUpperCase('ru') + text.slice(1);
const tableDate = result => date.format(new Date(result.date));
const formatRoi = value => percent.format(value / 100);

function monthlyChart(calendar, year) {
  const bars = calendar.monthlyCounts.map((count, index) => {
    const name = month.format(new Date(Date.UTC(year, index, 15)));
    const peak = count === calendar.month.count;
    return `<li aria-label="${name}, ${tournaments(count)}" class="${peak ? 'peak' : ''}">
      <span>${count || ''}</span>
      <i style="height: ${70 * count / calendar.month.count}%"></i>
      <span>${capitalize(name[0])}</span>
    </li>`;
  });
  return `<ol class="months" aria-label="Турниры по месяцам">${bars.join('')}</ol>`;
}

function durationLabel(ms) {
  const minutes = Math.floor(ms / 60000);
  if (!minutes) return 'Меньше минуты';
  const hours = Math.floor(minutes / 60);
  return [hours && `${number.format(hours)} ч`, minutes % 60 && `${minutes % 60} мин`].filter(Boolean).join(' ');
}

function seasonIntro(count) {
  if (count === 1) return 'Короткий метр. Вся интрига в одной игре.';
  if (count === 2) return 'На первую игру можно попасть случайно. На вторую уже тянет.';
  if (count > 52) return 'Турниров больше, чем недель в году. Так вот что значит «сыграем по-быстрому».';
  if (count >= 20) return 'На вопрос «Ты сегодня с нами?» уже можно настроить автоответ.';
  return '';
}

function finishStory({ count, wins, topThree, bestPlace, places }, comment) {
  const date = tableDate(bestPlace);
  if (count === 1) {
    return wins ? `${date} — 1-е место. Побед — 100%. Размер выборки оставим за кадром.` : `Твой результат ${date}.`;
  }
  if (wins === count) return 'Каждый турнир заканчивался одинаково. Все фишки у тебя.';
  if (comment) {
    const best = wins ? '' : `Лучший финиш — ${date}. `;
    return `${comment} ${best}Финишей в тройке — ${topThree} из ${count}.`;
  }
  if (wins) {
    const podiums = `Финишей в тройке — ${topThree} из ${count}.`;
    return topThree > count / 2 ? `${podiums} Пора оставлять там тапочки.` : podiums;
  }
  const bestCount = places.find(([place]) => place === bestPlace.place)[1];
  if (bestPlace.place === 4 && bestCount > 1) {
    return `В ${bestCount} из ${count} турниров до тройки не хватило одного места. Впервые — ${date}.`;
  }
  return `Лучший финиш — ${date}.${topThree ? ` Попаданий в тройку — ${topThree}.` : ''}`;
}

function seasonMovie({ count, wins, topThree, results, shift, style, calendar, ideal }) {
  if (wins === count) return ['Стоп, снято!', 'Идеальный сезон. Пусть в продолжении будет больше серий!'];
  if (count === 1) return ['В главной роли', 'Одна игра за год. Ждём продолжения с тем же актёрским составом!'];
  if (count === 2) return ['Карманная пара', 'Две игры уже есть. Пусть на флопе доедет сет!'];
  if (shift && shift.last > shift.first) {
    const finale = shift.last === shift.size
      ? `В конце сезона — ${shift.size} раз подряд в тройке.`
      : `В тройке на финише сезона — ${shift.last} из ${shift.size}.`;
    return ['Берегу силы на финал', `${finale} Пусть следующий сезон так и начнётся!`];
  }
  if (results.at(-1).place === 1) return ['Последнее слово за мной', 'Закончить сезон победой — и сразу пустить титры.'];
  if (calendar.monthlyCounts.every(Boolean)) return ['Двенадцать месяцев', 'В каждом месяце нашлось время для покера. Пусть и в новом календаре всё сойдётся!'];
  if (style?.type === 'no-reentry' && style.count === count) {
    return ['С первого дубля', `${tournaments(count)} без единого re-entry. Пусть и дальше хватает одного стека!`];
  }
  if (ideal.knockouts >= 3) return ['Места освобождаются', `За одну игру — ${knockouts(ideal.knockouts)}. Каскадёры просят прибавку.`];
  if (topThree > count / 2) return ['Знакомые всё лица', 'Больше половины турниров в тройке. В титрах можно поставить имя заранее.'];
  return ['Продолжение следует', 'Фишки собраны, карты в колоде. Кто раздаёт в следующем году?'];
}

function cardsFor(report, meta) {
  const { count, time, results, wins, topThree, places, bestPlace, ideal, calendar, duels, opponents, shift, style } = report;
  const withChat = meta.year === 2026;
  const notes = withChat ? chat.notesFor(report) : {};
  const cards = [];

  function add(id, title, lead, detail = '', body = '', tone = '') {
    cards.push({ id, title, lead, detail, body, tone });
  }

  function facts(rows) {
    return `<dl class="facts">${rows.map(([label, value, note]) => `<div><dt>${escapeHtml(label)}</dt>
      <dd>${escapeHtml(value)}${note ? `<small>${escapeHtml(note)}</small>` : ''}</dd></div>`).join('')}</dl>`;
  }

  function opponentLine(top, measure) {
    return `${top.names.join(', ')} · ${measure(top.count)}${top.names.length > 1 ? ' у каждого' : ''}`;
  }

  const films = Math.floor(time.ms / (90 * 60000));
  const timeCoverage = time.count < count ? `Личное время известно для ${time.count} из ${count} турниров.` : '';
  add('start', 'каким был твой покерный год?', report.name, '', withChat ? chat.cover : '', 'cover');
  add('time', 'Твой год за столом', tournaments(count), notes.intro || seasonIntro(count));
  if (time.count) {
    const filmFact = films >= 2 ? facts([['Хватило бы на', `${quantity(films, 'фильм', 'фильма', 'фильмов')} по 90 минут`]]) : '';
    add('duration', 'Время за столом', durationLabel(time.ms), [notes.duration, timeCoverage].filter(Boolean).join(' '), filmFact);
  }

  if (count > 1) {
    const months = calendar.month.keys.sort((a, b) => a - b).map(key => month.format(new Date(Date.UTC(meta.year, key - 1, 15))));
    const weekdays = Object.keys(weekday).filter(key => calendar.weekday.keys.includes(key)).map(key => weekday[key]);
    const dayCount = calendar.weekday.count;
    const daysLabel = weekdays.length > 1 ? 'Самые частые дни' : 'Самый частый день';
    const daysValue = `${capitalize(weekdays.join(', '))} · ${tournaments(dayCount)}${weekdays.length > 1 ? ' в каждый из этих дней' : ''}`;
    const peak = calendar.month.count;
    const monthLead = months.length > 3 ? quantity(months.length, 'месяц', 'месяца', 'месяцев') : capitalize(monthList.format(months));
    const monthDetail = months.length === 1 ? `${capitalize(tournaments(peak))} за месяц — больше всего за сезон.`
      : `${peak === 1 ? 'По одному турниру' : `По ${tournaments(peak)}`} в каждом. Это самые активные месяцы сезона.`;
    add('calendar', 'Твой покерный календарь', monthLead, monthDetail,
      monthlyChart(calendar, meta.year) + facts([[daysLabel, daysValue, notes.calendar]]));
  }

  if (withChat) {
    add('poll', 'Чат лиги · 20 ноября', 'Покер тудей?', 'Из архива опросов · 8 голосов', chat.poll);
  }

  const finish = wins ? quantity(wins, 'победа', 'победы', 'побед') : `${bestPlace.place}-е место`;
  const maxPlaceCount = Math.max(...places.map(([, total]) => total));
  const distribution = count > 1 ? `<ul class="places" aria-label="Распределение мест">${places.map(([place, total]) =>
    `<li><span>${place}-е место</span><meter min="0" max="${maxPlaceCount}" value="${total}" aria-label="${place}-е место"></meter><strong>${total}</strong></li>`).join('')}</ul>` : '';
  add('finish', 'На финише', finish, finishStory(report, notes.finish), distribution, 'gold');

  if (shift) {
    add('shift', 'Поворот сезона', shift.last > shift.first ? 'А вот и камбэк' : 'С места в карьер',
      `Попаданий в тройку на старте — ${shift.first} из ${shift.size}. На финише — ${shift.last} из ${shift.size}.`,
      `<figure class="chart"><canvas width="720" height="220" data-places="${results.map(result => result.place).join(',')}" role="img" aria-label="Места по порядку турниров: ${results.map(result => result.place).join(', ')}"></canvas><figcaption><span>Первая игра</span><span>Последняя игра</span></figcaption></figure>`);
  } else if (count > 1) {
    const first = results[0];
    const last = results.at(-1);
    add('season-ends', 'Первый и\u00a0последний турниры года', '',
      first.place === last.place ? 'Кажется, это место за тобой забронировали.' : '',
      facts([
        [`Первый турнир · ${tableDate(first)}`, `${first.place}-е место`],
        [`Последний турнир · ${tableDate(last)}`, `${last.place}-е место`]
      ]));
  }

  if (style) {
    const noReentry = style.type === 'no-reentry';
    const styleDetail = noReentry
      ? 'Столько турниров без повторного входа. Кнопка re-entry могла взять отпуск.'
      : 'В стольких турнирах на твоём счету хотя бы один нокаут.';
    add('style', 'Покерный почерк', `${style.count} из ${count}`, styleDetail,
      `<div class="ring" aria-hidden="true" style="--ratio: ${style.count / count}">${number.format(Math.round(style.count / count * 100))}%</div>`);
  }

  const pointsTitle = count === 1 ? 'В зачёт лиги' : 'Рекорд по очкам';
  const pointsDetail = count === 1 ? '' : `${tableDate(ideal)} — ${ideal.place}-е место. Твой максимум за одну игру.`;
  add('ideal', notes.ideal || pointsTitle, quantity(ideal.points, 'очко', 'очка', 'очков'),
    count === 1 && notes.ideal ? 'В зачёт лиги' : pointsDetail,
    ideal.knockouts ? facts([['За эту игру', knockouts(ideal.knockouts)]]) : '', 'gold');

  const { chips, rub } = report.roi;
  if (chips !== null || rub !== null) {
    const rubExample = value => `В платных турнирах на каждые 100 ₽ взносов — ${number.format(100 + value)} ₽ призовых.`;
    const lead = chips === null ? `${formatRoi(rub)} в рублях` : `${formatRoi(chips)} в фишках`;
    const example = chips === null ? rubExample(rub) :
      `На каждые 100 фишек взносов — ${quantity(100 + chips, 'фишка', 'фишки', 'фишек')} призовых.`;
    const rubFact = chips !== null && rub !== null ? facts([['Доходность в рублях', formatRoi(rub), rubExample(rub)]]) : '';
    const receipt = withChat && results.some(game => game.rebuys > 0) ? chat.delivery : '';
    add('roi', 'Доходность за сезон', lead,
      `Процент показывает, насколько призовые выше или ниже взносов за все входы, включая повторные. ${example}`,
      rubFact + (notes.roi ? `<p class="detail">${escapeHtml(notes.roi)}</p>` : '') + receipt, 'gold');
  }

  const allKnockedOut = count === 1 && duels.knockedOut?.names.length === opponents.count;
  if (duels.knockedBy || duels.knockedOut) {
    const rows = [];
    if (duels.knockedBy) rows.push(['Кто чаще всего выбивает тебя', opponentLine(duels.knockedBy, knockouts)]);
    if (duels.knockedOut) rows.push([allKnockedOut ? 'Твои нокауты' : 'Кого ты чаще всего выбиваешь', opponentLine(duels.knockedOut, knockouts)]);
    const sweep = allKnockedOut ? ` В твоём списке весь стол — ${quantity(opponents.count, 'соперник', 'соперника', 'соперников')}.` : '';
    add('duels', 'Личные встречи', '', [`По записанным нокаутам.${sweep}`, notes.duels].filter(Boolean).join(' '), facts(rows));
  }

  if (opponents.count && !allKnockedOut) {
    const inseparable = count >= 3 && opponents.top.count === count;
    add('roster', 'За одним столом', quantity(opponents.count, 'соперник', 'соперника', 'соперников'),
      inseparable ? 'У вас точно разные календари? Весь твой сезон за одним столом.' : '',
      facts([['Чаще всего встречались', opponentLine(opponents.top, tournaments)]]));
  }

  const [movie, tagline] = notes.movie || seasonMovie(report);
  const summaryTime = time.count
    ? ['За столом', durationLabel(time.ms), time.count < count ? `В ${time.count} из ${count} турниров` : '']
    : ['Очки за сезон', number.format(results.reduce((total, result) => total + result.points, 0))];
  const summaryRoi = chips ?? rub;
  add('summary', `${report.name} · Твой год в кино`, `«${movie}»`, `${tagline} С Новым годом!`, facts([
    ['Турниры', count], wins ? ['Победы', wins] : topThree ? ['Топ-3', topThree] : ['Лучшее место', `${bestPlace.place}-е`],
    summaryTime, ['Доходность', summaryRoi === null ? '—' : formatRoi(summaryRoi)]
  ]) + (withChat ? chat.credits : '') + `<div class="share" hidden data-share>
    <button class="primary" type="button" data-share-button>Поделиться</button>
    <label hidden data-share-fallback>Ссылка на твои итоги <input type="text" readonly data-share-link></label>
    <span role="status" data-share-status></span>
  </div>`, 'gold');
  return cards;
}

function renderReport(report, meta) {
  const cards = cardsFor(report, meta);
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="referrer" content="no-referrer">
  <title>Итоги года ${meta.year} · STRC Poker</title>
  <link rel="stylesheet" href="../recap.css">
  <script src="../recap.js" defer></script>
</head>
<body>
  <main class="recap" data-public-url="${escapeHtml(meta.url || '')}">
    <header class="masthead"><span class="brand"><span class="brand-mark" aria-hidden="true">♠</span> STRC Poker</span><span class="edition">Итоги ${meta.year}</span></header>
    <div class="timeline" hidden data-timeline>
      <div class="progress" data-progress aria-hidden="true">${cards.map(() => '<span></span>').join('')}</div>
      <span data-page></span>
    </div>
    <div class="stage">
      <div class="cards">
${cards.map(({ id, title, lead, detail, body, tone }, index) => {
  const heading = index === 0
    ? `<h1 id="title-start" tabindex="-1"><span>${escapeHtml(lead)},</span> ${escapeHtml(title)}</h1>`
    : `<h2 id="title-${id}" tabindex="-1">${escapeHtml(title)}</h2>
          ${lead ? `<p class="lead${lead.length > 15 ? ' long' : ''}">${escapeHtml(lead)}</p>` : ''}`;
  return `      <section id="${id}" class="card ${tone}" aria-labelledby="title-${id}">
        <div class="copy">
          ${heading}
          ${detail ? `<p class="detail">${escapeHtml(detail)}</p>` : ''}
        </div>
        ${id === 'start' ? body : body && `<div class="visual">${body}</div>`}
      </section>`;
}).join('\n')}
      </div>
      <nav class="navigation" aria-label="Карточки итогов года" hidden data-navigation>
        <button type="button" data-prev>Назад</button>
        <button class="primary" type="button" data-next>Начать</button>
      </nav>
    </div>
    <footer>Данные на ${escapeHtml(fullDate.format(new Date(meta.asOf)))}</footer>
  </main>
</body>
</html>
`;
}

module.exports = { renderReport, escapeHtml };
