require('dotenv').config();
const crypto = require('crypto');
const { Telegraf, Markup, Input } = require('telegraf');
const { PLACEMENT_POINTS, pointsMultiplier, tournamentStandings, gamePoints } = require('./src/scoring');
const { financialResult } = require('./src/finance');
const {
  registerPlayer,
  getAllPlayers,
  getPlayerByTelegramId,
  saveGameResults,
  seasonYear,
  seasonYears,
  getRatingPage,
  getPlayerAdvancedStats,
  getHandStats,
  getPlayerBestGame,
  prizeForPlace,
  NOMINAL_CHIP_STACK,
  getPlayerGamesCount,
  getPlayerGamesPage,
  getAllGamesCount,
  getAllGamesPage,
  getGameById,
  getNextGameNo,
  deletePlayer,
  resetPlayerStats,
  deleteGame,
  updateGameResult,
  getTitleHolders,
  getHeadToHead,
  getPlayerAchievements,
  checkAndUnlockAchievements
} = require('./src/db');
const { DYNAMIC_TITLES } = require('./src/titles');
const { ACHIEVEMENTS } = require('./src/achievements');
const {
  CHIP_SETS,
  STANDARD_CHIPSET,
  computeStandardStack,
  computeTargetStack,
  computeBlindLevels,
  blindsLabel,
  LEVEL_SCHEDULES,
  REBUY_CLOSED,
  computeRebuySchedule,
  computeDenomSchedule,
  activeDenomsAtLevel,
  prizeBreakdown,
  parseChipSet
} = require('./src/chipStructure');
const {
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
  gameEvents
} = require('./src/state');
const hands = require('./src/handTable');
const { createBoardControl } = require('./src/boardControl');
const { startScoreboardServer } = require('./src/scoreboard');
const { RECAP_BUTTON, menuHasRecap, recapReply } = require('./src/year-recap/links');
const { prepareRecap } = require('./src/year-recap/production');
const { createBackupArchive, inspectBackupArchive, applyBackupArchive } = require('./src/backup');
const fs = require('fs');
const { PROJECT_ROOT } = require('./src/paths');

const BOT_TOKEN = process.env.BOT_TOKEN;
// веб-табло: публичный адрес (https://191-44-113-101.sslip.io) — без него кнопки "Табло" в закрепе нет,
// а сервер табло всё равно поднимается на SCOREBOARD_HOST:SCOREBOARD_PORT (снаружи — через Caddy)
const SCOREBOARD_URL = (process.env.SCOREBOARD_URL || '').replace(/\/+$/, '');
const SCOREBOARD_PORT = Number(process.env.SCOREBOARD_PORT || 8080);
const SCOREBOARD_HOST = process.env.SCOREBOARD_HOST || '127.0.0.1';
const CHANNEL_ID = process.env.CHANNEL_ID;
const ADMIN_IDS = (process.env.ADMIN_IDS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean)
  .map(Number);

if (!BOT_TOKEN) {
  console.error('BOT_TOKEN is not set (см. .env)');
  process.exit(1);
}
if (!ADMIN_IDS.length) {
  console.error('ADMIN_IDS is not set (см. .env) — некому будет создавать игры');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);
let recapLinks;

// ---------- 429 Too Many Requests: пауза по чату ----------
// Telegram на перебор лимита отвечает 429 с parameters.retry_after (секунды). Пока оно не истекло,
// любые запросы в этот чат только продлевают бан — поэтому таймер этот чат не трогает вовсе, а
// живой экран не удаляется (иначе меню исчезнет, а новое отправить нельзя)
const chatCooldownUntil = new Map(); // chatId (string) -> ms timestamp

function retryAfterOf(err) {
  const code = err && (err.code || err.error_code || (err.response && err.response.error_code));
  if (code !== 429) return null;
  const params = err.parameters || (err.response && err.response.parameters) || {};
  return Number(params.retry_after) || 30;
}

function noteRateLimit(chatId, err) {
  const retryAfter = retryAfterOf(err);
  if (retryAfter == null || chatId == null) return;
  const until = Date.now() + retryAfter * 1000;
  const key = String(chatId);
  if ((chatCooldownUntil.get(key) || 0) < until) {
    chatCooldownUntil.set(key, until);
    console.error(`429 in chat ${key}: retry_after ${retryAfter}s — pausing timer updates until ${new Date(until).toISOString()}`);
  }
}

function chatCooldownLeftMs(chatId) {
  const until = chatCooldownUntil.get(String(chatId));
  if (!until) return 0;
  const left = until - Date.now();
  if (left <= 0) chatCooldownUntil.delete(String(chatId));
  return Math.max(0, left);
}

// все вызовы Telegraf (bot.telegram.* и ctx.reply/ctx.editMessageText — это тот же объект) идут через
// callApi: здесь ловим 429 и запоминаем паузу для чата, откуда бы запрос ни пришёл
const origCallApi = bot.telegram.callApi.bind(bot.telegram);
bot.telegram.callApi = async (method, payload = {}, opts) => {
  try {
    return await origCallApi(method, payload, opts);
  } catch (err) {
    noteRateLimit(payload && payload.chat_id, err);
    throw err;
  }
};

// действия пользователя важнее таймера: пока человек жмёт кнопки, закреп в его чате не редактируем,
// чтобы ответы на кнопки не делили лимит чата с таймером
const USER_PRIORITY_MS = 3000;
const lastUserActionAt = new Map(); // chatId (string) -> ms timestamp

bot.use((ctx, next) => {
  if (ctx.chat) lastUserActionAt.set(String(ctx.chat.id), Date.now());
  return next();
});

// в личке в диалоге должен висеть только актуальный экран — сообщение пользователя (кнопка
// reply-клавиатуры, команда, введённый текст) удаляется сразу после обработки. Документы не трогаем:
// это файл бэкапа для /restore, а бэкапы в чате должны оставаться всегда
bot.use(async (ctx, next) => {
  await next();
  const msg = ctx.message;
  if (!msg || ctx.chat?.type !== 'private' || msg.document) return;
  await ctx.telegram.deleteMessage(ctx.chat.id, msg.message_id).catch(() => {});
});

let BOT_USERNAME = null; // заполняется при старте, нужен для диплинков на профиль игрока

function isAdmin(ctx) {
  return ADMIN_IDS.includes(ctx.from.id);
}

// владелец (ADMIN_IDS) — единолично подтверждает завершённые турниры и правит/удаляет данные.
// организатором (кто может начать и вести игру) может быть любой зарегистрированный игрок —
// это безопасно, потому что итог всё равно не попадёт в статистику без подтверждения владельца.
function canOrganize(ctx) {
  return isAdmin(ctx) || !!getPlayerByTelegramId(ctx.from.id);
}

// каждый управляет только своим столом (макс. 1 на человека); владелец может временно
// "войти" в чужой стол через 🕹 Активные турниры — тогда gameOwnerId возвращает его владельца
const actingOwner = new Map(); // adminTelegramId -> ownerId стола, которым он сейчас управляет

function gameOwnerId(ctx) {
  if (isAdmin(ctx) && actingOwner.has(ctx.from.id)) return actingOwner.get(ctx.from.id);
  return ctx.from.id;
}

function displayNameOf(from) {
  return [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username || `id${from.id}`;
}

// ---------- HTML formatting helpers ----------

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function b(s) {
  return `<b>${esc(s)}</b>`;
}
function i(s) {
  return `<i>${esc(s)}</i>`;
}
// кликабельное имя игрока — диплинк t.me/бот?start=player_<id>, открывает его профиль
function playerLink(telegramId, name) {
  if (!BOT_USERNAME) return `<b>${esc(name)}</b>`;
  return `<b><a href="https://t.me/${BOT_USERNAME}?start=player_${telegramId}">${esc(name)}</a></b>`;
}

const HTML = { parse_mode: 'HTML' };
function kb(rows) {
  return { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard(rows).reply_markup };
}

// ---------- rich messages (Bot API 10.1, sendRichMessage) ----------
// Telegraf не знает про этот метод — зовём Bot API напрямую.
// rich_message.html принимает расширенный HTML: h1-h6, table, ul/ol, blockquote (в т.ч. expandable) и т.д.

async function callTelegramApi(method, payload) {
  const resp = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await resp.json();
  if (!data.ok) {
    const err = new Error(`${method} failed: ${data.description}`);
    err.code = data.error_code;
    err.parameters = data.parameters;
    noteRateLimit(payload && payload.chat_id, err);
    throw err;
  }
  return data.result;
}

async function sendRichRaw(chatId, html, replyMarkup) {
  const payload = { chat_id: chatId, rich_message: { html } };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  try {
    return await callTelegramApi('sendRichMessage', payload);
  } catch (err) {
    if (retryAfterOf(err) != null) throw err; // лимит чата — запасной вариант упрётся в тот же лимит
    console.error('sendRichMessage failed, falling back to plain text:', err.message);
    const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const fallbackPayload = { chat_id: chatId, text: plain };
    if (replyMarkup) fallbackPayload.reply_markup = replyMarkup;
    return callTelegramApi('sendMessage', fallbackPayload);
  }
}

function sendRich(chatId, html, keyboardRows) {
  return sendRichRaw(chatId, html, keyboardRows ? Markup.keyboard(keyboardRows).resize().reply_markup : undefined);
}

function sendRichInline(chatId, html, inlineRows) {
  return sendRichRaw(chatId, html, inlineRows ? Markup.inlineKeyboard(inlineRows).reply_markup : undefined);
}

// ---------- single-live-message panel: delete the previous bot message before showing a new one ----------

// chatId -> message_id[] "живого экрана": всё, что бот показал в ответ на последнее действие
// (обычно одно сообщение, но список активных турниров — это несколько карточек + панель).
// Бэкапы, заявки на подтверждение и уведомления сюда не попадают — они остаются в чате
const liveMessageIds = new Map();

// по chatId, а не ctx — таймер уровней меняет экран сам, без действия пользователя
async function clearLiveMessagesIn(chatId) {
  // чат под 429: новое сообщение всё равно не отправится — старое меню оставляем, чтобы было что нажать
  if (chatCooldownLeftMs(chatId)) return;
  const ids = liveMessageIds.get(chatId) || [];
  liveMessageIds.delete(chatId);
  for (const id of ids) {
    await bot.telegram.deleteMessage(chatId, id).catch(() => {}); // уже удалено / старше 48ч — не страшно
  }
}

function clearLiveMessages(ctx) {
  return clearLiveMessagesIn(ctx.chat.id);
}

function trackLiveMessageIn(chatId, sent) {
  if (!liveMessageIds.has(chatId)) liveMessageIds.set(chatId, []);
  liveMessageIds.get(chatId).push(sent.message_id);
  return sent;
}

function trackLiveMessage(ctx, sent) {
  return trackLiveMessageIn(ctx.chat.id, sent);
}

async function showPanel(ctx, text, extra = HTML) {
  await clearLiveMessages(ctx);
  return trackLiveMessage(ctx, await ctx.reply(text, extra));
}

// как showPanel, но через sendRichMessage (для содержательных экранов с таблицами)
async function showRichPanel(ctx, html, keyboardRows) {
  await clearLiveMessages(ctx);
  return trackLiveMessage(ctx, await sendRich(ctx.chat.id, html, keyboardRows));
}

// как showRichPanel, но с inline-кнопками (для интерактивных списков вроде истории игр)
async function showRichPanelInline(ctx, html, inlineRows) {
  await clearLiveMessages(ctx);
  return trackLiveMessage(ctx, await sendRichInline(ctx.chat.id, html, inlineRows));
}

// ---------- level system (career total_points ~ ELO) ----------

// минимум очков для уровней 1..10; шаг растёт, чтобы прогресс ощущался как прогресс
const LEVEL_THRESHOLDS = [0, 15, 35, 60, 90, 125, 165, 210, 260, 315];
const LEVEL_TIERS = [
  [1, 3, '🟢 Новичок'],
  [4, 6, '🟡 Любитель'],
  [7, 8, '🟠 Профи'],
  [9, 10, '🔴 Мастер']
];

function levelOf(points) {
  const p = Math.max(0, points);
  let level = 1;
  for (let idx = 0; idx < LEVEL_THRESHOLDS.length; idx++) {
    if (p >= LEVEL_THRESHOLDS[idx]) level = idx + 1;
  }
  return level;
}

function levelTierName(level) {
  const tier = LEVEL_TIERS.find(([from, to]) => level >= from && level <= to);
  return tier ? tier[2] : '';
}

function levelBadgeHtml(points) {
  const p = Math.max(0, points);
  const level = levelOf(p);
  const tierName = levelTierName(level);
  if (level >= 10) {
    return `<p>🏅 <b>Уровень 10/10 (макс.)</b> — ${tierName}</p>`;
  }
  const curMin = LEVEL_THRESHOLDS[level - 1];
  const nextMin = LEVEL_THRESHOLDS[level];
  const span = nextMin - curMin;
  const into = p - curMin;
  const filled = Math.round((10 * into) / span);
  const bar = '▓'.repeat(filled) + '░'.repeat(10 - filled);
  return (
    `<p>🏅 <b>Уровень ${level}/10</b> — ${tierName}</p>` +
    `<p>${bar} ${into}/${span} очков до уровня ${level + 1}</p>`
  );
}

// компактный бейдж уровня для таблиц (не развёрнутый блок как в /me) — эмодзи тира + номер
function levelBadgeShort(points) {
  const level = levelOf(Math.max(0, points));
  const tier = LEVEL_TIERS.find(([from, to]) => level >= from && level <= to);
  const emoji = tier ? tier[2].split(' ')[0] : '';
  return `${emoji}${level}`;
}

// ---------- динамические титулы ----------

// telegramId -> Set титулов, которые он держит сейчас (может быть несколько сразу)
function titleHoldersIndex(holders) {
  const map = new Map();
  for (const [titleId, rows] of Object.entries(holders)) {
    rows.forEach(r => {
      if (!map.has(r.telegramId)) map.set(r.telegramId, new Set());
      map.get(r.telegramId).add(titleId);
    });
  }
  return map;
}

// один титул для компактных мест (рейтинг, бейдж у имени) — первый по приоритету DYNAMIC_TITLES,
// который реально держит игрок; если держит несколько — остальные видны только в его профиле
function pickBadgeTitle(telegramId, holdersIndex) {
  const held = holdersIndex.get(telegramId);
  if (!held) return null;
  return DYNAMIC_TITLES.find(t => held.has(t.id)) || null;
}

function titlesLineHtml(telegramId, holdersIndex) {
  const held = DYNAMIC_TITLES.filter(t => holdersIndex.get(telegramId)?.has(t.id));
  if (!held.length) return '';
  return `<p>🏅 <b>Титулы:</b> ${held.map(t => t.emoji).join(' ')}</p>`;
}

// полный справочник — все титулы, что означают, кто держит сейчас. Титулы не выдаются навсегда,
// это живой снимок текущих лидеров, поэтому держатели пересчитываются заново при каждом открытии
// ---------- ачивки ----------

function achievementsLineHtml(telegramId) {
  const unlocked = getPlayerAchievements(telegramId);
  if (!unlocked.length) return '';
  const emojis = unlocked
    .map(u => ACHIEVEMENTS.find(a => a.id === u.id))
    .filter(Boolean)
    .map(a => a.emoji)
    .join(' ');
  return `<p>🎖 <b>Достижения:</b> ${emojis}</p>`;
}

function resultsNameMap(results) {
  return Object.fromEntries(results.map(r => [r.telegramId, r.name]));
}

// объявление новых ачивок и смен титулов сразу в протоколе — только то, что реально произошло
// в этой игре. Одинаковые ачивки у нескольких человек за одну игру группируются в одну строку
// (имена через запятую), а не спамятся по одной строке на каждого
function achievementsAnnounceLines(unlocked, nameById) {
  const byAchievement = new Map();
  unlocked.forEach(u => {
    if (!byAchievement.has(u.achievementId)) byAchievement.set(u.achievementId, []);
    byAchievement.get(u.achievementId).push(nameById[u.telegramId] || 'Игрок');
  });
  return [...byAchievement.entries()]
    .map(([achievementId, names]) => {
      const a = ACHIEVEMENTS.find(x => x.id === achievementId);
      if (!a) return null;
      const verb = names.length === 1 ? 'разблокировал(а)' : 'разблокировали';
      return `${a.emoji} <b>${names.map(esc).join(', ')}</b> ${verb} достижение: ${a.name}!`;
    })
    .filter(Boolean);
}

// какие титулы сменили держателя в результате этой игры — сравнение снимков "до" и "после"
// (см. вызовы: getTitleHolders() снимается сразу перед saveGameResults и сразу после)
function titleChangeLines(before, after) {
  return DYNAMIC_TITLES.map(t => {
    const oldHolder = before[t.id] && before[t.id][0];
    const newHolder = after[t.id] && after[t.id][0];
    if (!newHolder) return null;
    if (oldHolder && oldHolder.telegramId === newHolder.telegramId) return null;
    if (!oldHolder) {
      return `${t.emoji} <b>${t.name}</b> — впервые: ${esc(newHolder.name)}`;
    }
    return `${t.emoji} <b>${t.name}</b>: ${esc(oldHolder.name)} → ${esc(newHolder.name)}`;
  }).filter(Boolean);
}

function newsAnnounceHtml(achievementLines, titleLines) {
  let html = '';
  if (achievementLines.length) {
    html += `<h3>🎖 Новые достижения</h3>` + achievementLines.map(l => `<p>${l}</p>`).join('');
  }
  if (titleLines.length) {
    html += `<h3>🏅 Новые титулы</h3>` + titleLines.map(l => `<p>${l}</p>`).join('');
  }
  return html;
}

function levelsReferenceHtml() {
  const rows = LEVEL_THRESHOLDS.map((min, i) => {
    const level = i + 1;
    return `<tr><td>${level}</td><td>${levelTierName(level)}</td><td>${min}</td></tr>`;
  }).join('');
  return (
    `<h2>📈 Уровни</h2>` +
    `<p><i>Растут вместе с общим счётом очков в лиге — чем их больше, тем выше уровень.</i></p>` +
    `<table><tr><th>Уровень</th><th>Тир</th><th>Очков нужно</th></tr>${rows}</table>`
  );
}

function titlesReferenceHtml() {
  const holders = getTitleHolders();
  const titleRows = DYNAMIC_TITLES.map(t => {
    const names = (holders[t.id] || []).map(r => `${esc(r.name)} (${r.value})`).join(', ') || '—';
    return `<p>${t.emoji} <b>${t.name}</b> — ${t.description}<br><i>Сейчас держит:</i> ${names}</p>`;
  }).join('');
  const achievementRows = ACHIEVEMENTS.map(
    a => `<p>${a.emoji} <b>${a.name}</b> — ${a.description}</p>`
  ).join('');
  return (
    levelsReferenceHtml() +
    `<h2>🏅 Титулы сезона ${seasonYear()}</h2>` +
    `<p><i>Титулы не выдаются навсегда — это живой рейтинг лидеров лиги прямо сейчас, он пересчитывается заново после каждой сыгранной игры.</i></p>` +
    titleRows +
    `<h2>🎖 Достижения</h2>` +
    `<p><i>А эти, наоборот, остаются навсегда — разблокировал один раз и всё.</i></p>` +
    achievementRows
  );
}

bot.action('titles:ref', ctx => {
  ctx.answerCbQuery();
  showRichPanelInline(ctx, titlesReferenceHtml(), [[Markup.button.callback('⬅️ Главное меню', 'hist:menu')]]);
});

// ---------- persistent bottom keyboards: two "pages" — main menu and the game panel ----------

const BTN_RATING = '🏆 Рейтинг';
const BTN_ME = '👤 Моя статистика';
const BTN_HISTORY = '📜 История';
const BTN_NEWGAME = '🎮 Новая игра';
const BTN_CHANNEL = '📢 Telegram-канал';
const BTN_RULES = '📋 Правила';
const BTN_REBUY = '💰 Re-entry';
const BTN_HOST = '🕹 Пульт хоста';
const BTN_OUT = '❌ Knockout';
const BTN_NEXT_LEVEL = '▶️ Следующий уровень';
const BTN_PAUSE = '⏸ Пауза';
const BTN_RESUME = '⏯ Продолжить';
const BTN_ADD_PLAYER = '➕ Добавить игрока';
const BTN_CANCEL = '↩️ Отменить последнее';
const BTN_GAME_RULES = '📋 Правила турнира';
const BTN_TRANSFER_HOST = '👑 Передать хост';
const BTN_ENDGAME = '🏁 Завершить турнир';
const BTN_BACK_TO_MENU = '⬅️ Главное меню';
const BTN_ACTIVE_GAMES = '🕹 Активные турниры';

// Главное меню: новая игра (только если у этого пользователя ещё нет своего стола — на человека
// максимум один), активные турниры (видна всем, если хоть один стол открыт — владельцу все с
// управлением, организатору со своим столом сразу его стол, остальным чужие турниры можно только
// смотреть в реальном времени, без управления), правила турнира, статистика/рейтинг, история/канал
function menuRows(ctx) {
  return menuRowsFor(ctx.from.id, ctx.chat?.type);
}

// то же меню по id — для сообщений, которые бот шлёт сам, без действия этого пользователя
function menuRowsFor(userId, chatType) {
  const rows = [];
  const myTable = getState(userId);
  const canOrganizeUser = ADMIN_IDS.includes(userId) || !!getPlayerByTelegramId(userId);
  if (canOrganizeUser && !myTable) rows.push([BTN_NEWGAME]);
  if (hasActiveGames()) rows.push([BTN_ACTIVE_GAMES]);
  rows.push([BTN_ME, BTN_RATING]);
  rows.push([BTN_HISTORY, BTN_RULES]);
  if (CHANNEL_ID) rows.push([BTN_CHANNEL]);
  if (menuHasRecap(recapLinks, chatType)) rows.push([RECAP_BUTTON]);
  return rows;
}

// Панель управления игрой: действия за столом + возврат в меню. Кнопки докупки нет вообще,
// если в наборе не осталось резерва фишек на неё прямо сейчас (canRebuyNow)
function hasNextLevel(state) {
  const levels = state && state.structure && state.structure.levels;
  return Boolean(levels && (state.blindLevel || 0) < levels.length - 1);
}

// докупка не только физически/по расписанию разрешена (canRebuyNow), но и есть кому её сделать —
// кто-то выбыл и ещё не упёрся в личный лимит докупок
function hasRebuyCandidate(state) {
  const maxRebuys = maxRebuysConfigured(state);
  return state.busted.some(id => state.rebuys[id] < maxRebuys);
}

// таблица очков за место (scoring.js) определена только для 4-10 игроков — больше в турнир
// добавлять нельзя технически, а не просто "не стоит"
const MAX_PLAYERS = 10;

// добавить нового игрока в идущий турнир в принципе можно, если есть кому (зарегистрирован и
// не занят другим столом) и путь ещё не упёрся в потолок в 10 игроков — хватит ли реально фишек
// на полноценный стек, проверяем отдельно в момент самого добавления
function canAddPlayer(state) {
  return Object.keys(state.players).length < MAX_PLAYERS && getAvailablePlayers().length > 0;
}

function gameRows(state) {
  const topRow = [
    ...(hasNextLevel(state) ? [BTN_NEXT_LEVEL] : []),
    ...(state.tracker ? [] : [BTN_OUT]),
    ...(state && canRebuyNow(state) && hasRebuyCandidate(state) ? [BTN_REBUY] : [])
  ];
  // Пауза также блокирует действия пульта на последнем уровне.
  const timerRow = state && state.timer ? [isTimerPaused(state) ? BTN_RESUME : BTN_PAUSE] : [];
  return [
    ...(topRow.length ? [topRow] : []),
    ...(SCOREBOARD_URL ? [[BTN_HOST]] : []),
    [...timerRow, BTN_CANCEL],
    ...(canAddPlayer(state) ? [[BTN_ADD_PLAYER]] : []),
    [BTN_GAME_RULES, BTN_TRANSFER_HOST],
    [BTN_ENDGAME, BTN_BACK_TO_MENU]
  ];
}

function replyKb(rows) {
  return { parse_mode: 'HTML', reply_markup: Markup.keyboard(rows).resize().reply_markup };
}

// ---------- registration ----------

bot.start(async ctx => {
  const isNew = registerPlayer(ctx.from.id, ctx.from.username || null, displayNameOf(ctx.from));

  // диплинк вида t.me/бот?start=player_<id> — переход с кликабельного имени в таблице
  const playerMatch = ctx.startPayload && ctx.startPayload.match(/^player_(\d+)$/);
  if (playerMatch) {
    return showPlayerProfile(ctx, Number(playerMatch[1]));
  }

  // диплинк вида t.me/бот?start=game_<id> — переход по клику на "лучший результат" в /me
  const gameMatch = ctx.startPayload && ctx.startPayload.match(/^game_([0-9a-f-]+)$/);
  if (gameMatch) {
    return showGameProtocol(ctx, gameMatch[1], 0);
  }

  const text = isNew
    ? `🎉 Привет, ${b(displayNameOf(ctx.from))}!\nТы зарегистрирован в покерной лиге.`
    : `👋 С возвращением, ${b(displayNameOf(ctx.from))}!`;
  await showPanel(ctx, text, replyKb(menuRows(ctx)));
});

// ---------- main menu navigation ----------

bot.hears(RECAP_BUTTON, ctx => recapReply(recapLinks, ctx, showPanel,
  (target, text) => showPanel(target, text, replyKb(menuRows(target)))));

bot.hears(BTN_BACK_TO_MENU, ctx => {
  actingOwner.delete(ctx.from.id); // выходя в меню, владелец перестаёт "управлять" чужим столом
  showPanel(ctx, '🏠 Главное меню', replyKb(menuRows(ctx)));
});

bot.action('back:menu', ctx => {
  ctx.answerCbQuery();
  showPanel(ctx, '🏠 Главное меню', replyKb(menuRows(ctx)));
});

// владелец: обзор всех открытых столов с управлением (у каждого пользователя не больше одного
// стола); обычный организатор своей кнопкой сразу попадает в свой стол, без списка и чужих данных
function activeGameCardHtml({ ownerId, state }) {
  const organizer = getPlayerByTelegramId(ownerId);
  const names = Object.values(state.players).map(esc).join(', ');
  return (
    `<p>🏆 <b>Турнир №${state.gameNo}</b><br>` +
    `👤 <b>${esc(organizer ? organizer.display_name : `id${ownerId}`)}</b><br>` +
    `🕐 ${fmtDate(state.date)}, ${fmtTime(state.date)}<br>` +
    `👥 ${Object.keys(state.players).length} игроков: ${names}</p>`
  );
}

bot.hears(BTN_ACTIVE_GAMES, async ctx => {
  if (!isAdmin(ctx)) {
    const games = getActiveGames();
    if (!games.length) return showPanel(ctx, '🕹 Активных турниров нет.', replyKb(menuRows(ctx)));

    // ровно один турнир и без выбора — сразу в него (играть свой или смотреть чужой)
    if (games.length === 1) {
      const only = games[0];
      if (only.ownerId === ctx.from.id) return showRichPanel(ctx, statusHtml(only.state), gameRows(only.state));
      addTimerWatcher(only.ownerId, ctx.chat.id);
      return showRichPanelInline(ctx, statusHtml(only.state), [
        ...boardButtons(only.state),
        [{ text: '📋 Правила турнира', callback_data: `ag:rules:${only.ownerId}` }],
        [{ text: '⬅️ Главное меню', callback_data: 'hist:menu' }]
      ]);
    }

    // турниров несколько (например свой + чужой, где просто зовут поиграть) — отдельное
    // сообщение на каждый: свой стол — играть, остальные — только смотреть в реальном времени
    await clearLiveMessages(ctx);
    for (const game of games) {
      const isMine = game.ownerId === ctx.from.id;
      const rows = [[{ text: isMine ? '▶️ Играть' : '👁 Смотреть', callback_data: isMine ? `ag:play:${game.ownerId}` : `ag:view:${game.ownerId}` }]];
      trackLiveMessage(ctx, await sendRichInline(ctx.chat.id, activeGameCardHtml(game), rows));
    }
    // не через showPanel — он снёс бы только что показанные карточки
    return trackLiveMessage(ctx, await ctx.reply(`🕹 Активных турниров: ${games.length}. Выбери один выше.`, replyKb(menuRows(ctx))));
  }

  const games = getActiveGames();
  if (!games.length) return showPanel(ctx, '🕹 Активных турниров нет.', replyKb(menuRows(ctx)));

  // отдельное сообщение на каждый турнир — у каждого свои "Войти"/"Удалить", не общая сетка
  await clearLiveMessages(ctx);
  for (const game of games) {
    const rows = [
      [
        { text: '➡️ Войти', callback_data: `ag:enter:${game.ownerId}` },
        { text: '🗑 Удалить', callback_data: `ag:abort:${game.ownerId}` }
      ]
    ];
    trackLiveMessage(ctx, await sendRichInline(ctx.chat.id, activeGameCardHtml(game), rows));
  }
  // не через showPanel — он снёс бы только что показанные карточки
  trackLiveMessage(ctx, await ctx.reply(`🕹 Активных турниров: ${games.length}. Выбери один выше.`, replyKb(menuRows(ctx))));
});

// вход в свой стол со списка активных турниров (когда их несколько) — не "войти в чужой" как
// у владельца, поэтому доступно только самому себе, без прав администратора
bot.action(/^ag:play:(\d+)$/, ctx => {
  const ownerId = Number(ctx.match[1]);
  if (ownerId !== ctx.from.id) return ctx.answerCbQuery('Это не твой стол');
  const state = getState(ownerId);
  ctx.answerCbQuery();
  if (!state) return showPanel(ctx, 'Этот стол уже закрыт.', replyKb(menuRows(ctx)));
  showRichPanel(ctx, statusHtml(state), gameRows(state));
});

// только просмотр, без управления — доступно любому, у кого нет своего стола
bot.action(/^ag:view:(\d+)$/, ctx => {
  const ownerId = Number(ctx.match[1]);
  const state = getState(ownerId);
  ctx.answerCbQuery();
  if (!state) return showPanel(ctx, 'Этот стол уже закрыт.', replyKb(menuRows(ctx)));
  addTimerWatcher(ownerId, ctx.chat.id);
  showRichPanelInline(ctx, statusHtml(state), [
    ...boardButtons(state),
    [{ text: '📋 Правила турнира', callback_data: `ag:rules:${ownerId}` }],
    [{ text: '⬅️ Главное меню', callback_data: 'hist:menu' }]
  ]);
});

// правила чужого турнира при просмотре — доступно любому, не только участникам/владельцу
bot.action(/^ag:rules:(\d+)$/, ctx => {
  const ownerId = Number(ctx.match[1]);
  const state = getState(ownerId);
  ctx.answerCbQuery();
  if (!state) return showPanel(ctx, 'Этот стол уже закрыт.', replyKb(menuRows(ctx)));
  const html = state.structure
    ? gameRulesHtml({ state, ...state.structure })
    : '<p>Для этой игры правила не сохранились.</p>';
  showRichPanelInline(ctx, html, [[{ text: '⬅️ Назад', callback_data: `ag:view:${ownerId}` }]]);
});

bot.action(/^ag:enter:(\d+)$/, ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const ownerId = Number(ctx.match[1]);
  const state = getState(ownerId);
  ctx.answerCbQuery();
  if (!state) return showPanel(ctx, 'Этот стол уже закрыт.', replyKb(menuRows(ctx)));
  actingOwner.set(ctx.from.id, ownerId);
  addTimerWatcher(ownerId, ctx.chat.id);
  showRichPanel(ctx, statusHtml(state), gameRows(state));
});

