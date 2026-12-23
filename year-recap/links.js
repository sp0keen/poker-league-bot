const fs = require('node:fs');

const RECAP_BUTTON = '🎉 Мои итоги года';

function parseLinks(content) {
  const data = JSON.parse(content);
  if (!data || !Number.isInteger(data.year) || !data.urls ||
      typeof data.urls !== 'object' || Array.isArray(data.urls)) {
    throw new Error('некорректный формат файла ссылок');
  }
  const urls = new Map();
  for (const [id, value] of Object.entries(data.urls)) {
    if (!/^[1-9]\d*$/.test(id) || typeof value !== 'string') {
      throw new Error('некорректная запись в файле ссылок');
    }
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('ожидается HTTPS-ссылка на страницу итогов');
    }
    urls.set(id, url.href);
  }
  return { year: data.year, urls };
}

function loadRecapLinks(linksFile, logError = console.error) {
  try {
    return parseLinks(fs.readFileSync(linksFile, 'utf8')).urls;
  } catch (error) {
    logError(`Итоги года отключены: ${error.code || (error instanceof SyntaxError ? 'некорректный JSON' : error.message)}`);
    return null;
  }
}

function menuHasRecap(links, chatType) {
  return Boolean(links?.size && chatType === 'private');
}

function recapReply(links, ctx, showPanel, mainMenu) {
  if (ctx.chat?.type !== 'private') return;
  if (!menuHasRecap(links, ctx.chat.type)) return mainMenu(ctx, '🏠 Главное меню');

  const url = links.get(String(ctx.from.id));
  if (!url) return mainMenu(ctx, 'Для тебя пока нет итогов года.');
  return showPanel(ctx, 'Твои покерные итоги готовы!', {
    reply_markup: {
      inline_keyboard: [
        [{ text: 'Открыть мои итоги', url }],
        [{ text: '⬅️ Главное меню', callback_data: 'hist:menu' }]
      ]
    }
  });
}

module.exports = { RECAP_BUTTON, loadRecapLinks, parseLinks, menuHasRecap, recapReply };
