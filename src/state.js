const fs = require('fs');
const path = require('path');
const { PROJECT_ROOT } = require('./paths');
const { EventEmitter } = require('events');

// изменения столов — на них подписано веб-табло (scoreboard.js), чтобы обновляться сразу после
// действия в боте. 'change' (ownerId, state) — стол записан; 'clear' (ownerId, prevState) — стол закрыт
const gameEvents = new EventEmitter();

// несколько одновременных столов: файл хранит { [ownerId]: gameState }
const GAMES_FILE = path.join(PROJECT_ROOT, 'active_games.json');

function loadGames() {
  if (!fs.existsSync(GAMES_FILE)) return {};
  return JSON.parse(fs.readFileSync(GAMES_FILE, 'utf8'));
}

function saveGames(games) {
  fs.writeFileSync(GAMES_FILE, JSON.stringify(games, null, 2));
}

function getState(ownerId) {
  const games = loadGames();
  return games[ownerId] || null;
}

function setState(ownerId, state) {
  const games = loadGames();
  games[ownerId] = state;
  saveGames(games);
  gameEvents.emit('change', Number(ownerId), state);
}

// finalState — итоговое состояние стола при нормальном завершении (с endedAt, который в файл не
// пишется); без него стол считается отменённым/прерванным
function clearState(ownerId, finalState = null) {
  const games = loadGames();
  const prev = games[ownerId] || null;
  delete games[ownerId];
  saveGames(games);
  if (finalState || prev) gameEvents.emit('clear', Number(ownerId), finalState || prev);
}

// передача стола другому организатору: одна запись файла, чтобы стол ни на миг не пропал
// (иначе табло увидело бы 'clear' и показало турнир завершённым). false — у нового уже есть свой стол
function moveState(fromOwnerId, toOwnerId, state) {
  const games = loadGames();
  if (games[toOwnerId]) return false;
  delete games[fromOwnerId];
  games[toOwnerId] = state;
  saveGames(games);
  gameEvents.emit('change', Number(toOwnerId), state);
  return true;
}

// [{ ownerId: Number, state }] — для панели "Активные игры" у владельца
function getActiveGames() {
  const games = loadGames();
  return Object.keys(games).map(ownerId => ({ ownerId: Number(ownerId), state: games[ownerId] }));
}

function hasActiveGames() {
  const games = loadGames();
  return Object.keys(games).length > 0;
}

// турниры, ожидающие подтверждения владельца, прежде чем попасть в статистику
const APPROVALS_FILE = path.join(PROJECT_ROOT, 'pending_approvals.json');

function getApprovals() {
  if (!fs.existsSync(APPROVALS_FILE)) return {};
  return JSON.parse(fs.readFileSync(APPROVALS_FILE, 'utf8'));
}

function saveApprovals(approvals) {
  fs.writeFileSync(APPROVALS_FILE, JSON.stringify(approvals, null, 2));
}

function addPendingApproval(id, data) {
  const approvals = getApprovals();
  approvals[id] = { ...data, createdAt: data.createdAt || Date.now() };
  saveApprovals(approvals);
}

function getPendingApproval(id) {
  return getApprovals()[id] || null;
}

function getAllPendingApprovals() {
  return getApprovals();
}

function removePendingApproval(id) {
  const approvals = getApprovals();
  delete approvals[id];
  saveApprovals(approvals);
}

module.exports = {
  getState,
  setState,
  clearState,
  moveState,
  getActiveGames,
  hasActiveGames,
  addPendingApproval,
  getPendingApproval,
  getAllPendingApprovals,
  removePendingApproval,
  gameEvents,
  GAMES_FILE,
  APPROVALS_FILE
};