bot.action(/^ag:abort:(\d+)$/, ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const ownerId = Number(ctx.match[1]);
  if (!getState(ownerId)) return ctx.answerCbQuery('Этот стол уже закрыт');
  ctx.answerCbQuery();
  showRichPanelInline(
    ctx,
    '<p>🗑 Точно отменить этот турнир целиком? Все его данные (re-entry, knockouts) потеряются без возможности восстановить. Статистику это не тронет — она и так ещё не записана.</p>',
    [[{ text: '✅ Да, отменить', callback_data: `ag:abortConfirm:${ownerId}` }, { text: '❌ Не трогать', callback_data: 'hist:menu' }]]
  );
});

bot.action(/^ag:abortConfirm:(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const ownerId = Number(ctx.match[1]);
  const state = getState(ownerId);
  if (!state) return ctx.answerCbQuery('Этот стол уже закрыт');
  clearState(ownerId);
  await removeTimerMessage(state);
  if (actingOwner.get(ctx.from.id) === ownerId) actingOwner.delete(ctx.from.id);
  ctx.answerCbQuery('Турнир отменён');
  await showPanel(ctx, '🗑 Турнир отменён.', replyKb(menuRows(ctx)));
  if (ownerId !== ctx.from.id) {
    await ctx.telegram.sendMessage(ownerId, '🗑 Владелец лиги отменил ваш текущий турнир целиком.').catch(() => {});
  }
});

bot.hears(BTN_CHANNEL, ctx => {
  const username = CHANNEL_ID && CHANNEL_ID.startsWith('@') ? CHANNEL_ID.slice(1) : null;
  if (!username) return showPanel(ctx, 'Канал не настроен.', replyKb(menuRows(ctx)));
  showPanel(ctx, '📢 Протоколы турниров публикуются здесь:', {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: '📢 Открыть канал', url: `https://t.me/${username}` }],
        [{ text: '⬅️ Главное меню', callback_data: 'hist:menu' }]
      ]
    }
  });
});

// правила для набора фишек по умолчанию (первый в списке, главное меню) — тот же расчёт и тот же компактный
// вид, что и у "Правил турнира" внутри конкретной игры, просто по дефолтному набору
// таблица начисления очков — только на главной странице "Правила", в конкретном турнире
// (gameRulesHtml со state) не дублируется
function scoringRulesHtml() {
  const rows = Object.keys(PLACEMENT_POINTS)
    .sort((a, b) => a - b)
    .map(N => `<tr><td>${N}</td><td>${PLACEMENT_POINTS[N].join(', ')}</td></tr>`)
    .join('');
  return (
    `<h3>🏅 Очки за место</h3>` +
    `<table><tr><th>Игроков</th><th>Очки за место</th></tr>${rows}</table>` +
    `<p>🔪 <b>Knockout:</b> +1 очко тому, кто выбил.<br>` +
    `💰 <b>Re-entry:</b> −2 очка за каждую (максимум 2 re-entry на игрока, пока re-entry открыт).<br>` +
    `⚡ <b>Турбо-турнир</b> (уровни по 5 мин): итог за игру ×0,5 с округлением до целого, ровно ,5 — вверх, но минус в ноль не превращается. Например, 10 → 5, 5 → 3, −1 → −1, −3 → −1, −5 → −2.</p>`
  );
}

// как устроена игра по времени — сами настройки выбираются перед стартом каждого турнира
function timeRulesHtml(levels) {
  const last = lastRebuyLevel(computeRebuySchedule(levels, STANDARD_CHIPSET));
  return (
    `<h3>⏱ Уровни по времени</h3>` +
    `<p>Блайнды растут по таймеру — бот сам повышает уровень и присылает уведомление. Перед стартом выбирается:</p>` +
    `<ul><li><b>Длина уровней:</b> ровные — все по 20 мин; с ускорением — уровни 1–4 по 20 мин, 5–8 по 15, дальше по 12; турбо — все уровни по 5 мин, очки за игру ×0,5.</li>` +
    `<li><b>Анте</b> (для быстрой игры): равно большому блайнду, платит его игрок на BB. Появляется со 2-го уровня — первый уровень повторяется с теми же блайндами, но уже с анте.</li>` +
    `<li><b>Re-entry</b>: можно выключить совсем — тогда выбывший игрок за стол не возвращается.</li></ul>` +
    (last >= 0 ? `<p>💰 <b>Re-entry</b> открыт до конца уровня ${blindsLabel(levels[last])} включительно.</p>` : '')
  );
}

function rulesHtml() {
  const denoms = STANDARD_CHIPSET;
  const N = 8;
  const stackResult = computeStandardStack(denoms, N);
  const levels = computeBlindLevels(denoms, { ante: true, schedule: 'turbo' });
  const rebuyRule = computeRebuySchedule(levels, denoms);
  const denomSchedule = computeDenomSchedule(denoms, levels);
  const staticReserveStacks = maxUsableStacksFromReserve(denoms, stackResult, N);
  return (
    gameRulesHtml({ stackResult, levels, rebuyRule, denomSchedule, buyIn: 0, staticReserveStacks }) +
    timeRulesHtml(levels) +
    scoringRulesHtml()
  );
}

bot.hears(BTN_RULES, ctx => {
  showRichPanelInline(ctx, rulesHtml(), [[Markup.button.callback('⬅️ Главное меню', 'hist:menu')]]);
});

// ---------- new game: набор фишек -> формат -> игроки -> расчёт и старт ----------
// pendingNewGame[adminId] = { chipSet, buyIn, selected: Set<telegramId>, stage }
const pendingNewGame = new Map();

// игроки, которые сейчас не участвуют ни в одном открытом турнире (за любым столом можно
// играть только за одним одновременно) — только их можно звать в новую игру
function getAvailablePlayers() {
  const busyIds = new Set();
  getActiveGames().forEach(({ state }) => {
    Object.keys(state.players).forEach(id => busyIds.add(String(id)));
  });
  return getAllPlayers().filter(p => !busyIds.has(String(p.telegram_id)));
}

function newGameKeyboard(selected) {
  const players = getAvailablePlayers();
  const rows = players.map(p => [
    Markup.button.callback(
      `${selected.has(p.telegram_id) ? '✅' : '⬜'} ${p.display_name}`,
      `ng:toggle:${p.telegram_id}`
    )
  ]);
  rows.push([
    Markup.button.callback(`▶️ Начать (${selected.size})`, 'ng:done'),
    Markup.button.callback('❌ Отмена', 'ng:cancel')
  ]);
  return rows;
}

function chipSetSummary(denoms) {
  return denoms.map(d => `${d.value}×${d.count}`).join(', ');
}

function chipSetPrompt() {
  return {
    text:
      `🃏 ${b('Набор фишек')}\n` +
      CHIP_SETS.map(set => `${set.name}: ${chipSetSummary(set.denoms)}`).join('\n') +
      `\n\nВыбери набор или введи свой:`,
    keyboard: kb([
      ...CHIP_SETS.map(set => [Markup.button.callback(`📦 ${set.name}`, `ng:chip:set:${set.key}`)]),
      [Markup.button.callback('✏️ Свой набор', 'ng:chip:custom')],
      [Markup.button.callback('❌ Отмена', 'ng:cancel')]
    ])
  };
}

async function startNewGameFlow(ctx) {
  if (ctx.chat.type !== 'private') return ctx.reply('Создавай игру в личке с ботом.');
  if (!canOrganize(ctx)) return showPanel(ctx, '🔒 Сначала напиши /start, чтобы зарегистрироваться.', replyKb(menuRows(ctx)));
  actingOwner.delete(ctx.from.id); // "Новая игра" — это всегда про свой стол

  const myState = getState(ctx.from.id);
  if (myState) {
    return showRichPanel(ctx, statusHtml(myState), gameRows(myState));
  }

  pendingNewGame.set(ctx.from.id, {});
  const p = chipSetPrompt();
  await showPanel(ctx, p.text, p.keyboard);
}

bot.command('newgame', startNewGameFlow);
bot.hears(BTN_NEWGAME, startNewGameFlow);

bot.action('ng:cancel', ctx => {
  pendingNewGame.delete(ctx.from.id);
  ctx.answerCbQuery();
  // showPanel, не editMessageText: нужно восстановить постоянную клавиатуру снизу
  showPanel(ctx, '❌ Отменено.', replyKb(menuRows(ctx)));
});

// --- шаг 1: набор фишек ---

bot.action(/^ng:chip:set:(\w+)$/, ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  const set = CHIP_SETS.find(s => s.key === ctx.match[1]);
  if (!set) return ctx.answerCbQuery('Набор не найден, выбери заново');
  pending.chipSet = set.denoms;
  ctx.answerCbQuery();
  const p = buyInPrompt();
  ctx.editMessageText(p.text, p.keyboard);
});

bot.action('ng:chip:custom', ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  pending.stage = 'chip_custom';
  ctx.answerCbQuery();
  ctx.editMessageText(
    '✏️ Введи номиналы и количество в наличии через запятую, например:\n5=120,10=120,25=120,50=120,100=120',
    kb([[Markup.button.callback('❌ Отмена', 'ng:cancel')]])
  );
});

// --- шаг 2: формат (бесплатно / бай-ин) ---

function buyInPrompt() {
  return {
    text: `💵 ${b('Формат игры')}\nБесплатно, или на деньги (бай-ин = целевой стек, re-entry — по той же цене)?`,
    keyboard: kb([
      [Markup.button.callback('🆓 Бесплатно', 'ng:free')],
      [
        Markup.button.callback('300 ₽', 'ng:buyin:300'),
        Markup.button.callback('500 ₽', 'ng:buyin:500'),
        Markup.button.callback('1000 ₽', 'ng:buyin:1000')
      ],
      [Markup.button.callback('✏️ Своя сумма', 'ng:buyin:custom')],
      [Markup.button.callback('❌ Отмена', 'ng:cancel')]
    ])
  };
}

bot.action('ng:free', ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  pending.buyIn = 0;
  ctx.answerCbQuery();
  // если игроки уже были выбраны (вернулись сюда со шкрана рекомендаций менять бай-ин) —
  // не спрашиваем их заново, а сразу пересчитываем и показываем рекомендации/старт
  if (pending.selected) return evaluateAndProceed(ctx, pending);
  askPlayers(ctx, true);
});

bot.action(/^ng:buyin:(\d+)$/, ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  pending.buyIn = Number(ctx.match[1]);
  ctx.answerCbQuery();
  if (pending.selected) return evaluateAndProceed(ctx, pending);
  askPlayers(ctx, true);
});

bot.action('ng:buyin:custom', ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  pending.stage = 'buyin_custom';
  ctx.answerCbQuery();
  ctx.editMessageText(
    '✏️ Введи сумму бай-ина в рублях (например 500):',
    kb([[Markup.button.callback('❌ Отмена', 'ng:cancel')]])
  );
});

// свободный ввод — номиналы фишек или сумма бай-ина, единственные места, где боту нужен произвольный текст
bot.on('text', (ctx, next) => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return next();

  if (pending.stage === 'chip_custom') {
    const parsed = parseChipSet(ctx.message.text);
    if (!parsed) {
      return showPanel(ctx, 'Не понял формат. Пример: 5=120,10=120,25=120,50=120,100=120\nПопробуй ещё раз:');
    }
    pending.chipSet = parsed;
    pending.stage = undefined;
    const p = buyInPrompt();
    return showPanel(ctx, p.text, p.keyboard);
  }

  if (pending.stage === 'buyin_custom') {
    const amount = Number(ctx.message.text.trim().replace(/\s/g, ''));
    if (!Number.isInteger(amount) || amount <= 0) {
      return showPanel(ctx, 'Нужно целое положительное число, например 500. Попробуй ещё раз:');
    }
    pending.buyIn = amount;
    pending.stage = undefined;
    if (pending.selected) return evaluateAndProceed(ctx, pending);
    return askPlayers(ctx, false);
  }

  return next();
});

