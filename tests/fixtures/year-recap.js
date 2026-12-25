const { gamePoints } = require('../../src/scoring');

const year = 2026;
const profiles = [
  { id: 1, name: 'Лера' },
  { id: 2, name: 'Миша' },
  { id: 3, name: 'Саша' },
  { id: 4, name: 'Аня' },
  { id: 5, name: 'Лёша' }
];
const guests = ['Яна', 'Паша', 'Вика', 'Рома', 'Оля', 'Женя', 'Ника', 'Илья', 'Таня', 'Дима', 'Соня', 'Кирилл'];

function fixtureDatabase(Database) {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE games (id TEXT PRIMARY KEY, date TEXT NOT NULL, ended_at TEXT, events_log TEXT,
                        buy_in INTEGER NOT NULL, chip_stack INTEGER NOT NULL);
    CREATE TABLE results (game_id TEXT, telegram_id INTEGER, player_name TEXT, place INTEGER,
                          rebuys INTEGER, knockouts INTEGER, total_points REAL);
  `);
  const insertGame = db.prepare('INSERT INTO games VALUES (?, ?, ?, ?, ?, ?)');
  const insertResult = db.prepare('INSERT INTO results VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insertDemo = db.transaction(() => {
    for (let index = 0; index < 60; index++) {
      const recent = index >= 52;
      const table = new Map();
      const regularPlace = index < 8 ? 5 : recent ? index % 3 + 1 : (index * 5 + Math.floor(index / 7)) % 6 + 1;
      table.set(regularPlace, profiles[4]);
      const put = (player, preferred) => {
        const order = [preferred, 5, 6, 4, 3, 2, 1];
        table.set(order.find(place => !table.has(place)), player);
      };
      if (index === 0) put(profiles[0], 1);
      if ([13, 36].includes(index)) put(profiles[1], index === 13 ? 3 : 4);
      if ([4, 9, 21, 31, 44, 56].includes(index)) put(profiles[2], 4);
      if (index % 3 === 0 || [14, 53].includes(index)) put(profiles[3], 1 + (index * 3 + Math.floor(index / 3)) % 6);
      for (let place = 1; place <= 6; place++) {
        if (table.has(place)) continue;
        let guest = (index + place) % guests.length;
        while ([...table.values()].some(player => player.id === 100 + guest)) guest = (guest + 1) % guests.length;
        table.set(place, { id: 100 + guest, name: guests[guest] });
      }

      const start = Date.UTC(year, 0, 3 + Math.floor(index * 5.85), 15);
      const at = minutes => new Date(start + minutes * 60000).toISOString();
      const id = `demo-${index}`;
      const winner = table.get(1);
      const late = table.get(5);
      const reentry = table.get(6);
      const rebuys = index % 4 === 1 ? 1 : 0;
      const events = [{ type: 'JOIN', id: String(late.id), at: at(22) }];
      if (rebuys) {
        events.push({ type: 'BUST', id: reentry.id, by: winner.id, at: at(42) });
        events.push({ type: 'REBUY', id: reentry.id, at: at(57) });
      }
      const knockoutCounts = new Map(rebuys ? [[winner.id, 1]] : []);
      for (let place = 6; place >= 2; place--) {
        const by = index % 3 === 1 && place >= 4 ? table.get(3).id : winner.id;
        events.push({ type: 'BUST', id: table.get(place).id, by: String(by), at: at(100 + (6 - place) * 25) });
        knockoutCounts.set(by, (knockoutCounts.get(by) || 0) + 1);
      }
      const buyIn = index % 5 === 0 ? 1000 : 0;
      const chipStack = index % 2 === 0 ? 500 : 1000;
      insertGame.run(id, at(0), at(215), JSON.stringify(events), buyIn, chipStack);
      for (const [place, player] of table) {
        const entries = place === 6 ? rebuys : 0;
        const knockouts = knockoutCounts.get(player.id) || 0;
        const { total } = gamePoints({ place, N: table.size, rebuys: entries, knockouts, multiplier: 1 });
        insertResult.run(id, player.id, player.name, place, entries, knockouts, total);
      }
    }
  });
  insertDemo();
  return db;
}

module.exports = { fixtureDatabase, profiles };
