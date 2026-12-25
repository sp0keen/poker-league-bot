// Эпизоды из чата STRC Poker. Экспорт страниц не требует архива переписки.
const cover = `<button class="hand" type="button" aria-label="Перевернуть тузы" aria-pressed="false" data-hand>
  <span class="winning-hand" hidden>
    <span class="playing-card">7♦</span><span class="playing-card">2♣</span>
    <strong>Победные</strong>
  </span>
</button>`;

const poll = `<div class="poll">
  <div><span>⛽ Газ</span><b>3</b><meter min="0" max="8" value="3" aria-label="Газ"></meter></div>
  <div><span>Не газ</span><b>3</b><meter min="0" max="8" value="3" aria-label="Не газ"></meter></div>
  <div><span>Ещё подумаю</span><b>2</b><meter min="0" max="8" value="2" aria-label="Ещё подумаю"></meter></div>
</div>
<blockquote class="reply"><cite>Шерон · 15:34</cite>А че вы репу чешите тогда? Хули думать, делать надо</blockquote>`;

const credits = `<details class="credits">
  <summary>А завтра кто-то хочет в покер?</summary>
  <div class="conversation">
    <strong>Чат лиги · 18 октября</strong>
    <p><time>04:40</time><span>Всех ненавижу. Когда следующая игра, мрази?</span></p>
    <p><time>15:50</time><span>Сегодня опять у тебя?</span></p>
    <p><time>16:11</time><span>Да блять естественно</span></p>
  </div>
</details>`;

const delivery = `<details class="delivery">
  <summary>▲ ALL IN</summary>
  <div>Заказали фишки ALL IN и DEALER. Ждали месяц. <strong>Приехала бритва.</strong></div>
</details>`;

function notesFor(report) {
  const { count, time, calendar, places, wins, duels, roi, results } = report;
  const days = calendar.weekday.keys;
  const notes = {};

  // Вместо вводной реплики у финалистки хедзапа 13 декабря своя концовка.
  if (results.some(game => game.date === '2026-12-13T16:16:17.800Z' && game.place === 2)) {
    notes.movie = ['Три с половиной фишки', 'Зрители уже дома, а вы с Профессором всё ещё играете хедзап.'];
  } else if (count >= 3 && days.length === 1 && ['Thu', 'Fri'].includes(days[0])) {
    notes.calendar = days[0] === 'Thu' ? 'DIRTY THURSDAY' : 'DIRTY FRIDAY';
  } else if (time.ms > 100 * 3600000) {
    notes.duration = '«Мои сип-часы уже не выдерживают»';
  } else if (count >= 20) {
    notes.intro = 'Как будто покер вайб имеется…';
  } else if (count === 2) {
    notes.intro = 'Первый раз — «ещё подумаю». Второй — «газ».';
  }

  const seconds = places.find(([place]) => place === 2)?.[1] ?? 0;
  const professor = 'Данил Шеронов';
  const lectures = report.opponents.meetings?.find(row => row.name === professor);
  if (seconds >= 2 && seconds > wins) {
    notes.finish = 'Второе место жмёт.';
  } else if (lectures && [duels.knockedOut, duels.knockedBy].some(top => top?.names.includes(professor))) {
    notes.duels = `Лекций Профессора прослушано — ${lectures.count}. Столько раз вы играли за одним столом.`;
  } else if (roi.rub > 0) {
    notes.roi = '— А деньги куда пойдут? — В карман победителю.';
  } else {
    notes.ideal = 'А ПО ИГРЕ БЛЯТЬ????';
  }

  return notes;
}

module.exports = { cover, poll, credits, delivery, notesFor };