// --- шаг 3: игроки ---

function askPlayers(ctx, editable) {
  const players = getAvailablePlayers();
  if (players.length < 4) {
    pendingNewGame.delete(ctx.from.id);
    const msg = `Свободных игроков (не занятых в других турнирах): ${players.length}. Нужно минимум 4.`;
    return editable ? ctx.editMessageText(msg) : showPanel(ctx, msg);
  }
  const pending = pendingNewGame.get(ctx.from.id);
  pending.selected = new Set();
  const text = `👥 ${b('Участники')}\nВыбери 4–${MAX_PLAYERS} игроков:`;
  const keyboard = kb(newGameKeyboard(pending.selected));
  if (editable) ctx.editMessageText(text, keyboard);
  else showPanel(ctx, text, keyboard);
}

bot.action(/^ng:toggle:(\d+)$/, ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending || !pending.selected) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  const id = Number(ctx.match[1]);
  if (pending.selected.has(id)) pending.selected.delete(id);
  else {
    if (pending.selected.size >= MAX_PLAYERS) return ctx.answerCbQuery(`Максимум ${MAX_PLAYERS} игроков`);
    // подстраховка от гонки: вдруг игрока позвали в другой стол, пока эта клавиатура была открыта
    const stillFree = getActiveGames().every(({ state }) => !state.players[id]);
    if (!stillFree) return ctx.answerCbQuery('Этот игрок уже занят в другом турнире');
    pending.selected.add(id);
  }
  ctx.editMessageReplyMarkup(kb(newGameKeyboard(pending.selected)).reply_markup);
  ctx.answerCbQuery();
});

// --- шаг 4: расчёт структуры и старт ---

function prizeTableRows(prizes, unit) {
  const medal = ['🥇', '🥈', '🥉'];
  return prizes
    .filter(p => p.amount > 0)
    .map(p => `<tr><td>${medal[p.place - 1] || p.place} ${p.place}</td><td>${p.amount} ${unit}</td></tr>`)
    .join('');
}

// открыт ли re-entry на уровне: по расписанию турнира и физически (maxStacks — сколько стеков
// набор ещё способен выдать именно на этом уровне, null — не проверить, старая игра)
function rebuyCellLabel(label, maxStacks) {
  return label === REBUY_CLOSED || maxStacks === 0 ? '❌' : '✅';
}

// без резерва на докупки колонку "Докупки" вообще не показываем — по ней всё равно нечем
// докупаться физически, показывать "Запрещены" везде было бы избыточно и вводило бы в заблуждение.
// maxStacksByLevel (если передан) — массив на каждый уровень отдельно, урезает статичное
// расписание "2 стека"/"1 стек" под то, сколько физически осталось в наборе именно на нём
// (а не одно число, посчитанное для текущего уровня игры и применённое ко всем строкам сразу)
// currentLevel (если передан) отмечает зелёным кружком текущий уровень блайндов в игре
function blindsTableHtml(levels, denomSchedule, rebuyRule, rebuysAllowed, maxStacksByLevel, currentLevel, reentryOff = false) {
  const levelCell = i => `${i === currentLevel ? '🟢 ' : ''}${i + 1}`;
  // у старых игр (до игры по времени) длины уровня нет
  const hasMinutes = levels.every(lv => lv.minutes);
  const hasAnte = levels.some(lv => lv.ante);
  const head =
    `<th>Ур.</th><th>${hasAnte ? 'SB/BB/Анте' : 'Блайнды'}</th>` +
    (hasMinutes ? '<th>Мин</th>' : '') +
    `<th>Номиналы в игре</th>` +
    (rebuysAllowed ? '<th>Re-entry</th>' : '');
  const rows = levels
    .map((lv, i) => {
      const minutesCell = hasMinutes ? `<td>${lv.minutes}</td>` : '';
      const rebuyCell = rebuysAllowed
        ? `<td>${rebuyCellLabel(rebuyRule[i], maxStacksByLevel ? maxStacksByLevel[i] : null)}</td>`
        : '';
      return `<tr><td>${levelCell(i)}</td><td>${blindsLabel(lv)}</td>${minutesCell}<td>${denomSchedule[i]}</td>${rebuyCell}</tr>`;
    })
    .join('');
  return (
    `<h3>📈 Уровни блайндов</h3>` +
    `<table><tr>${head}</tr>${rows}</table>` +
    (rebuysAllowed ? '' : `<p>🚫 <i>${reentryOff ? REENTRY_OFF_TEXT : NO_CHIPS_FOR_REENTRY_TEXT}</i></p>`)
  );
}

// структура турнира (стек/блайнды/докупки) — без state рендерит только статичную часть
// (используется для дефолтных правил в главном меню); со state добавляет призовые (стартовые
// и на текущий момент — банк меняется от докупок, поэтому эта функция вызывается заново при
// каждом открытии, а не рендерится один раз и кэшируется) и тот же статус-блок, что и в игре
// живая турнирная таблица на текущий момент: выбывшие уже имеют зафиксированное место
// (N - позиция выбывания, назад это место не меняется, даже если позже выбьют ещё кого-то) —
// и, соответственно, зафиксированные очки; те, кто ещё играет, гарантированно на местах лучше
// любого выбывшего, но между собой их место пока не определено
function liveStandingsHtml(state, prizes, unit) {
  const prizeForPlaceNow = place => {
    const p = prizes.find(x => x.place === place);
    return p && p.amount > 0 ? `${p.amount} ${unit}` : '—';
  };
  const multiplier = statePointsMultiplier(state);
  const body = tournamentStandings(state)
    .map(({ id, place, points }) =>
      `<tr><td>${place ?? '🟢'}</td><td>${esc(state.players[id])}</td><td>${points > 0 ? '+' : ''}${points}</td>` +
      `<td>${prizeForPlaceNow(place)}</td><td>${state.rebuys[id]}</td><td>${state.knockouts[id]}</td></tr>`
    )
    .join('');
  return (
    `<h3>📊 Турнирная таблица на текущий момент</h3>` +
    `<table><tr><th>Место</th><th>Игрок</th><th>Очки</th><th>Приз</th><th>Re-entry</th><th>Knockouts</th></tr>${body}</table>` +
    `<p><i>🟢 — ещё играет: очки за место сюда не входят, оно пока не определено.` +
    (multiplier !== 1 ? `<br>${pointsMultiplierNote(multiplier)}` : '') +
    `</i></p>`
  );
}

// коэффициент очков игры по её схеме уровней (турбо — ×0.5, см. scoring.js)
function statePointsMultiplier(state) {
  return pointsMultiplier(state.structure && state.structure.schedule);
}

function pointsMultiplierNote(multiplier) {
  return `⚡ Турбо-турнир: очки за игру ×${String(multiplier).replace('.', ',')}, с округлением до целого.`;
}

function gameRulesHtml({ state, stackResult, levels, rebuyRule, denomSchedule, buyIn, staticReserveStacks }) {
  // "докупки в принципе возможны в этой игре" — статичный флаг с момента создания стола, а не
  // то, доступны ли они на ТЕКУЩЕМ уровне (иначе на последних уровнях пропадала бы вся колонка,
  // а не просто "Запрещены" в её последних строках)
  const rebuysAllowed = !state || state.rebuysAllowed !== false;
  const maxStacksByLevel = state ? maxRebuyStacksByLevel(state) : null;
  const valueLabel = buyIn ? `${stackResult.totalValue} ₽` : `${stackResult.totalValue}`;
  const stackRows = stackResult.perPlayer
    .map(d => `<tr><td>${d.value}</td><td>${d.take}</td><td>${d.value * d.take}</td></tr>`)
    .join('');
  let html =
    `<h2>📋 Правила турнира</h2>` +
    `<h3>🃏 Стартовый стек — ${valueLabel} (${stackResult.totalPieces} фишек)</h3>` +
    `<table><tr><th>Номинал</th><th>Кол-во</th><th>Сумма</th></tr>${stackRows}</table>` +
    blindsTableHtml(levels, denomSchedule, rebuyRule, rebuysAllowed, maxStacksByLevel, state ? state.blindLevel || 0 : null, reentryOffBySettings(state));

  if (state) {
    const unit = buyIn ? '₽' : 'фишек';
    const N = Object.keys(state.players).length;
    const currentBank = totalInvested(state);
    const currentPrizes = prizeBreakdown(currentBank, N);
    html +=
      `<h3>🏆 Призовые на текущий момент</h3>` +
      `<table><tr><th>Место</th><th>Приз</th></tr>${prizeTableRows(currentPrizes, unit)}</table>` +
      liveStandingsHtml(state, currentPrizes, unit) +
      moneyLineHtml(state) +
      reserveLineHtml(maxRebuyStacksNow(state), reentryOffBySettings(state));
  } else {
    html += reserveLineHtml(staticReserveStacks);
  }

  return html;
}

function gameStructureHtml({ state, N, stackResult, levels, rebuyRule, denomSchedule, prizes, buyIn }) {
  const rebuysAllowed = state.rebuysAllowed !== false;
  const maxStacksByLevel = maxRebuyStacksByLevel(state);
  const unit = buyIn ? '₽' : 'фишек';
  const valueLabel = buyIn ? `${stackResult.totalValue} ₽` : `${stackResult.totalValue}`;
  const list = Object.values(state.players).map(n => `<li>${esc(n)}</li>`).join('');
  const formatLine = buyIn
    ? `💰 <b>Формат:</b> на деньги, бай-ин <b>${buyIn} ₽</b>${rebuysAllowed ? ` (re-entry — тоже ${buyIn} ₽)` : ''}`
    : `🆓 <b>Формат:</b> бесплатная игра`;
  const settingsLine = `<p>${settingsSummary(state.structure)}</p>`;

  const stackRows = stackResult.perPlayer
    .map(d => `<tr><td>${d.value}</td><td>${d.take}</td><td>${d.value * d.take}</td></tr>`)
    .join('');
  const shortfallLine = buyIn && stackResult.shortfall
    ? `<p><i>⚠️ Набором фишек можно выдать максимум ${stackResult.totalValue} из ${buyIn} ₽ бай-ина — не хватает подходящих номиналов на остаток ${stackResult.shortfall}.</i></p>`
    : '';
  const stackTable =
    `<h3>🃏 Стартовый стек — ${valueLabel} (${stackResult.totalPieces} фишек)</h3>` +
    `<table><tr><th>Номинал</th><th>Кол-во</th><th>Сумма</th></tr>${stackRows}</table>` +
    shortfallLine;

  const blindsTable = blindsTableHtml(levels, denomSchedule, rebuyRule, rebuysAllowed, maxStacksByLevel, state.blindLevel || 0, reentryOffBySettings(state));

  const bank = stackResult.totalValue * N;
  const prizeTable =
    `<h3>🏆 Ожидаемые призовые (старт. банк ${bank} ${unit})</h3>` +
    `<table><tr><th>Место</th><th>Приз</th></tr>${prizeTableRows(prizes, unit)}</table>` +
    (rebuysAllowed ? `<p><i>Банк и призовые пересчитаются автоматически с учётом re-entry по ходу игры.</i></p>` : '');

  const header =
    `<h2>🏆 Турнир №${state.gameNo}</h2>` +
    `<p>📅 ${fmtDate(state.date)} · 🕐 ${fmtTime(state.date)}</p>` +
    `<p>${formatLine}</p>` +
    settingsLine +
    `<h2>✅ Игра начата!</h2><ul>${list}</ul>`;

  return header + stackTable + blindsTable + prizeTable + moneyLineHtml(state) + reserveLineHtml(maxRebuyStacksNow(state));
}

// сколько ещё стеков стоимостью targetValue можно набрать из остатка фишек — НЕ обязательно
// точно повторяя исходный состав каждый раз. Докупка в реальности — это стек из того, что
// осталось в банке, а не обязанность банкующего клонировать состав самого первого стека.
// Если считать "докупка = точная копия стартового стека", разные целевые суммы могут случайно
// лечь на разные номиналы, и тогда меньший по деньгам стек (который жадно съел один дефицитный
// номинал) может показывать МЕНЬШЕ доступных докупок, чем более крупный — нелогичный результат.
// Пересчитываем заново на каждом шаге, что ещё можно собрать из фактического остатка
// levelContext (если передан — {denoms, levels, levelIndex}) ограничивает подбор докупки только
// номиналами, реально в игре на текущем уровне блайндов, и их ТЕКУЩЕЙ принимаемой ценностью
// (выведенный, но ещё не возвращённый номинал в докупку не идёт вообще; возвращённый — идёт по
// повышенной цене, не по печатной). Выведенные номиналы идут в докупку только запасным вариантом,
// когда активных в коробке на стек уже не хватает (см. ниже)
function maxStacksFromPool(pool, targetValue, changeBuffer = 0, levelContext = null) {
  // придерживаем немного младшего активного номинала на размен по ходу игры — докупки не
  // имеют права вычерпать его до нуля, иначе банкующему нечем будет давать сдачу
  const smallestValue = changeBuffer > 0 && pool.length ? Math.min(...pool.map(d => d.value)) : null;
  let remaining = pool.map(d =>
    d.value === smallestValue ? { ...d, count: Math.max(0, d.count - changeBuffer) } : { ...d }
  );
  let count = 0;
  const cap = 20; // больше 20 докупок за игру физически не бывает: макс. 10 игроков × 2 докупки каждому
  while (count < cap) {
    let searchPool = remaining;
    let effectiveToPrinted = null;
    let attempt;
    if (levelContext) {
      const active = activeDenomsAtLevel(levelContext.denoms, levelContext.levels, levelContext.levelIndex);
      effectiveToPrinted = new Map();
      searchPool = [];
      active.forEach(a => {
        const p = remaining.find(x => x.value === a.value);
        if (p && p.count > 0) {
          searchPool.push({ value: a.effectiveValue, count: p.count });
          effectiveToPrinted.set(a.effectiveValue, a.value);
        }
      });
      attempt = searchPool.length ? computeTargetStack(searchPool, 1, targetValue, 1) : { totalValue: 0 };
      // активных номиналов в коробке на стек не хватает (крупные фишки все на столе, а в резерве
      // остались выведенные мелкие) — но регламент re-entry ещё открыт, и лишать игрока докупки из-за
      // этого нельзя: добираем выведенными номиналами по печатной цене, размен — уже за столом
      if (attempt.totalValue < targetValue) {
        remaining.forEach(p => {
          if (p.count > 0 && !active.some(a => a.value === p.value)) {
            searchPool.push({ value: p.value, count: p.count });
            effectiveToPrinted.set(p.value, p.value);
          }
        });
        if (searchPool.length) attempt = computeTargetStack(searchPool, 1, targetValue, 1);
      }
    } else {
      attempt = searchPool.length ? computeTargetStack(searchPool, 1, targetValue, 1) : { totalValue: 0 };
    }
    if (attempt.totalValue < targetValue) break; // в остатке набора стек уже не собрать — докупок больше нет
    count++;
    remaining = remaining.map(d => {
      const used = attempt.perPlayer.find(p => (effectiveToPrinted ? effectiveToPrinted.get(p.value) : p.value) === d.value);
      return { value: d.value, count: d.count - (used ? used.take : 0) };
    });
  }
  return count;
}

// то, что остаётся в наборе после того, как N игроков получили по стеку stackResult
function remainingAfterStacks(denoms, stackResult, N) {
  return denoms.map(d => {
    const p = stackResult.perPlayer.find(x => x.value === d.value);
    return { value: d.value, count: d.count - (p ? p.take * N : 0) };
  });
}

// сколько докупок в принципе способен потянуть набор фишек с нуля (стабильное число — не
// убывает по ходу игры, в отличие от maxRebuyStacksNow) — используется и чтобы решить, хватит
// ли хотя бы на одну докупку перед стартом, и как знаменатель "докупок: X/Y"
function maxUsableStacksFromReserve(denoms, stackResult, N) {
  return maxStacksFromPool(remainingAfterStacks(denoms, stackResult, N), stackResult.totalValue, N);
}

// docupки уже случившиеся в игре — каждая забирает из банка ещё один стек сверх изначальных N,
// поэтому статично посчитанного при старте "хватит на докупки" недостаточно: нужно
// перепроверять каждый раз с учётом того, сколько докупок уже фактически произошло
function totalRebuysSoFar(state) {
  return Object.values(state.rebuys).reduce((s, r) => s + r, 0);
}

// абсолютный теоретический потолок докупок за игру: 10 игроков (максимум) × 2 докупки каждому.
// "Резерв" в интерфейсе отсчитывается от этого потолка вниз на фактическое число докупок —
// а не только от физической вместимости набора — иначе на объёмных наборах фишек (где вместимость
// намного больше 20) число выглядело бы "залипшим" и не менялось бы после реальных докупок
const REBUY_BUDGET_CAP = 20;

// физический остаток набора прямо сейчас: стартовые стеки плюс все фактически случившиеся
// докупки вычтены (тем же способом, каким они реально собирались — из факт. остатка, а не как
// точные копии стартового стека). null — докупка была невозможна физически, хотя фактически
// произошла (не должно случаться, но на всякий случай)
function poolAfterRebuysSoFar(state) {
  const { stackResult, denoms } = state.structure;
  // originalN — сколько стеков реально розданы "с нуля" при старте; если позже кто-то
  // присоединился, его стек НЕ клон стартового — он собирается из фактического остатка, тем же
  // способом, что и докупка (см. ниже extraExtractions), поэтому здесь важно не путать его с
  // Object.keys(state.players).length, которое к этому моменту уже больше originalN
  const originalN = state.structure.originalN || Object.keys(state.players).length;
  let pool = remainingAfterStacks(denoms, stackResult, originalN);
  const joinedCount = Math.max(0, Object.keys(state.players).length - originalN);
  const extraExtractions = totalRebuysSoFar(state) + joinedCount;
  for (let i = 0; i < extraExtractions; i++) {
    const attempt = computeTargetStack(pool, 1, stackResult.totalValue, 1);
    if (attempt.totalValue < stackResult.totalValue) return null;
    pool = pool.map(d => {
      const used = attempt.perPlayer.find(p => p.value === d.value);
      return { value: d.value, count: d.count - (used ? used.take : 0) };
    });
  }
  return pool;
}

// The same physical chip reserve check is used by Telegram and the private host panel.
function ensurePlayerStack(state) {
  const { stackResult } = state.structure;
  const pool = poolAfterRebuysSoFar(state);
  const attempt = pool ? computeTargetStack(pool, 1, stackResult.totalValue, 1) : { totalValue: 0 };
  if (!pool || attempt.totalValue < stackResult.totalValue) {
    throw Error('Недостаточно фишек для стартового стека (' + stackResult.totalValue + '). Доступно: ' + attempt.totalValue);
  }
}
// сколько ещё докупок реально доступно прямо сейчас, на текущем уровне блайндов.
// null — для старых игр без сохранённого набора, где это физически не проверить
function maxRebuyStacksNow(state) {
  if (!state.structure || !state.structure.denoms) return null;
  const { stackResult, denoms, levels, rebuyRule } = state.structure;
  const currentLevel = state.blindLevel || 0;
  // после уровня закрытия re-entry (computeRebuySchedule) докупки запрещены по регламенту, независимо
  // от того, физически хватает ли ещё фишек на стек — это про ход турнира, а не про наличие фишек
  if (rebuyRule && rebuyRule[currentLevel] === REBUY_CLOSED) return 0;
  const pool = poolAfterRebuysSoFar(state);
  if (!pool) return 0;
  const N = Object.keys(state.players).length;
  const levelContext = { denoms, levels, levelIndex: currentLevel };
  const physicalMax = maxStacksFromPool(pool, stackResult.totalValue, N, levelContext);
  const budgetLeft = REBUY_BUDGET_CAP - totalRebuysSoFar(state);
  return Math.max(0, Math.min(physicalMax, budgetLeft));
}

// то же самое, но для КАЖДОГО уровня отдельно — для таблицы правил, где на каждой строке
// должно быть видно, сколько докупок было бы доступно именно на том уровне (расписание и набор
// номиналов, активных именно на нём), а не одно и то же число, посчитанное для текущего уровня
function maxRebuyStacksByLevel(state) {
  if (!state.structure || !state.structure.denoms) return null;
  const { stackResult, denoms, levels, rebuyRule } = state.structure;
  const pool = poolAfterRebuysSoFar(state);
  if (!pool) return levels.map(() => 0);
  const N = Object.keys(state.players).length;
  const budgetLeft = REBUY_BUDGET_CAP - totalRebuysSoFar(state);
  return levels.map((_, i) => {
    if (rebuyRule && rebuyRule[i] === REBUY_CLOSED) return 0;
    const physicalMax = maxStacksFromPool(pool.map(d => ({ ...d })), stackResult.totalValue, N, { denoms, levels, levelIndex: i });
    return Math.max(0, Math.min(physicalMax, budgetLeft));
  });
}

// максимум 2 re-entry на игрока за игру (меньше — только если набор физически не тянет двух)
function maxRebuysConfigured(state) {
  if (!state.structure || !state.structure.denoms) return 2; // старые игры без сохранённого набора — обычный лимит
  const { stackResult, denoms } = state.structure;
  const N = Object.keys(state.players).length;
  return Math.min(2, maxUsableStacksFromReserve(denoms, stackResult, N));
}

function canRebuyNow(state) {
  if (reentryOffBySettings(state)) return false;
  const max = maxRebuyStacksNow(state);
  if (max === null) return state.rebuysAllowed !== false; // старые игры без сохранённого набора — доверяем прежнему статичному флагу
  return max > 0;
}

function getReentryPolicy(state) {
  const available = canRebuyNow(state);
  return { available, max: maxRebuysConfigured(state), reserve: maxRebuyStacksNow(state), reason: available ? null :
    reentryOffBySettings(state) ? REENTRY_OFF_TEXT :
    state.structure?.rebuyRule?.[state.blindLevel || 0] === REBUY_CLOSED
      ? 'Re-entry закрыт — время на него вышло.' : NO_CHIPS_FOR_REENTRY_TEXT };
}

// один источник правды для расчёта структуры — использует и старт игры, и проверка
// рекомендаций перед стартом (evaluateAndProceed), чтобы не считать по-разному в двух местах
// settings — { ante, schedule, reentry } с экрана настроек турнира. Re-entry, выключенный в
// настройках, закрыт на всех уровнях — дальше вся логика докупок видит его как закрытый по расписанию
function computeStructureFor(denoms, buyIn, N, settings = {}) {
  const stackResult = buyIn ? computeTargetStack(denoms, N, buyIn) : computeStandardStack(denoms, N);
  const levels = computeBlindLevels(denoms, settings);
  const reentryOff = settings.reentry === false;
  const rebuyRule = reentryOff ? levels.map(() => REBUY_CLOSED) : computeRebuySchedule(levels, denoms);
  const denomSchedule = computeDenomSchedule(denoms, levels);
  const prizes = prizeBreakdown(stackResult.totalValue * N, N);
  const chipsForRebuys = maxUsableStacksFromReserve(denoms, stackResult, N) > 0;
  const rebuysAllowed = !reentryOff && chipsForRebuys;
  return { stackResult, levels, rebuyRule, denomSchedule, prizes, rebuysAllowed, chipsForRebuys, reentryOff };
}

// эвристические проверки на удобство игры — не блокируют старт, только предупреждают
function buildWarnings({ denoms, N, buyIn, stackResult, levels, prizes, chipsForRebuys, reentryOff }) {
  const warnings = [];
  const unit = buyIn ? '₽' : 'фишек';

  // если re-entry выключен в настройках, нехватка фишек на него не важна
  if (!chipsForRebuys && !reentryOff) {
    warnings.push(
      `🚫 Фишек в наборе слишком мало для этого числа игроков — в банке не останется резерва даже на один дополнительный стек. Re-entry для этой игры будут отключены, и разменивать фишки во время игры будет физически нечем. Добавь фишек в набор или уменьши число игроков, если re-entry важны.`
    );
  }

  if (stackResult.shortfall > 0) {
    if (buyIn) {
      warnings.push(
        `💸 Не хватает фишек нужных номиналов на бай-ин ${buyIn} ₽ — по факту получится ${stackResult.totalValue} ₽ на игрока (не хватает ${stackResult.shortfall} ₽). Снизь бай-ин до ${stackResult.totalValue} ₽ либо добавь фишек в набор.`
      );
    } else {
      warnings.push(
        `🪙 Набора не хватает на ${N} игроков — по факту получится ${stackResult.totalValue} фишек на игрока вместо ${stackResult.totalValue + stackResult.shortfall}. Уменьши число игроков или добавь фишек в набор.`
      );
    }
  }

  const firstBB = levels[0].bb;
  const stackInBB = stackResult.totalValue / firstBB;
  if (stackInBB < 10) {
    warnings.push(
      `📉 Стартовый стек — всего ${stackInBB.toFixed(1)} больших блайндов (стек ${stackResult.totalValue} ${unit}, старт. блайнд ${firstBB}). Турнир будет очень быстрым. Увеличь ${buyIn ? 'бай-ин' : 'стек'} или возьми набор с более мелким младшим номиналом.`
    );
  } else if (stackInBB < 20) {
    warnings.push(
      `📉 Стартовый стек — ${stackInBB.toFixed(1)} больших блайндов. Для комфортной игры лучше от 20 BB — рассмотри ${buyIn ? 'бай-ин побольше' : 'больший стек'}.`
    );
  }

  if (levels.length < 5) {
    warnings.push(
      `⏱ В наборе всего ${denoms.length} номинал${denoms.length === 1 ? '' : 'а'}, поэтому получилось только ${levels.length} уровня(ей) блайндов — эскалация будет резкой. Добавь номиналов в набор фишек.`
    );
  }

  if (stackResult.totalPieces < 8) {
    warnings.push(
      `🪙 На руки получится всего ${stackResult.totalPieces} фишек на игрока — почти нечем платить и давать сдачу. Увеличь ${buyIn ? 'бай-ин' : 'стек'} или добавь мелких номиналов.`
    );
  }

  const zeroPrize = prizes.find(p => p.amount === 0);
  if (zeroPrize) {
    warnings.push(
      `🏆 При такой сумме и количестве игроков призовое место №${zeroPrize.place} получится нулевым. Увеличь ${buyIn ? 'бай-ин' : 'стек'}.`
    );
  }

  return warnings;
}

function warningsHtml(warnings, { N, buyIn, stackResult }) {
  const unit = buyIn ? '₽' : 'фишек';
  const items = warnings.map(w => `<li>${w}</li>`).join('');
  return (
    `<h2>⚠️ Проверка перед стартом</h2>` +
    `<p>Формат: ${buyIn ? `на деньги, бай-ин ${buyIn} ₽` : 'бесплатно'} · Игроков: ${N} · Стек: ${stackResult.totalValue} ${unit}</p>` +
    `<ul>${items}</ul>` +
    `<p><i>Можно начать как есть, поменять бай-ин или вернуться к выбору набора фишек.</i></p>`
  );
}

async function evaluateAndProceed(ctx, pending) {
  const N = pending.selected.size;
  const denoms = pending.chipSet;
  const buyIn = pending.buyIn || 0;
  const structure = computeStructureFor(denoms, buyIn, N, tournamentSettings(pending));
  const warnings = buildWarnings({ denoms, N, buyIn, ...structure });
  if (!warnings.length) return createGame(ctx, pending);
  showRichPanelInline(ctx, warningsHtml(warnings, { N, buyIn, ...structure }), [
    [Markup.button.callback('✅ Начать всё равно', 'ng:confirmStart')],
    [Markup.button.callback('✏️ Изменить состав', 'ng:editPlayers')],
    [Markup.button.callback('✏️ Изменить бай-ин', 'ng:editBuyin')],
    [Markup.button.callback('✏️ Изменить набор фишек', 'ng:editChipset')],
    [Markup.button.callback('❌ Отмена', 'ng:cancel')]
  ]);
}

bot.action('ng:confirmStart', async ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending || !pending.selected) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  ctx.answerCbQuery();
  await createGame(ctx, pending);
});

bot.action('ng:editBuyin', ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  ctx.answerCbQuery();
  const p = buyInPrompt();
  showPanel(ctx, p.text, p.keyboard);
});

bot.action('ng:editChipset', ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  ctx.answerCbQuery();
  const p = chipSetPrompt();
  showPanel(ctx, p.text, p.keyboard);
});

// возврат к выбору игроков с экрана рекомендаций — сохраняет уже отмеченных, а не сбрасывает
bot.action('ng:editPlayers', ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  ctx.answerCbQuery();
  if (!pending.selected) pending.selected = new Set();
  showPanel(ctx, `👥 ${b('Участники')}\nВыбери 4–${MAX_PLAYERS} игроков:`, kb(newGameKeyboard(pending.selected)));
});

// getNextGameNo() из БД учитывает только СОХРАНЁННЫЕ игры — если открыто несколько столов
// одновременно и ни один ещё не завершён, все они получили бы один и тот же "следующий" номер.
// Берём максимум ещё и по уже открытым столам, чтобы номера не задваивались
function nextGameNoAvoidingActive() {
  const lastSaved = getNextGameNo() - 1;
  const activeMax = Math.max(0, ...getActiveGames().map(g => g.state.gameNo || 0));
  return Math.max(lastSaved, activeMax) + 1;
}

async function createGame(ctx, pending) {
  const existing = getState(ctx.from.id);
  if (existing) {
    pendingNewGame.delete(ctx.from.id);
    return showRichPanel(ctx, statusHtml(existing), gameRows(existing));
  }

  const N = pending.selected.size;
  const denoms = pending.chipSet;
  const buyIn = pending.buyIn || 0;

  const settings = tournamentSettings(pending);
  const { stackResult, levels, rebuyRule, denomSchedule, prizes, rebuysAllowed } = computeStructureFor(
    denoms,
    buyIn,
    N,
    settings
  );
  const stackValue = stackResult.totalValue;

  const players = {};
  pending.selected.forEach(id => {
    const p = getPlayerByTelegramId(id);
    players[id] = p.display_name;
  });

  const state = {
    gameId: crypto.randomUUID(),
    boardKey: newBoardKey(),
    hostKey: newBoardKey(),
    gameNo: nextGameNoAvoidingActive(),
    date: new Date().toISOString(),
    adminChatId: ctx.chat.id,
    buyIn,
    chipStack: stackValue,
    rebuysAllowed,
    blindLevel: 0,
    structure: {
      stackResult,
      levels,
      rebuyRule,
      denomSchedule,
      buyIn,
      denoms,
      schedule: settings.schedule,
      ante: settings.ante,
      reentry: settings.reentry,
      // сколько игроков реально получили стек при старте — отдельно от Object.keys(state.players),
      // которое может позже вырасти, если кто-то присоединится в процессе (см. poolAfterRebuysSoFar)
      originalN: N
    },
    // таймер уровня стартует вместе с игрой (см. "таймер уровней")
    timer: { levelEndsAt: Date.now() + levels[0].minutes * 60000, pausedRemainingMs: null, pins: {}, watchers: [] },
    players,
    rebuys: {},
    knockouts: {},
    busted: [],
    log: []
  };
  Object.keys(players).forEach(id => { state.rebuys[id] = 0; state.knockouts[id] = 0; });
  setState(ctx.from.id, state);
  pendingNewGame.delete(ctx.from.id);

  // закреп с таймером — раньше панели, чтобы панель оставалась последним сообщением в чате
  await clearLiveMessages(ctx);
  await refreshTimerMessage(ctx.from.id, { force: true });
  const html = gameStructureHtml({ state, N, stackResult, levels, rebuyRule, denomSchedule, prizes, buyIn });
  await showRichPanel(ctx, html, gameRows(state));
}

function pluralDocupki() {
  return 're-entry'; // англицизм-заимствование, не склоняется по числам в отличие от "докупка/-и/-ок"
}

// ---------- настройки турнира: длина уровней и анте ----------

function tournamentSettings(pending) {
  // по умолчанию — с ускорением, с анте и с re-entry (на экране настроек можно переключить)
  return { schedule: pending.schedule || 'turbo', ante: pending.ante !== false, reentry: pending.reentry !== false };
}

// re-entry выключен организатором на экране настроек (а не закрыт по времени / из-за нехватки фишек)
function reentryOffBySettings(state) {
  return Boolean(state && state.structure && state.structure.reentry === false);
}

const REENTRY_OFF_TEXT = 'Re-entry выключен в настройках этого турнира.';
const NO_CHIPS_FOR_REENTRY_TEXT = 'Re-entry недоступны — в наборе не хватает фишек на ещё один стек.';

// "2 ч 20 мин" / "40 мин"
function fmtHoursMinutes(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (!h) return `${m} мин`;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

// индекс последнего уровня, на котором re-entry ещё открыт по расписанию (-1 — нигде)
function lastRebuyLevel(rebuyRule) {
  const firstClosed = rebuyRule.indexOf(REBUY_CLOSED);
  return firstClosed === -1 ? rebuyRule.length - 1 : firstClosed - 1;
}

// строка настроек для сводки турнира; у старых игр (до игры по времени) их нет
function settingsSummary(structure) {
  if (!structure || !structure.schedule) return '';
  const schedule = LEVEL_SCHEDULES[structure.schedule] || LEVEL_SCHEDULES.flat;
  return (
    `⏱ <b>Уровни:</b> ${schedule.label.toLowerCase()} · <b>Анте:</b> ${structure.ante ? 'вкл' : 'выкл'}` +
    ` · <b>Re-entry:</b> ${structure.reentry === false ? 'выкл' : 'вкл'}` +
    (pointsMultiplier(structure.schedule) !== 1 ? ` · <b>Очки:</b> ×${String(pointsMultiplier(structure.schedule)).replace('.', ',')}` : '')
  );
}

function settingsPrompt(pending) {
  const settings = tournamentSettings(pending);
  const levels = computeBlindLevels(pending.chipSet, settings);
  const rebuyRule = computeRebuySchedule(levels, pending.chipSet);
  const last = lastRebuyLevel(rebuyRule);
  const windowMinutes = levels.slice(0, last + 1).reduce((s, lv) => s + lv.minutes, 0);
  const rebuyLine = !settings.reentry
    ? '🚫 Re-entry выключен: выбывший игрок за стол не возвращается.'
    : last >= 0
      ? `💰 Re-entry открыт ${fmtHoursMinutes(windowMinutes)} — до конца уровня ${last + 1} (${blindsLabel(levels[last])}).`
      : '';
  const text =
    `⏱ ${b('Настройки турнира')}\n\n` +
    `${b('Уровни.')} Ровные — все по 20 мин. С ускорением — уровни 1–4 по 20 мин, 5–8 по 15, дальше по 12. Турбо — все уровни по 5 мин, очки за игру ×0,5.\n\n` +
    `${b('Анте')} — для быстрой игры: равно большому блайнду, платит его игрок на BB. Со 2-го уровня: первый уровень повторяется с теми же блайндами, но уже с анте.\n\n` +
    rebuyLine;
  // выбранный вариант — зелёным (style: 'success', как в рейтинге) и галочкой, если клиент стиль не рисует
  const option = (selected, label, data) => {
    const btn = Markup.button.callback(`${selected ? '✅ ' : ''}${label}`, data);
    return selected ? { ...btn, style: 'success' } : btn;
  };
  return {
    text,
    keyboard: kb([
      [
        option(settings.schedule === 'flat', LEVEL_SCHEDULES.flat.label, 'ng:sched:flat'),
        option(settings.schedule === 'turbo', LEVEL_SCHEDULES.turbo.label, 'ng:sched:turbo'),
        option(settings.schedule === 'fast5', LEVEL_SCHEDULES.fast5.label, 'ng:sched:fast5')
      ],
      [option(!settings.ante, 'Без анте', 'ng:ante:0'), option(settings.ante, 'С анте', 'ng:ante:1')],
      [option(!settings.reentry, 'Без re-entry', 'ng:reentry:0'), option(settings.reentry, 'С re-entry', 'ng:reentry:1')],
      [Markup.button.callback('▶️ Начать турнир', 'ng:start')],
      [Markup.button.callback('❌ Отмена', 'ng:cancel')]
    ])
  };
}

function showSettingsPrompt(ctx, pending) {
  const p = settingsPrompt(pending);
  // "message is not modified" — нажали уже выбранный вариант, это не ошибка
  return ctx.editMessageText(p.text, p.keyboard).catch(() => {});
}

bot.action('ng:done', async ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending || !pending.selected) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  if (pending.selected.size < 4 || pending.selected.size > MAX_PLAYERS) {
    return ctx.answerCbQuery(`Нужно от 4 до ${MAX_PLAYERS} игроков`, { show_alert: true });
  }
  ctx.answerCbQuery();
  await showSettingsPrompt(ctx, pending);
});

bot.action(/^ng:sched:(flat|turbo|fast5)$/, async ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending || !pending.selected) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  pending.schedule = ctx.match[1];
  ctx.answerCbQuery();
  await showSettingsPrompt(ctx, pending);
});

bot.action(/^ng:ante:(0|1)$/, async ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending || !pending.selected) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  pending.ante = ctx.match[1] === '1';
  ctx.answerCbQuery();
  await showSettingsPrompt(ctx, pending);
});

bot.action(/^ng:reentry:(0|1)$/, async ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending || !pending.selected) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  pending.reentry = ctx.match[1] === '1';
  ctx.answerCbQuery();
  await showSettingsPrompt(ctx, pending);
});

bot.action('ng:start', async ctx => {
  const pending = pendingNewGame.get(ctx.from.id);
  if (!pending || !pending.selected) return ctx.answerCbQuery('Сессия выбора истекла, запусти /newgame заново');
  ctx.answerCbQuery();
  await evaluateAndProceed(ctx, pending);
});

// ---------- in-game actions (только внутри панели игры) ----------

function remainingPlayers(state) {
  return Object.keys(state.players).filter(id => !state.busted.includes(id));
}

function totalInvested(state) {
  const stake = state.buyIn || state.chipStack || NOMINAL_CHIP_STACK;
  return Object.keys(state.players).reduce((sum, id) => sum + stake * (1 + state.rebuys[id]), 0);
}

// сколько фишек в наборе ещё остаётся не розданными прямо сейчас — стартовый резерв минус то,
// что уже забрали фактические докупки (у каждой из них тот же вес, что и у стартового стека)
// НЕ линейное "стартовый резерв минус докупки×стек": докупки жрут конкретные номиналы, и один
// исчерпанный номинал (например, самый мелкий) может застопорить дальнейшие докупки, даже если
// в других номиналах ещё полно фишек — та часть остатка становится непригодной "мёртвым" остатком.
// Поэтому берём maxRebuyStacksNow — то же самое число, которое решает, разрешать ли докупку
// прямо сейчас, — и переводим его в стоимость; так цифра резерва не разойдётся с фактом
function moneyLineHtml(state) {
  const stake = state.buyIn || state.chipStack || NOMINAL_CHIP_STACK;
  const unit = state.buyIn ? '₽' : 'фишек';
  return `<p>💵 <b>${state.buyIn ? 'Бай-ин' : 'Стек'}:</b> ${stake} ${unit} · <b>Банк:</b> ${totalInvested(state)} ${unit}</p>`;
}

// текущий уровень блайндов строчкой — тот же зелёный кружок, что отмечает его в таблице правил.
// резерв справа — сколько ещё целых стеков можно физически выдать прямо сейчас на ЭТОМ уровне
// (та же цифра, что решает, разрешать ли докупку) — уместнее тут, чем у банка, т.к. зависит
// именно от уровня (номиналы выводятся из оборота/расписание запрещает докупки под конец)
function blindLevelLine(state) {
  const levels = state.structure && state.structure.levels;
  if (!levels || !levels.length) return '';
  const idx = state.blindLevel || 0;
  const lv = levels[idx];
  const hasStructure = state.structure && state.structure.denoms;
  const stacks = hasStructure ? maxRebuyStacksNow(state) : null;
  const reserveLine =
    stacks == null ? '' : reentryOffBySettings(state) ? ' · <b>Без re-entry</b>' : stacks === 0 ? ' · <b>Re-entry недоступны</b>' : ` · <b>Резерв:</b> ${stacks} ${pluralDocupki(stacks)}`;
  return `<p>🟢 <b>Блайнды:</b> ${blindsLabel(lv)} (уровень ${idx + 1}/${levels.length})${reserveLine}</p>`;
}

// отдельной строкой внизу — там, где нет полной строки блайндов (стартовое сообщение турнира,
// экран правил): stacks === null — нет данных для расчёта (старая игра без сохранённого набора)
function reserveLineHtml(stacks, reentryOff = false) {
  if (stacks == null) return '';
  if (reentryOff) return `<p>🚫 <b>Re-entry выключен</b> в настройках этого турнира.</p>`;
  return stacks === 0
    ? `<p>🚫 <b>Re-entry недоступны</b> — в наборе не хватает фишек на ещё один стек.</p>`
    : `<p>💰 <b>Резерв:</b> ${stacks} ${pluralDocupki(stacks)}</p>`;
}

// полный статус (кто в игре/выбыл/докупался) — только для главной панели стола по умолчанию;
// на старте игры и на экране "Правила турнира" остаётся только строка банка (moneyLineHtml)
function statusHtml(state) {
  const remainingIds = remainingPlayers(state);
  const bustedIds = state.busted;
  const rowCount = Math.max(remainingIds.length, bustedIds.length);
  let playerRows = '';
  for (let i = 0; i < rowCount; i++) {
    const inGame = remainingIds[i] ? esc(state.players[remainingIds[i]]) : '';
    const out = bustedIds[i] ? esc(state.players[bustedIds[i]]) : '';
    playerRows += `<tr><td>${inGame}</td><td>${out}</td></tr>`;
  }
  const playersBlock =
    `<h3>👥 Игроки</h3>` + `<table><tr><th>🟢 В игре</th><th>🔴 Выбыли</th></tr>${playerRows}</table>`;
  const maxRebuys = maxRebuysConfigured(state);
  const rebuyRows = Object.keys(state.players)
    .filter(id => state.rebuys[id] > 0)
    .map(id => `<tr><td>${esc(state.players[id])}</td><td>${state.rebuys[id]}/${maxRebuys}</td></tr>`)
    .join('');
  const rebuysBlock = rebuyRows
    ? `<h3>💰 Re-entry</h3><table><tr><th>Игрок</th><th>Кол-во</th></tr>${rebuyRows}</table>`
    : '';
  const eventsBlock = eventsLogHtml(state.log, state.date, state.players, maxRebuys);
  return (
    moneyLineHtml(state) +
    blindLevelLine(state) +
    (state.tracker ? `<p>Пульт хоста · ${state.tracker.hand ? 'раздача №' + state.tracker.hand.n : 'между раздачами'}</p>` : '') +
    `<p>&nbsp;</p>` +
    playersBlock +
    (rebuysBlock ? `<p>&nbsp;</p>` + rebuysBlock : '') +
    (eventsBlock ? `<p>&nbsp;</p>` + eventsBlock : '')
  );
}

bot.hears(BTN_GAME_RULES, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  const html = state.structure
    ? gameRulesHtml({ state, ...state.structure })
    : '<p>Для этой игры правила не сохранились.</p>';
  showRichPanelInline(ctx, html, [[BACK_TO_STATUS]]);
});

bot.hears(BTN_NEXT_LEVEL, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  if (!hasNextLevel(state)) {
    return showRichPanel(ctx, `<p>Следующего уровня нет.</p>` + statusHtml(state), gameRows(state));
  }
  const lv = hands.nextLevel(state);
  setState(ownerId, state);
  refreshTimerMessage(ownerId, { force: true });
  showRichPanel(ctx, `<p>▶️ <b>Новый уровень:</b> ${blindsLabel(lv)}</p>` + statusHtml(state), gameRows(state));
});

// ---------- таймер уровней ----------
// Время хранится как момент окончания уровня (levelEndsAt), а не как счётчик — так таймер переживает
// перезапуск бота: после старта он сам догоняет уровень, который должен идти сейчас. На паузе вместо
// момента окончания хранится остаток (pausedRemainingMs). Сам таймер — закреплённое сообщение в чате
// организатора и зрителей (см. timerPins), которое бот проверяет раз в TIMER_TICK_MS,
// а редактирует не чаще TIMER_EDIT_MIN_INTERVAL_MS (сразу — при смене уровня/паузы)

const TIMER_TICK_MS = 5000;

function isTimerPaused(state) {
  return hands.isPaused(state);
}

function levelDurationMs(state, idx) {
  return state.structure.levels[idx].minutes * 60000;
}

function timerRemainingMs(state, now = Date.now()) {
  return Math.max(0, isTimerPaused(state) ? state.timer.pausedRemainingMs : state.timer.levelEndsAt - now);
}

function setTimerRemaining(state, remainingMs) {
  if (isTimerPaused(state)) state.timer.pausedRemainingMs = remainingMs;
  else state.timer.levelEndsAt = Date.now() + remainingMs;
}

// "12:30" / "1:12:25"
function fmtCountdown(ms) {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const pad = n => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(total % 60)}` : `${m}:${pad(total % 60)}`;
}

// ⏱ Ур. 5 · 12:30 · 50/100/100 · далее 75/150/150 · ⚠️ до закрытия re-entry 1:12:25
// когда re-entry закрыт, его часть просто пропадает — это и так видно по пропавшей кнопке
function timerText(state, now = Date.now()) {
  const { levels, rebuyRule } = state.structure;
  const idx = state.blindLevel || 0;
  const icon = isTimerPaused(state) ? '⏸' : '⏱';
  if (!hasNextLevel(state)) return `${icon} Ур. ${idx + 1} · ${blindsLabel(levels[idx])} · последний уровень`;
  const remaining = timerRemainingMs(state, now);
  const parts = [`${icon} Ур. ${idx + 1}`, fmtCountdown(remaining), blindsLabel(levels[idx]), `далее ${blindsLabel(levels[idx + 1])}`];
  const last = lastRebuyLevel(rebuyRule);
  if (state.rebuysAllowed !== false && idx <= last) {
    const laterMs = levels.slice(idx + 1, last + 1).reduce((s, lv) => s + lv.minutes * 60000, 0);
    parts.push(`⚠️ до закрытия re-entry ${fmtCountdown(remaining + laterMs)}`);
  }
  return parts.join(' · ');
}

// обновить закреп (или отправить и закрепить заново, если его ещё нет или его удалили руками).
// Вызовы по одному столу идут строго по очереди — иначе тик и старт игры могли бы одновременно
// не найти закреп и отправить два
const timerRefreshQueue = new Map(); // ownerId -> Promise

// force — смена уровня/пауза/отмена/старт: обновить сразу, не дожидаясь TIMER_EDIT_MIN_INTERVAL_MS
function refreshTimerMessage(ownerId, { force = false } = {}) {
  const next = (timerRefreshQueue.get(ownerId) || Promise.resolve())
    .then(() => doRefreshTimerMessage(ownerId, force))
    .catch(err => console.error('Timer refresh failed:', err.message));
  timerRefreshQueue.set(ownerId, next);
  return next;
}

// закреп с таймером висит не только у организатора, но и у каждого, кто открыл стол через
// "🕹 Активные турниры" посмотреть (участники тут — такие же зрители: сами им ничего не шлём). timer.pins — chatId -> message_id
// закрепа в этом чате; 0 — туда не отправить (игрок заблокировал бота), больше не пытаемся.
// Старые игры хранили один закреп организатора в timer.messageId
function timerPins(state) {
  const pins = { ...(state.timer.pins || {}) };
  if (state.timer.messageId && pins[state.adminChatId] == null) pins[state.adminChatId] = state.timer.messageId;
  return pins;
}

function timerChatIds(state) {
  return [...new Set([state.adminChatId, ...(state.timer.watchers || [])].map(String))];
}

// зритель открыл чужой стол — ему тоже закреп с таймером
function addTimerWatcher(ownerId, chatId) {
  const state = getState(ownerId);
  if (!state || !state.timer) return;
  if (!timerChatIds(state).includes(String(chatId))) {
    state.timer.watchers = [...(state.timer.watchers || []), String(chatId)];
    setState(ownerId, state);
  }
  refreshTimerMessage(ownerId);
}

// ---------- веб-табло ----------
// у каждого стола свой случайный ключ — ссылку на табло знает только тот, кто видел кнопку
function newBoardKey() {
  return crypto.randomBytes(12).toString('base64url');
}

function boardUrl(state) {
  return SCOREBOARD_URL && state.boardKey ? `${SCOREBOARD_URL}/t/${state.boardKey}` : null;
}

// кнопка под закрепом с таймером; Telegram может не принять адрес (например, localhost при
// разработке) — тогда закреп живёт без кнопки, а не пропадает целиком
let boardButtonRejected = false;

// Never attach this link to the timer shared with spectators.
function openHost(ctx) {
  if (ctx.chat.type !== 'private') return ctx.reply('Открой пульт в личном чате с ботом.');
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return ctx.reply('Сначала открой свой активный турнир.');
  if (!SCOREBOARD_URL.startsWith('https://') || !state.structure?.levels?.length) {
    return ctx.reply('Для пульта нужны HTTPS-адрес табло и структура турнира.');
  }
  state.boardKey ||= newBoardKey();
  setState(ownerId, state);
  return ctx.reply('Турнир №' + state.gameNo, Markup.inlineKeyboard([
    [Markup.button.webApp('🕹 Открыть пульт хоста', `${boardUrl(state)}/host?mini`)]
  ]));
}
bot.command('host', openHost);
bot.hears(BTN_HOST, openHost);

function boardButtons(state) {
  const url = boardUrl(state);
  return url ? [[{ text: '📺 Табло', url }]] : [];
}

async function withBoardButtonFallback(send, state, chatId) {
  const rows = boardButtons(state);
  if (boardButtonRejected || !rows.length) return send({});
  // Только личный закреп текущего хоста получает ключ управления.
  if (Number(chatId) > 0 && String(chatId) === String(state.adminChatId) && state.hostKey) {
    rows[0][0].url += '#host=' + encodeURIComponent(state.hostKey);
  }
  try {
    return await send({ reply_markup: { inline_keyboard: rows } });
  } catch (err) {
    if (!/url|button/i.test(err.message)) throw err;
    boardButtonRejected = true;
    console.error(`Telegram rejected scoreboard button (${boardUrl(state)}): ${err.message}`);
    return send({});
  }
}

// что видит страница табло — без служебного (чаты, закрепы, id сообщений)
function scoreboardView(state) {
  const structure = state.structure || {};
  const levels = (structure.levels || []).map(lv => ({ sb: lv.sb, bb: lv.bb, ante: lv.ante || 0, minutes: lv.minutes || 0 }));
  const lastRe = state.rebuysAllowed === false || !structure.rebuyRule ? -1 : lastRebuyLevel(structure.rebuyRule);
  return {
    gameNo: state.gameNo,
    startedAt: state.date,
    hand: hands.handView(state),
    endedAt: state.endedAt || null,
    buyIn: state.buyIn || 0,
    chipStack: state.chipStack || NOMINAL_CHIP_STACK,
    maxRebuys: maxRebuysConfigured(state),
    multiplier: statePointsMultiplier(state),
    standings: tournamentStandings(state),
    prizes: prizeBreakdown(totalInvested(state), Object.keys(state.players).length),
    levels,
    blindLevel: state.blindLevel || 0,
    lastRebuyLevel: lastRe,
    timer: state.timer ? { levelEndsAt: state.timer.levelEndsAt, pausedRemainingMs: state.timer.pausedRemainingMs } : null,
    players: state.players,
    rebuys: state.rebuys,
    knockouts: state.knockouts,
    busted: state.busted,
    log: state.log.filter(e=>e.type!=='KO_EDIT').map(({ type, id, by, sb, bb, ante, at }) => ({ type, id, by, sb, bb, ante, at }))
  };
}

// не чаще раза в 15 сек на чат (лимит Telegram на правки в одном чате). Смена уровня или паузы
// (см. timerRenderKey) и явный force обходят этот интервал, но не 429-паузу и не приоритет пользователя
const TIMER_EDIT_MIN_INTERVAL_MS = 15000;
const timerShown = new Map(); // chatId (string) -> { messageId, text, key, at } — что сейчас в закрепе

// уровень и пауза — то, что должно обновиться сразу, а не через 15 сек
function timerRenderKey(state) {
  return `${state.hostKey || ""}|${state.blindLevel || 0}|${isTimerPaused(state) ? 'p' : 'r'}`;
}

function shouldSkipTimerEdit(chatId, messageId, text, key, force) {
  if (chatCooldownLeftMs(chatId)) return true;
  // закрепа ещё нет (старт игры) — отправляем сразу, чтобы он оказался выше панели. Пропущенное из-за
  // действия пользователя обновление догонит следующий тик: уровень/пауза поменяли key
  if (!force && messageId && Date.now() - (lastUserActionAt.get(String(chatId)) || 0) < USER_PRIORITY_MS) return true;
  const shown = timerShown.get(String(chatId));
  if (!shown || !messageId || shown.messageId !== messageId) return false;
  if (shown.text === text && shown.key === key) return true; // текст не изменился — не редактируем
  if (force || shown.key !== key) return false;
  return Date.now() - shown.at < TIMER_EDIT_MIN_INTERVAL_MS;
}

// обновить закреп в одном чате; возвращает message_id (новый, если пришлось отправить заново)
async function refreshTimerIn(chatId, messageId, text, state, force = false) {
  const key = timerRenderKey(state);
  if (shouldSkipTimerEdit(chatId, messageId, text, key, force)) return messageId;
  const remember = id => timerShown.set(String(chatId), { messageId: id, text, key, at: Date.now() });
  if (messageId) {
    try {
      await withBoardButtonFallback(extra => bot.telegram.editMessageText(chatId, messageId, undefined, text, extra), state, chatId);
      remember(messageId);
      return messageId;
    } catch (err) {
      if (/not modified/.test(err.message)) {
        remember(messageId);
        return messageId;
      }
      if (!/not found|can't be edited/.test(err.message)) throw err;
      // закреп удалили — отправляем заново
    }
  }
  const sent = await withBoardButtonFallback(
    extra => bot.telegram.sendMessage(chatId, text, { disable_notification: true, ...extra }),
    state, chatId
  );
  remember(sent.message_id);
  await bot.telegram.pinChatMessage(chatId, sent.message_id, { disable_notification: true }).catch(err => {
    console.error(`Timer pin in ${chatId} failed:`, err.message);
  });
  return sent.message_id;
}

async function doRefreshTimerMessage(ownerId, force = false) {
  const state = getState(ownerId);
  if (!state || !state.timer) return;
  // столы, начатые до появления табло, получают ключ при первом обновлении закрепа
  if (!state.boardKey || !state.hostKey) {
    state.boardKey ||= newBoardKey();
    state.hostKey ||= newBoardKey();
    setState(ownerId, state);
  }
  const text = timerText(state);
  const pins = timerPins(state);
  const changed = {};
  for (const chatId of timerChatIds(state)) {
    if (pins[chatId] === 0) continue;
    try {
      const id = await refreshTimerIn(chatId, pins[chatId], text, state, force);
      if (id !== pins[chatId]) changed[chatId] = id;
    } catch (err) {
      // бот заблокирован / чата нет — у этого человека закрепа не будет, остальным это не мешает
      if (/blocked|chat not found|deactivated|Forbidden/.test(err.message)) changed[chatId] = 0;
      else if (retryAfterOf(err) == null) console.error(`Timer refresh in ${chatId} failed:`, err.message);
      // 429 уже залогирован в noteRateLimit, чат на паузе — до её конца сюда не придём
    }
  }
  if (!Object.keys(changed).length) return;
  const fresh = getState(ownerId);
  if (fresh && fresh.timer) {
    fresh.timer.pins = { ...timerPins(fresh), ...changed };
    delete fresh.timer.messageId;
    setState(ownerId, fresh);
  } else {
    // игра успела закончиться, пока отправляли
    for (const [chatId, id] of Object.entries(changed)) {
      if (id) await bot.telegram.deleteMessage(chatId, id).catch(() => {});
    }
  }
}

// при завершении/отмене игры закреп больше не нужен — ни у кого
async function removeTimerMessage(state) {
  if (!state.timer) return;
  for (const [chatId, id] of Object.entries(timerPins(state))) {
    timerShown.delete(String(chatId));
    if (!id) continue;
    await bot.telegram.unpinChatMessage(chatId, id).catch(() => {});
    await bot.telegram.deleteMessage(chatId, id).catch(() => {});
  }
}

// переводит стол на уровень, который должен идти сейчас (после перезапуска бота — сразу на
// несколько). Синхронно: между чтением и записью состояния нет await, иначе можно затереть
// действие организатора, пришедшее в этот момент
function advanceLevelsByTimer(ownerId) {
  const state = getState(ownerId);
  if (!state || !state.timer || isTimerPaused(state)) return false;
  const now = Date.now();
  let advanced = false;
  while (hasNextLevel(state) && state.timer.levelEndsAt <= now) {
    const endedAt = state.timer.levelEndsAt;
    state.blindLevel = (state.blindLevel || 0) + 1;
    // от момента окончания, а не от "сейчас" — тик может опоздать, расписание от этого не плывёт
    state.timer.levelEndsAt = endedAt + levelDurationMs(state, state.blindLevel);
    const lv = state.structure.levels[state.blindLevel];
    state.log.push({ type: 'LEVEL', sb: lv.sb, bb: lv.bb, ante: lv.ante, prevRemainingMs: 0, at: new Date(endedAt).toISOString() });
    advanced = true;
  }
  if (advanced) setState(ownerId, state);
  return advanced;
}

// смена уровня по таймеру — как нажатие "Следующий уровень": новая панель стола. Новое сообщение
// приходит со звуком, а его клавиатура актуальна (кнопка re-entry пропадает, когда он закрылся)
async function announceLevelUp(ownerId) {
  const state = getState(ownerId);
  if (!state) return;
  const lv = state.structure.levels[state.blindLevel];
  const chatId = state.adminChatId;
  if (chatCooldownLeftMs(chatId)) {
    console.error(`Level-up notice in ${chatId} skipped: chat is rate-limited for ${Math.ceil(chatCooldownLeftMs(chatId) / 1000)}s`);
    return;
  }
  await clearLiveMessagesIn(chatId);
  const html = `<p>🔔 <b>Новый уровень ${state.blindLevel + 1}:</b> ${blindsLabel(lv)}</p>` + statusHtml(state);
  trackLiveMessageIn(chatId, await sendRich(chatId, html, gameRows(state)));
}

let timerTickRunning = false;

async function timerTick() {
  if (timerTickRunning) return; // прошлый тик ещё не закончил (медленный Telegram) — не наслаиваем
  timerTickRunning = true;
  try {
    for (const { ownerId } of getActiveGames()) {
      const leveledUp = advanceLevelsByTimer(ownerId);
      await refreshTimerMessage(ownerId, { force: leveledUp });
      if (leveledUp) await announceLevelUp(ownerId).catch(err => console.error('Level-up notice failed:', err.message));
    }
  } finally {
    timerTickRunning = false;
  }
}

// unref — как и у таймера заявок ниже: не держит процесс живым при остановке
setInterval(() => {
  timerTick().catch(err => console.error('Timer tick failed:', err.message));
}, TIMER_TICK_MS).unref();

function setTimerPaused(ctx, paused) {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  if (state.timer && hands.setPaused(state, paused)) {
    setState(ownerId, state);
    refreshTimerMessage(ownerId, { force: true });
  }
  const note = paused ? '⏸ <b>Таймер на паузе</b>' : '⏯ <b>Таймер снова идёт</b>';
  showRichPanel(ctx, `<p>${note}</p>` + statusHtml(state), gameRows(state));
}

bot.hears(BTN_PAUSE, ctx => setTimerPaused(ctx, true));
bot.hears(BTN_RESUME, ctx => setTimerPaused(ctx, false));

function cancelLastEvent(ownerId, state) {
  // Settled hands are reopened in the host panel; standalone events share the same undo.
  if (!hands.canUndoEvent(state)) return false;
  hands.undoEvent(state,Date.now(),{getReentryPolicy});
  setState(ownerId, state);
  return true;
}

bot.hears(BTN_CANCEL, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  if (!cancelLastEvent(ownerId, state)) {
    const note = state.tracker ? 'Ход и вылеты можно отменить в пульте хоста.' : 'Нечего отменять.';
    return showRichPanel(ctx, `<p>${note}</p>` + statusHtml(state), gameRows(state));
  }
  refreshTimerMessage(ownerId, { force: true }); // отменили смену уровня или re-entry — закреп должен это показать сразу
  showRichPanel(ctx, `<p>↩️ <b>Последнее событие отменено</b></p>` + statusHtml(state), gameRows(state));
});

// --- rebuy (только для тех, кто уже выбыл — докупка возвращает их за стол) ---

const BACK_TO_STATUS = Markup.button.callback('⬅️ Назад', 'back:status');

bot.action('back:status', ctx => {
  const state = getState(gameOwnerId(ctx));
  ctx.answerCbQuery();
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  showRichPanel(ctx, statusHtml(state), gameRows(state));
});

bot.hears(BTN_REBUY, ctx => {
  const state = getState(gameOwnerId(ctx));
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  if (state.tracker?.hand) return ctx.reply('Сначала закрой раздачу в пульте хоста.');
  if (hands.isPaused(state)) return ctx.reply('Сначала продолжи игру.');
  if (!canRebuyNow(state)) {
    const closedBySchedule = state.structure && state.structure.rebuyRule && state.structure.rebuyRule[state.blindLevel || 0] === REBUY_CLOSED;
    const reason = reentryOffBySettings(state)
      ? REENTRY_OFF_TEXT
      : closedBySchedule
        ? 'Re-entry закрыт — время на него вышло.'
        : NO_CHIPS_FOR_REENTRY_TEXT;
    return showPanel(ctx, `🚫 ${reason}`, replyKb(gameRows(state)));
  }
  const maxRebuys = maxRebuysConfigured(state);
  const candidates = hands.reentryOptions(state,{getReentryPolicy}).candidates;
  if (!candidates.length) {
    return showPanel(ctx, `Докупаться некому (никто не выбыл, либо у всех уже ${maxRebuys}/${maxRebuys} re-entry).`, replyKb(gameRows(state)));
  }
  showPanel(
    ctx,
    `💰 ${b('Re-entry')}\nКто возвращается за стол?`,
    kb([...candidates.slice().sort((a,b)=>Number(a.entryMode==='bb')-Number(b.entryMode==='bb')).map(p => [Markup.button.callback(state.players[p.id]+(p.entryMode==='bb'?' · вход на ББ':' · сразу'), `rebuy:${p.id}:${p.entryMode}`)]), [BACK_TO_STATUS]])
  );
});

bot.action(/^rebuy:(\d+)(?::(immediate|bb))?$/, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  const id = ctx.match[1];
  let entryMode;
  try { ({entryMode}=hands.reenter(state, id, {getReentryPolicy},ctx.match[2])); }
  catch (error) { return ctx.answerCbQuery(error.message); }
  setState(ownerId, state);
  ctx.answerCbQuery();
  // showRichPanel, не editMessageText: сообщения с инлайн-кнопками не могут одновременно
  // нести постоянную клавиатуру — шлём новое сообщение, чтобы кнопки внизу не пропадали
  showRichPanel(
    ctx,
    `<p>💰 <b>${esc(state.players[id])}</b> докупился и возвращается за стол ${i(`(re-entry: ${state.rebuys[id]}/${maxRebuysConfigured(state)})`)}${entryMode === 'bb' ? ' · ждёт ББ' : ' · сразу в игру'}</p>` +
      statusHtml(state),
    gameRows(state)
  );
});

// --- bust (two steps: who busted -> who eliminated) ---

function out1Keyboard(state) {
  const candidates = remainingPlayers(state);
  return [...candidates.map(id => [Markup.button.callback(state.players[id], `out1:${id}`)]), [BACK_TO_STATUS]];
}

bot.hears(BTN_OUT, ctx => {
  const state = getState(gameOwnerId(ctx));
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  if (state.tracker) return ctx.reply('Вылеты учитываются через пульт хоста.');
  if (remainingPlayers(state).length < 2) {
    return showPanel(ctx, 'Недостаточно игроков в игре для фиксации выбывания.', replyKb(gameRows(state)));
  }
  showPanel(ctx, `❌ ${b('Knockout')}\nКто выбыл?`, kb(out1Keyboard(state)));
});

bot.action('out:back', ctx => {
  const state = getState(gameOwnerId(ctx));
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  ctx.answerCbQuery();
  ctx.editMessageText(`❌ ${b('Knockout')}\nКто выбыл?`, kb(out1Keyboard(state)));
});

bot.action(/^out1:(\d+)$/, ctx => {
  const state = getState(gameOwnerId(ctx));
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  if (state.tracker) return ctx.answerCbQuery('Вылеты учитываются через пульт хоста.');
  const bustedId = ctx.match[1];
  const candidates = remainingPlayers(state).filter(id => id !== bustedId);
  ctx.answerCbQuery();
  ctx.editMessageText(
    `❌ Кто выбил ${b(state.players[bustedId])}?`,
    kb([
      ...candidates.map(id => [Markup.button.callback(state.players[id], `out2:${bustedId}:${id}`)]),
      // на олл-ине против нескольких игроков или просто слив банка без явного финального
      // оппонента — нокаут никому не засчитывается, но сам факт выбывания зафиксировать всё равно нужно
      [Markup.button.callback('🤷 Без knockout (слил банк сам)', `out2:${bustedId}:none`)],
      [Markup.button.callback('⬅️ Назад', 'out:back')]
    ])
  );
});

bot.action(/^out2:(\d+):(none|\d+)$/, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  if (state.tracker) return ctx.answerCbQuery('Вылеты учитываются через пульт хоста.');
  const [, bustedId, byIdRaw] = ctx.match;
  const byId = byIdRaw === 'none' ? null : byIdRaw;
  if (state.busted.includes(bustedId)) return ctx.answerCbQuery('Этот игрок уже отмечен как выбывший');

  state.busted.push(bustedId);
  if (byId) state.knockouts[byId] = (state.knockouts[byId] || 0) + 1;
  state.log.push({ type: 'BUST', id: bustedId, by: byId, at: new Date().toISOString() });
  setState(ownerId, state);

  const remaining = remainingPlayers(state).length;
  ctx.answerCbQuery();

  if (remaining === 1) {
    // турнир доигран сам — сразу считаем итоги, вручную жать "Завершить" не нужно
    finalizeGame(ctx, state, ownerId);
    return;
  }

  const msg =
    `<p>☠️ <b>${esc(state.players[bustedId])}</b> ${byId ? `выбит игроком <b>${esc(state.players[byId])}</b>` : 'выбыл — без явного knockout'}</p>` +
    statusHtml(state);
  // showRichPanel, не editMessageText — иначе постоянная клавиатура снизу пропадает
  showRichPanel(ctx, msg, gameRows(state));
});

// --- добавление игрока в идущий турнир (late registration) ---

function addPlayerKeyboard() {
  const candidates = getAvailablePlayers();
  return [...candidates.map(p => [Markup.button.callback(p.display_name, `addplayer:${p.telegram_id}`)]), [BACK_TO_STATUS]];
}

bot.hears(BTN_ADD_PLAYER, ctx => {
  const state = getState(gameOwnerId(ctx));
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  if (state.tracker?.hand) return ctx.reply('Сначала закрой раздачу в пульте хоста.');
  if (!canAddPlayer(state)) {
    return showPanel(
      ctx,
      `Сейчас некого добавить — либо в турнире уже максимум ${MAX_PLAYERS} игроков, либо нет свободных зарегистрированных игроков.`,
      replyKb(gameRows(state))
    );
  }
  showPanel(ctx, `➕ ${b('Добавить игрока')}\nКого добавляем?`, kb(addPlayerKeyboard()));
});

bot.action('addplayer:back', ctx => {
  const state = getState(gameOwnerId(ctx));
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  ctx.answerCbQuery();
  ctx.editMessageText(`➕ ${b('Добавить игрока')}\nКого добавляем?`, kb(addPlayerKeyboard()));
});

bot.action(/^addplayer:(\d+)$/, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  if (state.tracker?.hand) return ctx.answerCbQuery('Сначала закрой раздачу в пульте хоста.');
  const newId = ctx.match[1];
  if (state.players[newId]) return ctx.answerCbQuery('Этот игрок уже в турнире');
  if (Object.keys(state.players).length >= MAX_PLAYERS) return ctx.answerCbQuery(`Уже максимум ${MAX_PLAYERS} игроков`);
  const player = getPlayerByTelegramId(Number(newId));
  if (!player) return ctx.answerCbQuery('Игрок не найден');

  if (!getAvailablePlayers().some(p => String(p.telegram_id) === newId)) {
    return ctx.answerCbQuery('Игрок уже участвует в другом турнире');
  }
  try {
    ensurePlayerStack(state);
  } catch (error) {
    ctx.answerCbQuery();
    return showRichPanel(ctx, '<p>🚫 ' + esc(error.message) + '</p>' + statusHtml(state), gameRows(state));
  }

  recordJoin(ownerId, state, player);
  ctx.answerCbQuery('Добавлено');

  const msg = `<p>🆕 <b>${esc(player.display_name)}</b> присоединяется к турниру!</p>` + statusHtml(state);
  showRichPanel(ctx, msg, gameRows(state));
});


// Shared tournament registration, including updates to physical seats.
function recordJoin(ownerId, state, player) {
  const newId = String(player.telegram_id);
  state.players[newId] = player.display_name;
  state.rebuys[newId] = 0;
  state.knockouts[newId] = 0;
  state.log.push({ type: 'JOIN', id: newId, at: new Date().toISOString() });
  hands.rosterChange(state, state.log.at(-1));
  setState(ownerId, state);
}

const boardControl = createBoardControl({
  playerName: id => getPlayerByTelegramId(id)?.display_name,
  setState, getAvailablePlayers, canAddPlayer, ensurePlayerStack, recordJoin, getReentryPolicy,
  refreshTimer: ownerId => refreshTimerMessage(ownerId, { force: true }),
  finalize: (ownerId, state) => finalizeGame({
    from: { id: ownerId, first_name: getPlayerByTelegramId(ownerId)?.display_name },
    chat: { id: ownerId, type: 'private' }, telegram: bot.telegram
  }, state, ownerId)
});

// --- передача хоста: организатор уезжает — отдаёт управление столом другому игроку этого турнира ---

// кому можно передать: любой игрок этого стола (и ещё играющий, и выбывший), кроме самого хоста
// и тех, у кого уже есть свой стол (у человека максимум один стол)
function hostCandidates(ownerId, state) {
  return Object.keys(state.players).filter(id => String(id) !== String(ownerId) && !getState(Number(id)));
}

function hostCandidatesKeyboard(ownerId, state) {
  return [
    ...hostCandidates(ownerId, state).map(id => [
      Markup.button.callback(`${state.players[id]}${state.busted.includes(id) ? ' (выбыл)' : ''}`, `host:pick:${id}`)
    ]),
    [BACK_TO_STATUS]
  ];
}

const HOST_PROMPT =
  `👑 ${b('Передать хост')}\nКому передать управление столом? Он получит все кнопки турнира ` +
  `(уровни, knockout, re-entry, завершение), а у тебя останется только просмотр.`;

bot.hears(BTN_TRANSFER_HOST, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  if (!hostCandidates(ownerId, state).length) {
    return showPanel(ctx, 'Передать хост некому — за столом нет других игроков без своего стола.', replyKb(gameRows(state)));
  }
  showPanel(ctx, HOST_PROMPT, kb(hostCandidatesKeyboard(ownerId, state)));
});

bot.action(/^host:pick:(\d+)$/, ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  const toId = ctx.match[1];
  if (!hostCandidates(ownerId, state).includes(toId)) return ctx.answerCbQuery('Этому игроку передать нельзя');
  ctx.answerCbQuery();
  ctx.editMessageText(
    `👑 Передать управление турниром №${state.gameNo} игроку ${b(state.players[toId])}?\n` +
      `Отменить это сможет только он сам — передав хост обратно.`,
    kb([
      [Markup.button.callback('✅ Да, передать', `host:ok:${toId}`), Markup.button.callback('⬅️ Назад', 'host:back')]
    ])
  );
});

bot.action('host:back', ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return ctx.answerCbQuery('Нет активной игры');
  ctx.answerCbQuery();
  ctx.editMessageText(HOST_PROMPT, kb(hostCandidatesKeyboard(ownerId, state)));
});

// Same synchronous transfer and notification path for both clients.
function transferHost(fromId, state, toId, actor) {
  toId = Number(toId);
  if (!hostCandidates(fromId, state).includes(String(toId))) throw Error('Этому игроку передать нельзя');
  // Revoke old browser capability and switch the owner atomically.
  delete state.hostDigest;
  delete state.hostActorId;
  state.hostKey = newBoardKey();
  const prevChatId=String(state.adminChatId);
  if (state.timer) {
    state.timer.pins = timerPins(state);
    delete state.timer.messageId;
    if (state.timer.pins[toId] === 0) delete state.timer.pins[toId];
  }
  state.adminChatId=toId;
  if(state.timer) state.timer.watchers=[...new Set([...(state.timer.watchers||[]),prevChatId])].filter(id=>id!==String(toId));
  if(!moveState(fromId,toId,state)) throw Error('У этого игрока уже есть свой стол');
  for(const [adminId,ownerId] of actingOwner) if(ownerId===fromId) actingOwner.set(adminId,toId);
  actingOwner.delete(actor.id);
  actingOwner.delete(toId);
  const toName=state.players[toId];
  const me=getPlayerByTelegramId(actor.id);
  const fromName=me?me.display_name:displayNameOf(actor);
  refreshTimerMessage(toId,{force:true}).catch(err=>console.error('Host timer notice failed:',err.message));
  const notify=(async()=>{
    let delivered=true;
    try {
      await clearLiveMessagesIn(toId);
      const html=`<p>👑 <b>${esc(fromName)}</b> передал тебе управление турниром №${state.gameNo}. Теперь кнопки стола — у тебя.</p>`+statusHtml(state);
      trackLiveMessageIn(toId,await sendRich(toId,html,gameRows(state)));
    } catch(err) { delivered=false;console.error(`Host transfer notice to ${toId} failed:`,err.message); }
    if(fromId!==actor.id) await sendRich(fromId,`<p>👑 Владелец лиги передал управление вашим турниром игроку <b>${esc(toName)}</b>.</p>`,menuRowsFor(fromId,'private')).catch(()=>{});
    return delivered;
  })();
  return {toName,notify};
}

bot.action(/^host:ok:(\d+)$/, async ctx => {
  const fromId=gameOwnerId(ctx),state=getState(fromId);
  if(!state)return ctx.answerCbQuery('Нет активной игры');
  let result;
  try {result=transferHost(fromId,state,Number(ctx.match[1]),ctx.from);}
  catch(err){return ctx.answerCbQuery(err.message,{show_alert:true});}
  ctx.answerCbQuery('Хост передан');
  const delivered=await result.notify;
  const note=delivered?'':`\n\n⚠️ Не получилось написать ${b(result.toName)} — пусть откроет бота и зайдёт в «${BTN_ACTIVE_GAMES}».`;
  showPanel(ctx,`✅ Хост передан: столом теперь управляет ${b(result.toName)}.${note}`,replyKb(menuRows(ctx)));
});

// --- end game ---

async function finalizeGame(ctx, state, ownerId) {
  const winner = remainingPlayers(state)[0];
  const order = [winner, ...state.busted.slice().reverse()];
  const N = Object.keys(state.players).length;

  const results = order.map((id, idx) => {
    const place = idx + 1;
    const { placementPts, total } = gamePoints({
      place,
      N,
      rebuys: state.rebuys[id],
      knockouts: state.knockouts[id],
      multiplier: statePointsMultiplier(state)
    });
    return {
      telegramId: Number(id),
      name: state.players[id],
      place,
      rebuys: state.rebuys[id],
      knockouts: state.knockouts[id],
      placementPts,
      total
    };
  });

  delete state.hostDigest;
  delete state.hostActorId;
  delete state.hostKey;
  state.endedAt = new Date().toISOString();
  const closeFinal = () => {
    clearState(ownerId,state);
    if(actingOwner.get(ctx.from.id)===ownerId) actingOwner.delete(ctx.from.id);
    return removeTimerMessage(state);
  };

  if (isAdmin(ctx)) {
    // владелец подтверждает результаты по умолчанию — спрашивать разрешения не у кого
    const titlesBefore = getTitleHolders();
    saveGameResults(state, results, N);
    const cleanup = closeFinal();
    const unlockedAchievements = checkAndUnlockAchievements(state.gameId, results);
    const news = newsAnnounceHtml(
      achievementsAnnounceLines(unlockedAchievements, resultsNameMap(results)),
      titleChangeLines(titlesBefore, getTitleHolders())
    );
    // из БД, а не formatProtocolHtml(state,...): там уже есть застывший snapshot рейтинга до/после
    const protocol = protocolHtmlFromDb(getGameById(state.gameId)) + news;
    // в канал — первым и независимо от чата владельца: 429 там не должен оставлять канал без протокола
    await cleanup;
    await sendProtocolToChannel(protocol, `game #${state.gameNo}`);
    await showRichPanel(ctx, protocol, menuRows(ctx)).catch(err=>console.error('Final protocol notice failed:',err.message));
    if (ownerId !== ctx.from.id) {
      // владелец завершил чужой стол через "Активные турниры" — организатора стоит уведомить
      await sendRich(ownerId, `<p>🏁 <b>Владелец лиги завершил ваш турнир.</b></p>` + protocol).catch(() => {});
    }
    await sendBackupToAdmins(`🗄 Автобэкап после турнира №${state.gameNo}`);
    return;
  }

  // организатор не является владельцем — результат ждёт подтверждения, прежде чем попасть в статистику
  const approvalId = crypto.randomUUID();
  const protocol = formatProtocolHtml(state, results, N);
  addPendingApproval(approvalId, {
    state,
    results,
    N,
    requestedBy: ownerId,
    requestedByName: displayNameOf(ctx.from)
  });

  await closeFinal();
  await showRichPanel(
    ctx,
    `<p>🕐 <b>Турнир завершён и отправлен на подтверждение организатору лиги.</b> Как только подтвердят — появится в статистике и канале. Если подтверждения не будет в течение 24 часов, заявка удалится автоматически.</p>` +
      protocol,
    menuRows(ctx)
  ).catch(err=>console.error('Pending approval notice failed:',err.message));

  for (const adminId of ADMIN_IDS) {
    await sendRichInline(
      adminId,
      `<p>🕐 <b>${esc(displayNameOf(ctx.from))}</b> завершил турнир — нужно подтверждение (сгорит через 24ч без ответа):</p>` +
        protocol,
      [
        [
          { text: '✅ Подтвердить', callback_data: `appr:${approvalId}` },
          { text: '❌ Отклонить', callback_data: `rej:${approvalId}` }
        ]
      ]
    ).catch(err => console.error('Не удалось уведомить владельца', adminId, err.message));
  }
}

// ошибка отправки в канал не глушится: пишем в лог и сообщаем владельцам (если их чат не под 429)
async function sendProtocolToChannel(protocol, label) {
  if (!CHANNEL_ID) return;
  try {
    await sendRich(CHANNEL_ID, protocol);
    console.log(`Protocol (${label}) sent to channel ${CHANNEL_ID}`);
  } catch (err) {
    console.error(`Protocol (${label}) to channel ${CHANNEL_ID} failed:`, err.message);
    for (const adminId of ADMIN_IDS) {
      if (chatCooldownLeftMs(adminId)) continue;
      await bot.telegram
        .sendMessage(adminId, `⚠️ Протокол (${label}) не ушёл в канал: ${err.message}`)
        .catch(e => console.error('Channel failure notice failed:', e.message));
    }
  }
}

bot.action(/^appr:([0-9a-f-]+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const approval = getPendingApproval(ctx.match[1]);
  if (!approval) return ctx.answerCbQuery('Заявка не найдена или уже обработана', { show_alert: true });

  removePendingApproval(ctx.match[1]);
  const titlesBefore = getTitleHolders();
  saveGameResults(approval.state, approval.results, approval.N);
  const unlockedAchievements = checkAndUnlockAchievements(approval.state.gameId, approval.results);
  const news = newsAnnounceHtml(
    achievementsAnnounceLines(unlockedAchievements, resultsNameMap(approval.results)),
    titleChangeLines(titlesBefore, getTitleHolders())
  );
  const protocol = protocolHtmlFromDb(getGameById(approval.state.gameId)) + news;

  ctx.answerCbQuery('Подтверждено').catch(() => {});
  await sendProtocolToChannel(protocol, `game #${approval.state.gameNo}`);
  await ctx.deleteMessage().catch(() => {});
  await showRichPanel(ctx, `<p>✅ <b>Подтверждено и добавлено в статистику.</b></p>` + protocol, menuRows(ctx));
  await sendRich(approval.requestedBy, `<p>✅ <b>Твой турнир подтверждён!</b> Он в статистике и канале.</p>` + protocol).catch(() => {});
  await sendBackupToAdmins(`🗄 Автобэкап после турнира №${approval.state.gameNo}`);
});

bot.action(/^rej:([0-9a-f-]+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const approval = getPendingApproval(ctx.match[1]);
  if (!approval) return ctx.answerCbQuery('Заявка не найдена или уже обработана', { show_alert: true });

  removePendingApproval(ctx.match[1]);
  ctx.answerCbQuery('Отклонено');
  await ctx.deleteMessage().catch(() => {});
  await showPanel(ctx, '❌ Отклонено, в статистику не добавлено.');
  await ctx.telegram
    .sendMessage(approval.requestedBy, '❌ Организатор лиги отклонил протокол турнира — в статистику он не попал. Уточни детали.')
    .catch(() => {});
});

bot.hears(BTN_ENDGAME, async ctx => {
  const ownerId = gameOwnerId(ctx);
  const state = getState(ownerId);
  if (!state) return showPanel(ctx, 'Нет активной игры.', replyKb(menuRows(ctx)));
  const remaining = remainingPlayers(state);
  if (remaining.length !== 1) {
    return showRichPanelInline(
      ctx,
      `<p>⚠️ За столом ещё ${remaining.length} игрока — обычно турнир так не завершают.</p>` +
        `<p>Прервать его досрочно? Все данные по событиям (re-entry, knockouts) потеряются без возможности восстановить, в статистику и историю турнир не попадёт — точно ли ты этого хочешь?</p>`,
      [
        [
          Markup.button.callback('✅ Да, прервать', `eg:earlyEndConfirm:${ownerId}`),
          Markup.button.callback('❌ Отмена', 'back:status')
        ]
      ]
    );
  }
  await finalizeGame(ctx, state, ownerId);
});

bot.action(/^eg:earlyEndConfirm:(\d+)$/, async ctx => {
  const ownerId = Number(ctx.match[1]);
  if (gameOwnerId(ctx) !== ownerId) return ctx.answerCbQuery('Нет доступа');
  const state = getState(ownerId);
  if (!state) return ctx.answerCbQuery('Стол уже закрыт');
  clearState(ownerId);
  await removeTimerMessage(state);
  if (actingOwner.get(ctx.from.id) === ownerId) actingOwner.delete(ctx.from.id);
  ctx.answerCbQuery('Турнир прерван');
  await showPanel(ctx, '🗑 Турнир прерван досрочно — данные не сохранены.', replyKb(menuRows(ctx)));
});

// ---------- personal stats (any user, DM) ----------

const RATING_PAGE_SIZE = 10;

// все метрики видны всегда во всех режимах; меняется только порядок — выбранная идёт первой
function lastResultLabel(r) {
  if (r.lastResult == null) return '—';
  const sign = r.lastResult > 0 ? '+' : '';
  return `${sign}${r.lastResult}`;
}

function avgPointsLabel(r) {
  if (r.avgPoints == null) return '—';
  return String(Math.round(r.avgPoints * 10) / 10);
}

const ratingRoiLabel = value => value == null ? '—' : `${value > 0 && Math.round(value) > 0 ? '+' : ''}${Math.round(value)}%`;

const RATING_COLS = [
  { key: 'points', label: 'Очки', get: r => r.total_points },
  { key: 'games', label: 'Игр', get: r => r.games },
  { key: 'wins', label: 'Побед', get: r => r.wins },
  { key: 'lastResult', label: 'Последний рез.', get: lastResultLabel },
  { key: 'avgPoints', label: 'Средний балл', get: avgPointsLabel },
  { key: 'roiChips', label: 'ROI (фишки)', get: r => ratingRoiLabel(r.roiChips) },
  { key: 'roiRub', label: 'ROI (₽)', get: r => ratingRoiLabel(r.roiRub) },
  { key: 'knockouts', label: 'Knockouts', get: r => r.knockouts },
  { key: 'rebuys', label: 'Re-entry', get: r => r.rebuys }
];

function ratingColumnsForMode(mode) {
  const idx = RATING_COLS.findIndex(c => c.key === mode);
  if (idx <= 0) return RATING_COLS;
  const cols = [...RATING_COLS];
  const [selected] = cols.splice(idx, 1);
  return [selected, ...cols];
}

function seasonButtons(selected, callback) {
  const buttons = [0, ...seasonYears()].map(year => ({
    ...Markup.button.callback(year ? String(year) : 'Общий', callback(year)),
    ...(selected === year ? { style: 'success' } : {})
  }));
  const rows = [];
  while (buttons.length) rows.push(buttons.splice(0, 3));
  return rows;
}

function showRatingPage(ctx, mode, page, season = seasonYear()) {
  // Кнопки в старых сообщениях с рейтингом тоже открывают новые показатели.
  mode = { winningsChips: 'roiChips', winningsRub: 'roiRub' }[mode] || mode;
  const rating = getRatingPage(mode, 0, -1, season);
  const total = rating.length;
  page = Math.min(page, Math.max(0, Math.ceil(total / RATING_PAGE_SIZE) - 1));
  const rows = rating.slice(page * RATING_PAGE_SIZE, (page + 1) * RATING_PAGE_SIZE);
  const period = season ? `Сезон ${season}` : 'За всё время';
  const cols = ratingColumnsForMode(mode);
  const holdersIndex = titleHoldersIndex(getTitleHolders());

  const body = rows
    .map((r, i) => {
      const idx = page * RATING_PAGE_SIZE + i;
      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : String(idx + 1);
      const title = season === seasonYear() ? pickBadgeTitle(r.telegram_id, holdersIndex) : null;
      const cells =
        `<td>${medal}</td><td>${levelBadgeShort(r.careerPoints)} ${playerLink(r.telegram_id, r.display_name)}${title ? ' ' + title.emoji : ''}</td>` +
        cols.map((c, i2) => `<td>${i2 === 0 ? `<b>${c.get(r)}</b>` : c.get(r)}</td>`).join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');
  const headerCells = `<th>#</th><th>Игрок</th>` + cols.map(c => `<th>${c.label}</th>`).join('');
  const html = `<h2>${period}</h2>` + (total ? `<table><tr>${headerCells}</tr>${body}</table>` : '<p>Пока нет игр.</p>');

  // выбранный режим подсвечивается зелёным (style: 'success' — Bot API 10.x)
  const modeBtn = (key, label) => {
    const btn = Markup.button.callback(label, `rat:${key}:0:${season}`);
    return mode === key ? { ...btn, style: 'success' } : btn;
  };
  const modeRows = [
    [modeBtn('points', 'Очки'), modeBtn('wins', 'Победы')],
    [modeBtn('knockouts', 'Knockouts'), modeBtn('avgPoints', 'Средний балл')],
    [modeBtn('roiChips', 'ROI (фишки)'), modeBtn('roiRub', 'ROI (₽)')]
  ];

  const nav = [];
  if (page > 0) nav.push(Markup.button.callback('◀️ Пред.', `rat:${mode}:${page - 1}:${season}`));
  if ((page + 1) * RATING_PAGE_SIZE < total) nav.push(Markup.button.callback('След. ▶️', `rat:${mode}:${page + 1}:${season}`));

  const rows_ = [...modeRows];
  if (nav.length) rows_.push(nav);
  rows_.push(...seasonButtons(season, year => `rat:${mode}:0:${year}`));
  rows_.push([Markup.button.callback('⬅️ Главное меню', 'hist:menu')]);

  showRichPanelInline(ctx, html, rows_);
}

bot.command('rating', ctx => showRatingPage(ctx, 'points', 0));
bot.hears(BTN_RATING, ctx => showRatingPage(ctx, 'points', 0));
bot.action(/^rat:(points|wins|knockouts|avgPoints|roiChips|roiRub|winningsChips|winningsRub):(\d+)(?::(\d+))?$/, ctx => {
  ctx.answerCbQuery();
  showRatingPage(ctx, ctx.match[1], Number(ctx.match[2]), Number(ctx.match[3] ?? seasonYear()));
});

// таблица метрик без заголовка — используется и в /me (без имени), и в чужом профиле (с именем)
function statsBodyHtml(p, season = seasonYear()) {
  const mixed = season === seasonYear();
  const rating = getRatingPage('points', 0, -1, season);
  const index = rating.findIndex(row => row.telegram_id === p.telegram_id);
  const rank = index < 0 ? '—' : `${index + 1}/${rating.length}`;
  const stats = rating[index] || {};
  const adv = getPlayerAdvancedStats(p.telegram_id, season);
  const career = mixed ? getPlayerAdvancedStats(p.telegram_id) : adv;
  const games = mixed ? p.games : adv.games;
  const wins = mixed ? p.wins : stats.wins || 0;
  const winrate = games ? Math.round((100 * wins) / games) : 0;
  const itmRate = games ? Math.round((100 * (career.itm || 0)) / games) : 0;
  const avgPlace = adv.avg_place ? adv.avg_place.toFixed(1) : '—';
  const avgPoints = adv.avg_points != null ? String(Math.round(adv.avg_points * 10) / 10) : '—';
  const bestGameRow = getPlayerBestGame(p.telegram_id, mixed ? 0 : season);
  const bestGame = bestGameRow
    ? `<a href="https://t.me/${BOT_USERNAME}?start=game_${bestGameRow.game_id}">${bestGameRow.total_points} очк.</a>`
    : '—';
  const roiText = v => (v === null ? '—' : `${v > 0 ? '+' : ''}${v}%`);
  const signed = v => `${v > 0 ? '+' : ''}${v}`;

  // рубли — только платные игры, реальный бай-ин
  const winnings = stats.winningsRub || 0;
  const invested = stats.rub || 0;
  const rubResult = financialResult(winnings, invested);

  // Фишки — все игры, каждый вход и ре-энтри стоит сохранённый стек конкретного турнира.
  const chipsWinnings = stats.winningsChips || 0;
  const chipsInvested = stats.chips || 0;
  const chipsResult = financialResult(chipsWinnings, chipsInvested);

  const h2h = getHeadToHead(p.telegram_id, season);

  const groups = [
    [['📈 Место', rank], ['💯 Очков', stats.total_points || 0]],
    [['🥇 Побед', `${wins} (${winrate}%)`], ['🎮 Игр', games], ['💵 В призовых', `${career.itm || 0} (${itmRate}%)`]],
    [['🆓 Бесплатных', career.free_games || 0], ['💵 Платных', career.paid_games || 0]],
    [['🎯 Средний балл', avgPoints], ['📊 Среднее место', avgPlace], ['🏆 Лучший результат', bestGame]],
    [['🔫 Knockouts', stats.knockouts || 0], ['💸 Re-entry', stats.rebuys || 0]],
    [
      ['😈 Заклятый враг', h2h.nemesis ? esc(h2h.nemesis.name) : '—'],
      ['🎯 Личная жертва', h2h.victim ? esc(h2h.victim.name) : '—']
    ],
    [
      ['🎰 Выиграно фишек', chipsWinnings],
      ['📉 Потрачено фишек', chipsInvested],
      ['📊 Результат фишками', signed(chipsResult.profit)],
      ['⚖️ ROI фишками', roiText(chipsResult.roi)]
    ],
    [
      ['💰 Выиграно рублей', `${winnings} ₽`],
      ['🔻 Потрачено рублей', `${invested} ₽`],
      ['📊 Результат рублями', `${signed(rubResult.profit)} ₽`],
      ['⚖️ ROI рублями', roiText(rubResult.roi)]
    ]
  ];

  if (mixed) {
    groups[1].forEach(row => row[0] += ' за всё время');
    groups[2].forEach(row => row[0] += ' за всё время');
    groups[3][2][0] += ' за всё время';
  }
  const last = mixed ? getRatingPage('points', 0, -1).find(row => row.telegram_id === p.telegram_id) : stats;
  groups[3].push([mixed ? 'Последний результат за всё время' : 'Последний результат', lastResultLabel(last || {})]);
  const [hands, vpip, pfr, bets, chances, cbets, flopChances] = getHandStats(p.telegram_id, season);
  const rate = (n, d) => d ? `${Math.round(100 * n / d)}% (${n}/${d})` : '—';
  groups.splice(1, 0, [
    ['Записано раздач', hands],
    ['VPIP', rate(vpip, hands)],
    ['PFR', rate(pfr, hands)],
    ['3-Bet', rate(bets, chances)],
    ['C-Bet флоп', rate(cbets, flopChances)]
  ]);

  const SPACER = '<tr><td colspan="2"></td></tr>';
  const body = groups
    .map(rows => rows.map(([label, value]) => `<tr><td>${label}</td><td align="center"><b>${value}</b></td></tr>`).join(''))
    .join(SPACER);

  const titlesLine = mixed ? titlesLineHtml(p.telegram_id, titleHoldersIndex(getTitleHolders())) : "";
  const achievementsLine = achievementsLineHtml(p.telegram_id);
  return levelBadgeHtml(p.total_points) + `<p>Очки за всё время: ${p.total_points}</p>` + titlesLine + achievementsLine + `<h2>${season ? "Сезон " + season : "За всё время"}</h2><table>${body}</table>`;
}

function meHtml(ctx) {
  const p = getPlayerByTelegramId(ctx.from.id);
  if (!p) return '<p>Ты ещё не зарегистрирован — напиши /start</p>';
  return statsBodyHtml(p);
}
function sendMe(ctx) {
  showRichPanelInline(ctx, meHtml(ctx), [
    ...profilePeriods(ctx.from.id, seasonYear()),
    [Markup.button.callback('🏅 Уровни, титулы и достижения', 'titles:ref')],
    [Markup.button.callback('⬅️ Главное меню', 'hist:menu')]
  ]);
}
bot.command('me', sendMe);
bot.hears(BTN_ME, sendMe);

// профиль другого игрока — открывается по клику на его имя в таблице (рейтинг/протокол)
function profilePeriods(id, season) {
  return seasonButtons(season, year => `stats:${id}:${year}`);
}

bot.action(/^stats:(\d+):(\d+)$/, ctx => {
  ctx.answerCbQuery();
  showPlayerProfile(ctx, Number(ctx.match[1]), Number(ctx.match[2]));
});

function otherPlayerStatsHtml(telegramId, season) {
  const p = getPlayerByTelegramId(telegramId);
  if (!p) return '<p>Игрок не найден.</p>';
  return `<h2>👤 ${esc(p.display_name)}</h2>` + statsBodyHtml(p, season);
}

// у админа под чужим профилем — кнопки управления этим игроком
function showPlayerProfile(ctx, telegramId, season = seasonYear()) {
  const html = otherPlayerStatsHtml(telegramId, season);
  const periods = profilePeriods(telegramId, season);
  const titleBtn = Markup.button.callback('🏅 Уровни, титулы и достижения', 'titles:ref');
  if (!isAdmin(ctx)) {
    return showRichPanelInline(ctx, html, [...periods, [titleBtn], [Markup.button.callback('⬅️ Главное меню', 'hist:menu')]]);
  }
  const rows = [
    ...periods,
    [titleBtn],
    [Markup.button.callback('♻️ Сбросить статистику', `pr:${telegramId}`)],
    [Markup.button.callback('🗑 Удалить игрока', `pd:${telegramId}`)],
    [Markup.button.callback('⬅️ Главное меню', 'hist:menu')]
  ];
  return showRichPanelInline(ctx, html, rows);
}

bot.action(/^pv:(\d+)$/, ctx => {
  ctx.answerCbQuery();
  showPlayerProfile(ctx, Number(ctx.match[1]));
});

bot.action(/^pr:(\d+)$/, ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const telegramId = Number(ctx.match[1]);
  const p = getPlayerByTelegramId(telegramId);
  ctx.answerCbQuery();
  showRichPanelInline(
    ctx,
    `<p>♻️ Точно сбросить статистику игрока <b>${esc(p?.display_name || telegramId)}</b>? Действие необратимо (протоколы прошлых игр не тронет, обнулит только карьерные цифры).</p>`,
    [[Markup.button.callback('✅ Да, сбросить', `prc:${telegramId}`), Markup.button.callback('❌ Отмена', `pv:${telegramId}`)]]
  );
});

bot.action(/^prc:(\d+)$/, ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const telegramId = Number(ctx.match[1]);
  resetPlayerStats(telegramId);
  ctx.answerCbQuery('Статистика сброшена');
  showPlayerProfile(ctx, telegramId);
});

bot.action(/^pd:(\d+)$/, ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const telegramId = Number(ctx.match[1]);
  if (getActiveGames().some(({ state }) => state.players[telegramId])) {
    return ctx.answerCbQuery('Нельзя удалить игрока, участвующего в активной игре', { show_alert: true });
  }
  const p = getPlayerByTelegramId(telegramId);
  ctx.answerCbQuery();
  showRichPanelInline(
    ctx,
    `<p>🗑 Точно удалить игрока <b>${esc(p?.display_name || telegramId)}</b> из базы? Он пропадёт из рейтинга и списка выбора игроков (историю прошлых игр это не тронет). Действие необратимо.</p>`,
    [[Markup.button.callback('✅ Да, удалить', `pdc:${telegramId}`), Markup.button.callback('❌ Отмена', `pv:${telegramId}`)]]
  );
});

bot.action(/^pdc:(\d+)$/, ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  deletePlayer(Number(ctx.match[1]));
  ctx.answerCbQuery('Игрок удалён');
  showPanel(ctx, '🗑 Игрок удалён из базы.', replyKb(menuRows(ctx)));
});

const HISTORY_PAGE_SIZE = 10;

// ref страницы истории в callback_data: scope + номер страницы, например "m0" (только мои) или "a3" (все);
// тащится через протокол и редактор игры, чтобы «назад» возвращал в тот же список
const HIST_REF = '[am]\\d+';

function showHistoryPage(ctx, ref) {
  const telegramId = ctx.from.id;
  const p = getPlayerByTelegramId(telegramId);
  if (!p) return showPanel(ctx, 'Ты ещё не зарегистрирован — напиши /start', replyKb(menuRows(ctx)));

  const admin = canOrganize(ctx);
  // по умолчанию организатор видит все турниры, игрок — только свои
  const scope = ref ? ref[0] : admin ? 'a' : 'm';
  const page = ref ? Number(ref.slice(1)) : 0;
  const all = scope === 'a';

  const total = all ? getAllGamesCount() : getPlayerGamesCount(telegramId);
  const games = all
    ? getAllGamesPage(page * HISTORY_PAGE_SIZE, HISTORY_PAGE_SIZE)
    : getPlayerGamesPage(telegramId, page * HISTORY_PAGE_SIZE, HISTORY_PAGE_SIZE);

  const hint = admin ? 'Нажми на игру, чтобы посмотреть и отредактировать протокол.' : 'Нажми на игру, чтобы посмотреть протокол.';
  const html = all
    ? `<h2>📜 Все турниры</h2><p>${total ? `Всего: ${total}. ${hint}` : 'Пока нет сыгранных турниров.'}</p>`
    : `<h2>📜 История: ${esc(p.display_name)}</h2><p>${total ? `Всего турниров: ${total}. ${hint}` : 'Ты пока не сыграл ни одного турнира.'}</p>`;

  const rows = [[
    Markup.button.callback(`${all ? '✅ ' : ''}Все турниры`, 'hist:page:a0'),
    Markup.button.callback(`${all ? '' : '✅ '}Только мои`, 'hist:page:m0')
  ]];
  const curRef = `${scope}${page}`;
  for (const g of games) {
    rows.push([
      Markup.button.callback(
        all
          ? `#${g.game_no} · ${fmtDate(g.date)} · ${g.num_players} игроков${g.buy_in ? ' · 💵' : ''}`
          : `#${g.game_no} · ${fmtDate(g.date)} · место ${g.place} · ${g.total_points} очк.`,
        `hist:game:${g.game_id}:${curRef}`
      )
    ]);
  }
  const nav = [];
  if (page > 0) nav.push(Markup.button.callback('◀️ Пред.', `hist:page:${scope}${page - 1}`));
  if ((page + 1) * HISTORY_PAGE_SIZE < total) nav.push(Markup.button.callback('След. ▶️', `hist:page:${scope}${page + 1}`));
  if (nav.length) rows.push(nav);
  rows.push([Markup.button.callback('⬅️ Главное меню', 'hist:menu')]);

  showRichPanelInline(ctx, html, rows);
}

bot.command('history', ctx => showHistoryPage(ctx));
bot.hears(BTN_HISTORY, ctx => showHistoryPage(ctx));

bot.action(new RegExp(`^hist:page:(${HIST_REF})$`), ctx => {
  ctx.answerCbQuery();
  showHistoryPage(ctx, ctx.match[1]);
});

function showGameProtocol(ctx, gameId, page) {
  const data = getGameById(gameId);
  const html = data ? protocolHtmlFromDb(data) : '<p>Игра не найдена.</p>';
  const rows = [];
  if (data && isAdmin(ctx)) {
    rows.push([Markup.button.callback('✏️ Редактировать результаты', `ge:${gameId}:${page}`)]);
    rows.push([Markup.button.callback('🗑 Удалить игру', `gd:${gameId}:${page}`)]);
    if (CHANNEL_ID) rows.push([Markup.button.callback('📢 Отправить в канал', `gch:${gameId}:${page}`)]);
  }
  rows.push([Markup.button.callback('⬅️ К списку игр', `hist:page:${page}`)]);
  rows.push([Markup.button.callback('⬅️ Главное меню', 'hist:menu')]);
  showRichPanelInline(ctx, html, rows);
}

bot.action(new RegExp(`^hist:game:([0-9a-f-]+):(${HIST_REF})$`), ctx => {
  ctx.answerCbQuery();
  showGameProtocol(ctx, ctx.match[1], ctx.match[2]);
});

bot.action('hist:menu', ctx => {
  ctx.answerCbQuery();
  showPanel(ctx, '🏠 Главное меню', replyKb(menuRows(ctx)));
});

// --- админ: повторная отправка протокола в канал (например, если при завершении не ушёл) ---

bot.action(new RegExp(`^gch:([0-9a-f-]+):(${HIST_REF})$`), ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  ctx.answerCbQuery();
  const [, gameId, page] = ctx.match;
  showRichPanelInline(ctx, '<p>📢 Отправить протокол этой игры в канал? Если он там уже есть, появится второй раз.</p>', [
    [Markup.button.callback('✅ Отправить', `gchc:${gameId}:${page}`), Markup.button.callback('❌ Отмена', `hist:game:${gameId}:${page}`)]
  ]);
});

bot.action(new RegExp(`^gchc:([0-9a-f-]+):(${HIST_REF})$`), async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const [, gameId, page] = ctx.match;
  const data = getGameById(gameId);
  if (!data) return ctx.answerCbQuery('Игра не найдена', { show_alert: true });
  try {
    await sendRich(CHANNEL_ID, protocolHtmlFromDb(data));
    console.log(`Protocol (game #${data.game.game_no}) re-sent to channel ${CHANNEL_ID} by ${ctx.from.id}`);
    ctx.answerCbQuery('Отправлено в канал').catch(() => {});
  } catch (err) {
    console.error(`Protocol (game #${data.game.game_no}) re-send to channel ${CHANNEL_ID} failed:`, err.message);
    ctx.answerCbQuery(`Не ушло: ${err.message}`.slice(0, 190), { show_alert: true }).catch(() => {});
  }
  showGameProtocol(ctx, gameId, page);
});

// --- админ: удаление игры целиком ---

bot.action(new RegExp(`^gd:([0-9a-f-]+):(${HIST_REF})$`), ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  ctx.answerCbQuery();
  const [, gameId, page] = ctx.match;
  showRichPanelInline(
    ctx,
    '<p>🗑 Точно удалить эту игру целиком? Статистика всех участников пересчитается назад. Действие необратимо.</p>',
    [[Markup.button.callback('✅ Да, удалить', `gdc:${gameId}:${page}`), Markup.button.callback('❌ Отмена', `hist:game:${gameId}:${page}`)]]
  );
});

bot.action(new RegExp(`^gdc:([0-9a-f-]+):(${HIST_REF})$`), ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const [, gameId, pageStr] = ctx.match;
  deleteGame(gameId);
  ctx.answerCbQuery('Игра удалена');
  showHistoryPage(ctx, pageStr);
});

// --- админ: редактирование результата игрока в уже сохранённой игре ---

bot.action(new RegExp(`^ge:([0-9a-f-]+):(${HIST_REF})$`), ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  ctx.answerCbQuery();
  const [, gameId, page] = ctx.match;
  const data = getGameById(gameId);
  if (!data) return showRichPanelInline(ctx, '<p>Игра не найдена.</p>', [[Markup.button.callback('⬅️ Главное меню', 'hist:menu')]]);
  const rows = [
    ...data.results.map(r => [
      Markup.button.callback(`${r.player_name} (место ${r.place})`, `ep:${gameId}:${r.telegram_id}:${page}`)
    ]),
    [Markup.button.callback('⬅️ Назад', `hist:game:${gameId}:${page}`)]
  ];
  showRichPanelInline(ctx, '<p>✏️ Кого редактировать?</p>', rows);
});

function editorScreenHtml(gameId, telegramId) {
  const data = getGameById(gameId);
  const r = data.results.find(x => x.telegram_id === telegramId);
  return (
    `<h3>✏️ ${esc(r.player_name)}</h3>` +
    `<table>` +
    `<tr><td>Место</td><td><b>${r.place}</b></td></tr>` +
    `<tr><td>Re-entry</td><td><b>${r.rebuys}/2</b></td></tr>` +
    `<tr><td>Knockouts</td><td><b>${r.knockouts}</b></td></tr>` +
    `<tr><td>Очки за игру</td><td><b>${r.total_points}</b></td></tr>` +
    `</table>`
  );
}

function editorButtons(gameId, telegramId, page) {
  return [
    [
      Markup.button.callback('Место −', `ea:${gameId}:${telegramId}:p:-1:${page}`),
      Markup.button.callback('Место +', `ea:${gameId}:${telegramId}:p:1:${page}`)
    ],
    [
      Markup.button.callback('Re-entry −', `ea:${gameId}:${telegramId}:r:-1:${page}`),
      Markup.button.callback('Re-entry +', `ea:${gameId}:${telegramId}:r:1:${page}`)
    ],
    [
      Markup.button.callback('Knockouts −', `ea:${gameId}:${telegramId}:k:-1:${page}`),
      Markup.button.callback('Knockouts +', `ea:${gameId}:${telegramId}:k:1:${page}`)
    ],
    [Markup.button.callback('✅ Готово', `ed:${gameId}:${page}`)]
  ];
}

bot.action(new RegExp(`^ep:([0-9a-f-]+):(\\d+):(${HIST_REF})$`), ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  ctx.answerCbQuery();
  const [, gameId, telegramIdStr, page] = ctx.match;
  showRichPanelInline(ctx, editorScreenHtml(gameId, Number(telegramIdStr)), editorButtons(gameId, telegramIdStr, page));
});

bot.action(new RegExp(`^ea:([0-9a-f-]+):(\\d+):([prk]):(-?\\d+):(${HIST_REF})$`), ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const [, gameId, telegramIdStr, field, deltaStr, page] = ctx.match;
  const telegramId = Number(telegramIdStr);
  const delta = Number(deltaStr);
  const data = getGameById(gameId);
  const cur = data && data.results.find(x => x.telegram_id === telegramId);
  if (!cur) return ctx.answerCbQuery('Не найдено');

  let place = cur.place;
  let rebuys = cur.rebuys;
  let knockouts = cur.knockouts;
  if (field === 'p') place = Math.max(1, Math.min(data.game.num_players, place + delta));
  if (field === 'r') rebuys = Math.max(0, Math.min(2, rebuys + delta));
  if (field === 'k') knockouts = Math.max(0, knockouts + delta);

  updateGameResult(gameId, telegramId, { place, rebuys, knockouts });
  ctx.answerCbQuery();
  showRichPanelInline(ctx, editorScreenHtml(gameId, telegramId), editorButtons(gameId, telegramId, page));
});

bot.action(new RegExp(`^ed:([0-9a-f-]+):(${HIST_REF})$`), ctx => {
  ctx.answerCbQuery();
  showGameProtocol(ctx, ctx.match[1], ctx.match[2]);
});

// ---------- бэкап и восстановление (только владелец) ----------

// шлётся в личку каждому владельцу после каждого завершённого турнира — чтобы в истории личных
// сообщений всегда лежала свежая точка восстановления, без ручных действий
async function sendBackupToAdmins(caption) {
  let filePath;
  try {
    filePath = await createBackupArchive();
    for (const adminId of ADMIN_IDS) {
      await bot.telegram
        .sendDocument(adminId, Input.fromLocalFile(filePath), { caption })
        .catch(err => console.error('Не удалось отправить автобэкап', adminId, err.message));
    }
  } catch (err) {
    console.error('Ошибка автосоздания бэкапа после турнира:', err);
  } finally {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
}

bot.command('backup', async ctx => {
  if (!isAdmin(ctx)) return;
  let filePath;
  try {
    filePath = await createBackupArchive();
    await ctx.replyWithDocument(Input.fromLocalFile(filePath), {
      caption:
        `🗄 <b>Полный бэкап бота</b> — ${new Date().toLocaleString('ru-RU', { timeZone: APP_TIMEZONE })}\n` +
        `Внутри: БД (игроки, турниры, результаты), активные столы, заявки на подтверждение.\n` +
        `Для восстановления: /restore и пришли этот файл.`,
      parse_mode: 'HTML'
    });
  } catch (err) {
    console.error('Ошибка создания бэкапа:', err);
    await showPanel(ctx, '❌ Не удалось создать бэкап: ' + esc(err.message));
  } finally {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
});

const pendingRestore = new Set(); // adminId — ждём присылки файла
const restoreCandidates = new Map(); // adminId -> { files, expiresAt }

bot.command('restore', ctx => {
  if (!isAdmin(ctx)) return;
  pendingRestore.add(ctx.from.id);
  showPanel(
    ctx,
    '📥 Пришли файлом .tar.gz бэкапа (из /backup или из личных сообщений после турнира).\n\n' +
      '⚠️ Это полностью заменит текущие данные бота — игроков, турниры, рейтинг, активные столы. Бот перезапустится сразу после подтверждения.'
  );
});

bot.on('document', async ctx => {
  if (!isAdmin(ctx) || !pendingRestore.has(ctx.from.id)) return;
  pendingRestore.delete(ctx.from.id);
  const doc = ctx.message.document;
  try {
    const link = await ctx.telegram.getFileLink(doc.file_id);
    const res = await fetch(link.href);
    const buffer = Buffer.from(await res.arrayBuffer());
    const inspected = inspectBackupArchive(buffer);
    if (!inspected.ok) return showPanel(ctx, '❌ ' + esc(inspected.error));

    restoreCandidates.set(ctx.from.id, { files: inspected.files, expiresAt: Date.now() + 10 * 60 * 1000 });
    await showPanel(
      ctx,
      `⚠️ Точно восстановить бота из файла «${doc.file_name || 'бэкап'}» (${(buffer.length / 1024).toFixed(0)} КБ)?\n\n` +
        `Все текущие данные (игроки, турниры, рейтинг, активные столы) будут ЗАМЕНЕНЫ содержимым архива. Действие необратимо (кроме как восстановлением из другого бэкапа). Перед заменой бот на всякий случай пришлёт бэкап текущего состояния тебе в личку. Бот перезапустится сразу после.`,
      Markup.inlineKeyboard([
        [Markup.button.callback('✅ Да, восстановить', 'restore:confirm'), Markup.button.callback('❌ Отмена', 'restore:cancel')]
      ])
    );
  } catch (err) {
    console.error('Ошибка обработки файла восстановления:', err);
    showPanel(ctx, '❌ Не удалось обработать файл: ' + esc(err.message));
  }
});

bot.action('restore:confirm', async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('Только для владельца');
  const candidate = restoreCandidates.get(ctx.from.id);
  if (!candidate || candidate.expiresAt < Date.now()) {
    restoreCandidates.delete(ctx.from.id);
    return ctx.answerCbQuery('Файл больше не актуален, пришли заново через /restore', { show_alert: true });
  }
  restoreCandidates.delete(ctx.from.id);
  ctx.answerCbQuery();
  await ctx.editMessageText('⏳ Восстанавливаю и перезапускаюсь…').catch(() => {});

  try {
    const safetyPath = await createBackupArchive();
    await ctx.telegram
      .sendDocument(ctx.from.id, Input.fromLocalFile(safetyPath), {
        caption: '🛟 Автосохранение текущего состояния прямо перед восстановлением (на всякий случай)'
      })
      .catch(() => {});
    if (fs.existsSync(safetyPath)) fs.unlinkSync(safetyPath);
  } catch (err) {
    console.error('Не удалось сделать safety-бэкап перед восстановлением:', err);
  }

  applyBackupArchive(candidate.files);
  await ctx.reply('✅ Данные восстановлены. Перезапускаюсь…').catch(() => {});
  setTimeout(() => process.exit(0), 500);
});

bot.action('restore:cancel', ctx => {
  restoreCandidates.delete(ctx.from.id);
  ctx.answerCbQuery('Отменено');
  ctx.editMessageText('Восстановление отменено.').catch(() => {});
});

bot.command('help', ctx => {
  const lines = [
    `📊 /rating — рейтинг сезона и за всё время`,
    `👤 /me — моя статистика`,
    `📜 /history — мои последние игры`
  ];
  if (canOrganize(ctx)) {
    lines.push('', `🔧 ${b('Организатору:')}`, `🎮 /newgame — начать турнир`);
  }
  if (SCOREBOARD_URL && canOrganize(ctx)) lines.push('/host — личный пульт раздач');
  if (isAdmin(ctx)) {
    lines.push(
      '',
      `👑 ${b('Владельцу:')}`,
      `Подтверждение турниров, редактирование и удаление — кнопками в соответствующих разделах.`,
      `🗄 /backup — скачать полный бэкап данных бота`,
      `📥 /restore — восстановить из файла бэкапа`
    );
  }
  showPanel(ctx, lines.join('\n'), replyKb(menuRows(ctx)));
});

// сервер физически может стоять в любом часовом поясе (сейчас — Europe/Warsaw, UTC+2) — время
// в сообщениях всегда должно быть московским, а не системным временем машины, на которой крутится бот
const APP_TIMEZONE = 'Europe/Moscow';

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString('ru-RU', { timeZone: APP_TIMEZONE });
}
function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: APP_TIMEZONE });
}

// rows: [{place, name, total, rebuys, knockouts}], buyIn в рублях (0 если бесплатно)
// хронология: кто кого выбил / кто докупился, со временем и минутами от старта турнира
function eventsLogHtml(events, startedAt, nameById, maxRebuys) {
  if (!events || !events.length) return '';
  const start = new Date(startedAt).getTime();
  const nameOf = id => esc(nameById[id] || 'Игрок');
  const rebuyCount = {};
  const rows = events
    .filter(e => (e.type === 'BUST' || e.type === 'REBUY' || e.type === 'LEVEL' || e.type === 'JOIN') && e.at)
    .map(e => {
      const mins = Math.max(0, Math.round((new Date(e.at).getTime() - start) / 60000));
      const timeLabel = `${fmtTime(e.at)} (+${mins} мин)`;
      let text;
      if (e.type === 'BUST') {
        text = e.by ? `☠️ ${nameOf(e.by)} выбивает ${nameOf(e.id)}` : `☠️ ${nameOf(e.id)} выбывает — без явного knockout`;
      } else if (e.type === 'LEVEL') {
        text = `🟢 Новый уровень блайндов: ${blindsLabel(e)}`;
      } else if (e.type === 'JOIN') {
        text = `🆕 ${nameOf(e.id)} присоединяется к турниру`;
      } else {
        rebuyCount[e.id] = (rebuyCount[e.id] || 0) + 1;
        text = `💰 ${nameOf(e.id)} докупается (${rebuyCount[e.id]}/${maxRebuys})`;
      }
      return `<tr><td>${timeLabel}</td><td>${text}</td></tr>`;
    })
    .join('');
  if (!rows) return '';
  return `<h3>📜 Хронология</h3><table><tr><th>Время</th><th>Событие</th></tr>${rows}</table>`;
}

function protocolTableHtml({ gameNo, startedAt, endedAt, N, buyIn, chipStack, rows, events, nameById, maxRebuys = 2, multiplier = 1 }) {
  const season = seasonYear(startedAt);
  const seasonTotals = new Map(
    getRatingPage('points', 0, -1, season).map(player => [String(player.telegram_id), player.total_points])
  );
  const title = gameNo ? `🏆 Протокол турнира №${gameNo}` : '🏆 Протокол турнира';
  const dateLine = endedAt
    ? `${fmtDate(startedAt)}, ${fmtTime(startedAt)}–${fmtTime(endedAt)}`
    : `${fmtDate(startedAt)}, ${fmtTime(startedAt)}`;

  // в платной игре банк реальный (₽), в бесплатной — реальный стартовый стек этой игры (фишки)
  const stake = buyIn || chipStack || NOMINAL_CHIP_STACK;
  const unit = buyIn ? '₽' : 'фишек';
  const initialBank = stake * N;
  const rebuyAdded = rows.reduce((sum, r) => sum + stake * r.rebuys, 0);
  const bank = initialBank + rebuyAdded;
  const bankLine = rebuyAdded > 0 ? `${initialBank} + ${rebuyAdded} = ${bank} ${unit}` : `${bank} ${unit}`;

  const metaLines = [
    `<b>Дата:</b> ${dateLine}`,
    `<b>Игроки:</b> ${N}`,
    `<b>Тип игры:</b> ${buyIn ? 'Платная' : 'Бесплатная'}`,
    `<b>Бай-ин:</b> ${stake} ${unit}`,
    `<b>Банк:</b> ${bankLine}`
  ];
  if (multiplier !== 1) metaLines.push(`<b>Очки:</b> ⚡ турбо ×${String(multiplier).replace('.', ',')}`);

  const headerRow =
    '<tr><th>Место</th><th>Игрок</th><th>Очки</th><th>Выигрыш</th><th>Рейтинг</th><th>Re-entry</th><th>Knockouts</th></tr>';

  const titleHolders = titleHoldersIndex(getTitleHolders());
  const body = rows
    .map(r => {
      const medal = r.place === 1 ? '🥇' : r.place === 2 ? '🥈' : r.place === 3 ? '🥉' : String(r.place);
      const prize = prizeForPlace(r.place, bank, N);
      const player = getPlayerByTelegramId(r.telegramId);
      const careerTotal = player ? player.total_points : r.total;
      const seasonTotal = seasonTotals.get(String(r.telegramId)) ?? 0;
      const displayedTotal = gameNo == null ? seasonTotal + r.total : seasonTotal;
      const pointsSign = r.total > 0 ? '+' : '';
      const rankDelta = r.rankDelta;
      const rankLabel = rankDelta == null ? '—' : rankDelta > 0 ? `▲${rankDelta}` : rankDelta < 0 ? `▼${Math.abs(rankDelta)}` : '0';
      const title = pickBadgeTitle(r.telegramId, titleHolders);
      const cells = [
        `<td>${medal}</td>`,
        `<td>${levelBadgeShort(careerTotal)} ${playerLink(r.telegramId, r.name)}${title ? ' ' + title.emoji : ''}</td>`,
        `<td><b>${pointsSign}${r.total}</b> (${displayedTotal})</td>`,
        `<td>${buyIn ? `${prize} ₽` : prize}</td>`,
        `<td>${rankLabel}</td>`,
        `<td>${r.rebuys}/${maxRebuys}</td>`,
        `<td>${r.knockouts}</td>`
      ];
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');

  return (
    `<h2>${title}</h2>` +
    `<p>${metaLines.join('<br>')}</p>` +
    `<h3>🏆 Турнирная таблица</h3>` +
    `<table>${headerRow}${body}</table>` +
    eventsLogHtml(events, startedAt, nameById || {}, maxRebuys)
  );
}

function formatProtocolHtml(state, results, N) {
  return protocolTableHtml({
    startedAt: state.date,
    endedAt: state.endedAt,
    N,
    buyIn: state.buyIn,
    chipStack: state.chipStack,
    events: state.log,
    nameById: state.players,
    maxRebuys: maxRebuysConfigured(state),
    multiplier: statePointsMultiplier(state),
    rows: results.map(r => ({
      place: r.place,
      name: r.name,
      telegramId: r.telegramId,
      total: r.total,
      rebuys: r.rebuys,
      knockouts: r.knockouts
    }))
  });
}

// та же таблица, но из сохранённых в БД данных (для истории игр)
function protocolHtmlFromDb({ game, results }) {
  const nameById = {};
  results.forEach(r => {
    nameById[String(r.telegram_id)] = r.player_name;
  });
  return protocolTableHtml({
    gameNo: game.game_no,
    startedAt: game.date,
    endedAt: game.ended_at,
    N: game.num_players,
    buyIn: game.buy_in || 0,
    chipStack: game.chip_stack,
    events: game.events_log ? JSON.parse(game.events_log) : [],
    nameById,
    multiplier: game.points_multiplier || 1,
    rows: results.map(r => ({
      place: r.place,
      name: r.player_name,
      telegramId: r.telegram_id,
      total: r.total_points,
      rebuys: r.rebuys,
      knockouts: r.knockouts,
      rankDelta: r.rank_before != null && r.rank_after != null ? r.rank_before - r.rank_after : null
    }))
  });
}

bot.catch((err, ctx) => {
  console.error('Bot error:', err);
  ctx.reply('⚠️ Внутренняя ошибка: ' + err.message).catch(() => {});
});

// заявки на подтверждение, которые владелец не разобрал за 24 часа, удаляются сами
const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

async function sweepExpiredApprovals() {
  const approvals = getAllPendingApprovals();
  const now = Date.now();
  for (const [id, approval] of Object.entries(approvals)) {
    if (now - approval.createdAt < APPROVAL_TTL_MS) continue;
    removePendingApproval(id);
    await bot.telegram
      .sendMessage(
        approval.requestedBy,
        '⌛ Прошло 24 часа без подтверждения — протокол турнира удалён, в статистику он не попал. Уточни детали у владельца лиги.'
      )
      .catch(() => {});
    for (const adminId of ADMIN_IDS) {
      await bot.telegram
        .sendMessage(adminId, `⌛ Заявка от ${approval.requestedByName} автоматически удалена — прошло 24 часа без ответа.`)
        .catch(() => {});
    }
  }
}

// unref — иначе этот таймер сам по себе держит event loop живым, и процесс не завершается по
// SIGTERM (bot.stop() останавливает только поллинг), а systemd приходится добивать SIGKILL по таймауту
setInterval(() => {
  sweepExpiredApprovals().catch(err => console.error('Approval sweep failed:', err.message));
}, 30 * 60 * 1000).unref(); // раз в 30 минут

(async () => {
  const me = await bot.telegram.getMe();
  BOT_USERNAME = me.username;
  const recap = prepareRecap(require('better-sqlite3'), process.env, PROJECT_ROOT);
  recapLinks = recap.links;
  console.log(`Poker bot started (long polling) as @${BOT_USERNAME}`);
  startScoreboardServer({
    port: SCOREBOARD_PORT,
    host: SCOREBOARD_HOST,
    gameEvents,
    getActiveGames,
    toView: scoreboardView,
    control: boardControl,
    setState,
    getAvailablePlayers,
    ensurePlayerStack,
    getReentryPolicy,
    getTournamentView: (state,ownerId,actorId) => {
      const d=scoreboardView(state);
      const finished=remainingPlayers(state).length===1&&!state.tracker?.hand;
      return { standings:d.standings, finalStandings:finished?tournamentStandings({...state,endedAt:new Date().toISOString()}):d.standings,
        prizes:d.prizes, buyIn:state.buyIn||0, invested:totalInvested(state), host:String(ownerId),
        hostCandidates:hostCandidates(ownerId,state), lastRebuyLevel:d.lastRebuyLevel, reserve:maxRebuyStacksNow(state),
        isLeagueOwner:ADMIN_IDS.includes(actorId), canFinalize:finished };
    },
    authorizeHost: (actorId,ownerId) => actorId===ownerId || (ADMIN_IDS.includes(actorId) && actingOwner.get(actorId)===ownerId),
    onTransferHost: (ownerId,state,actor,input) => {
      const result=transferHost(ownerId,state,input.id,actor);
      result.notify.catch(err=>console.error('Host notice failed:',err.message));
      return {message:'Хост передан: '+result.toName};
    },
    onFinalize: async (ownerId,state,actor) => {
      const player=getPlayerByTelegramId(actor.id);
      const ctx={from:{...actor,first_name:actor.first_name||player?.display_name},chat:{id:actor.id,type:'private'},telegram:bot.telegram};
      // Finalize synchronously persists the result/approval before the first await.
      const pending=finalizeGame(ctx,state,ownerId);
      if(getState(ownerId)?.gameId===state.gameId) { await pending; throw Error('Не удалось сохранить турнир'); }
      pending.catch(err=>console.error('Final tournament notification failed:',err.message));
      return {message:ADMIN_IDS.includes(actor.id)?'Турнир сохранён':'Турнир отправлен на подтверждение владельцу лиги'};
    },
    onAbort: (ownerId,state,actor) => {
      if(remainingPlayers(state).length===1&&!state.tracker?.hand) throw Error('Турнир уже сыгран; сохрани результат');
      clearState(ownerId);
      if(actingOwner.get(actor.id)===ownerId) actingOwner.delete(actor.id);
      removeTimerMessage(state).catch(err=>console.error('Timer cleanup failed:',err.message));
      sendRich(actor.id,'<p>🗑 Турнир прерван досрочно — данные не сохранены.</p>',menuRowsFor(actor.id,'private')).catch(err=>console.error('Abort notice failed:',err.message));
      return {message:'Турнир прерван без сохранения'};
    },
    onTimerChanged: (ownerId) => refreshTimerMessage(ownerId, { force: true }),
    onHandFinished: async (ownerId, state) => {
      const text = remainingPlayers(state).length === 1
        ? 'Остался один игрок. Нажми «' + BTN_ENDGAME + '» для сохранения турнира.'
        : state.hostBreak?.reason === 'reentry'
          ? 'Вылет записан. Доступен re-entry перед следующей раздачей в пульте хоста.'
          : state.tracker?.hand ? 'Вылет записан. Следующая раздача началась автоматически.'
          : 'Вылет записан.';
      await sendRich(ownerId, '<p>' + text + '</p>' + statusHtml(state), gameRows(state));
    },
    botUsername: BOT_USERNAME,
    botToken: BOT_TOKEN,
    recapRoot: recap.out,
    leagueRecapRoot: require('node:path').join(PROJECT_ROOT, '.recap-production', 'league'),
    leagueRecapPublicRoot: require('node:path').join(PROJECT_ROOT, 'recap-releases'),
    leagueRecapPublishedData: require('./src/league-recap/published').preparePublishedShows(require('better-sqlite3'), require('node:path').join(PROJECT_ROOT, 'recap-releases'), require('node:path').join(PROJECT_ROOT, 'poker.db'))
  });
  sweepExpiredApprovals().catch(err => console.error('Initial approval sweep failed:', err.message));
  bot.launch(); // не await — промис резолвится только после остановки поллинга
})();

function shutdown(signal) {
  bot.stop(signal);
  process.exit(0);
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
