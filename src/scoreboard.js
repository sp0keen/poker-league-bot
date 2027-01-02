const http = require('http');
const hands = require('./handTable');
const handEngine = require('./handEngine');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { serveRecap } = require('./year-recap/production');
const { serveLeagueRecap } = require('./league-recap/production');
const { WEB_ROOT } = require('./paths');

// Веб-табло турнира: страница scoreboard.html + её данные. Живёт в том же процессе, что и бот, и
// берёт состояние стола прямо из state.js — синхронизировать нечего. Страница открывается по
// ссылке /t/<boardKey> (ключ случайный, выдаётся столу при создании — без него табло не найти) и
// держит SSE-соединение: после каждого setState стола ей сразу уходит свежее состояние.
//
// GET /t/<key>         — сама страница
// GET /t/<key>/state   — состояние одним JSON (для отладки и первой загрузки)
// GET /t/<key>/stream  — SSE: событие "state" при каждом изменении стола
// POST /t/<key>/chat   — сообщение зрителя, которое рассылается по SSE

const PAGE_FILE = path.join(WEB_ROOT, 'boards', 'scoreboard.html');
// Only known, non-sensitive public files are served; never expose the project directory.
const PUBLIC_ASSETS = new Map([
  ['css/handBoard.css', 'text/css; charset=utf-8'],
  ['css/scoreboard.css', 'text/css; charset=utf-8'],
  ['css/scoreboard-winter.css', 'text/css; charset=utf-8'],
  ['js/scoreboard-theme.js', 'text/javascript; charset=utf-8'],
  ['js/scoreboard.js', 'text/javascript; charset=utf-8'],
  ['audio/warning.mp3', 'audio/mpeg'],
  ['audio/reentry.mp3', 'audio/mpeg'],
  ['audio/level.mp3', 'audio/mpeg'],
  ['audio/chat.mp3', 'audio/mpeg'],
  ['audio/knockout.mp3', 'audio/mpeg'],
  ['audio/join.mp3', 'audio/mpeg'],
  ['audio/registration-closed.mp3', 'audio/mpeg'],
  ['audio/pause.mp3', 'audio/mpeg'],
  ['audio/resume.mp3', 'audio/mpeg'],
  ['audio/win.mp3', 'audio/mpeg'],
  ['audio/sound-on.mp3', 'audio/mpeg'],
  ['audio/sound-off.mp3', 'audio/mpeg'],
  ['img/host-felt.jpg', 'image/jpeg'],
  ['img/host-card.jpg', 'image/jpeg'],
  ['img/winter-preview.png', 'image/png'],
  ['img/winter-garland.svg', 'image/svg+xml'],
  ['img/winter-poker.svg', 'image/svg+xml'],
  ['img/winter-hat.svg', 'image/svg+xml']
]);
const LEGACY_ASSETS = new Map([
  ['/t/scoreboard-winter.css', 'css/scoreboard-winter.css'],
  ['/t/winter-preview.png', 'img/winter-preview.png'],
  ['/t/winter-garland.svg', 'img/winter-garland.svg'],
  ['/t/winter-poker.svg', 'img/winter-poker.svg'],
  ['/t/winter-hat.svg', 'img/winter-hat.svg']
]);
const ASSET_PREFIX = '/t/assets/';
const HEARTBEAT_MS = 25000; // комментарий в поток, чтобы прокси не рвал "молчащее" соединение
const DEBOUNCE_MS = 150; // несколько setState подряд (действие + обновление закрепа) — одна рассылка
const FINISHED_TTL_MS = 12 * 60 * 60 * 1000; // сколько показываем итог после конца турнира

// Telegram Mini App initData (not the older Login Widget payload). Never trust
// initDataUnsafe, and do not accept duplicate fields or stale launch signatures.
function miniAppUser(raw, botToken, now = Date.now()) {
  if (!raw || typeof raw !== 'string' || raw.length > 12000 || !botToken) return null;
  try {
    const params = new URLSearchParams(raw);
    if (new Set(params.keys()).size !== [...params.keys()].length) return null;
    const hash = params.get('hash') || '';
    if (!/^[a-f0-9]{64}$/.test(hash)) return null;
    params.delete('hash');
    const check = [...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n');
    const secret=crypto.createHmac('sha256','WebAppData').update(botToken).digest();
    const expected=crypto.createHmac('sha256',secret).update(check).digest();
    if (!crypto.timingSafeEqual(Buffer.from(hash,'hex'),expected)) return null;
    const age=now/1000-Number(params.get('auth_date'));
    if (!Number.isFinite(age) || age < -60 || age > 86400) return null;
    const user=JSON.parse(params.get('user'));
    return Number.isSafeInteger(user?.id) && user.id>0 ? user : null;
  } catch { return null; }
}

function safeHostKey(expected, supplied) {
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !expected) return false;
  const a = Buffer.from(expected), b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a,b);
}

function startScoreboardServer({ port, host, gameEvents, getActiveGames, toView, botUsername, botToken, recapRoot, leagueRecapRoot, leagueRecapPublicRoot, leagueRecapPublishedData, control, setState, onHandFinished, onTimerChanged, getAvailablePlayers, ensurePlayerStack, getReentryPolicy, getTournamentView, authorizeHost, onTransferHost, onFinalize, onAbort }) {
  const clients = new Map(); // boardKey -> Set<res>
  const finished = new Map(); // boardKey -> { view, at } — столы, которые уже закрыты
  const pendingSend = new Map(); // boardKey -> timeout
  const chatHistory = new Map(); // boardKey -> последние сообщения в памяти процесса

  function resolveHost(entry, token, init) {
    const {state,ownerId}=entry;
    let actor=null;
    if (init) actor=miniAppUser(init,botToken);
    else if (hands.authorized(state,token)) actor={id:Number(state.hostActorId || ownerId)};
    else if (safeHostKey(state.hostKey,token)) actor={id:Number(ownerId)};
    return actor && (authorizeHost ? authorizeHost(actor.id,ownerId) : actor.id===Number(ownerId)) ? actor : null;
  }

  function identityCookie(user) {
    const payload=Buffer.from(JSON.stringify({id:Number(user.id),exp:Math.floor(Date.now()/1000)+86400})).toString('base64url');
    const sig=crypto.createHmac('sha256',botToken).update('board-session:'+payload).digest('hex');
    return 'poker_board_session='+payload+'.'+sig+'; Path=/t/; Max-Age=86400; HttpOnly; Secure; SameSite=Lax';
  }
  function cookieUser(req) {
    const raw=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('poker_board_session='))?.slice(20);
    if(!raw||!botToken)return null;
    try {
      const [payload,sig,...extra]=raw.split('.');
      if(extra.length||!payload||!/^[a-f0-9]{64}$/.test(sig||''))return null;
      const expected=crypto.createHmac('sha256',botToken).update('board-session:'+payload).digest('hex');
      if(!safeHostKey(expected,sig))return null;
      const u=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
      return Number.isSafeInteger(u.id)&&u.id>0&&u.exp>Date.now()/1000?{id:u.id}:null;
    } catch{return null;}
  }
  function resolveAccess(entry, req, token) {
    const init=req.headers['x-telegram-init-data'];
    const host=resolveHost(entry,token,init);
    if(host)return {...host,role:'host'};
    const actor=init?miniAppUser(init,botToken):cookieUser(req);
    if(!actor)return null;
    if(authorizeHost?authorizeHost(actor.id,entry.ownerId):actor.id===Number(entry.ownerId))return {...actor,role:'host'};
    return Object.hasOwn(entry.state.players,String(actor.id))?{...actor,role:'player'}:null;
  }
  function playerTurn(state, actor) {
    const hand=state.tracker?.hand;
    if(!hand||hands.isPaused(state)||state.timer?.seating)return false;
    const g=handEngine(hand).replay(hand);
    return g.stage==='play' && String(state.tracker.order[g.actor])===String(actor.id);
  }
  function findActive(key) {
    for (const { ownerId, state } of getActiveGames()) {
      if (state.boardKey === key) return { ownerId, state };
    }
    return null;
  }

  // текущее состояние для табло: живой стол, закрытый (итог/отмена) или null — такого нет
  function viewFor(key) {
    const active = findActive(key);
    if (active) return { ...toView(active.state), status: 'live' };
    const done = finished.get(key);
    if (done && Date.now() - done.at < FINISHED_TTL_MS) return done.view;
    return null;
  }

  function payload(key) {
    const view = viewFor(key) || { status: 'missing' };
    const publicLog=view.log?.filter(e=>e.type!=='SEAT_MOVE');
    return JSON.stringify({ ...view, ...(publicLog?{log:publicLog}:{}), viewers: clients.get(key)?.size || 0, serverNow: Date.now() });
  }

  function send(res, data) {
    res.write(`event: state\ndata: ${data}\n\n`);
  }

  function sendEvent(res, event, data) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function broadcastChat(key, message) {
    const set = clients.get(key);
    if (!set || !set.size) return;
    for (const res of set) sendEvent(res, 'chat', message);
  }

  function readBody(req, max = 5000) {
    return new Promise((resolve, reject) => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', chunk => {
        body += chunk;
        if (body.length > max) req.destroy(new Error('Request body too large'));
      });
      req.on('end', () => resolve(body));
      req.on('error', reject);
    });
  }

  function broadcast(key) {
    const set = clients.get(key);
    if (!set || !set.size) return;
    clearTimeout(pendingSend.get(key));
    pendingSend.set(
      key,
      setTimeout(() => {
        pendingSend.delete(key);
        const data = payload(key);
        for (const res of set) send(res, data);
      }, DEBOUNCE_MS)
    );
  }

  // слушатели не должны ронять setState бота — любые ошибки табло остаются внутри табло
  gameEvents.on('change', (ownerId, state) => {
    try {
      if (state && state.boardKey) broadcast(state.boardKey);
    } catch (err) {
      console.error('Scoreboard broadcast failed:', err.message);
    }
  });
  gameEvents.on('clear', (ownerId, prev) => {
    try {
      if (!prev || !prev.boardKey) return;
      // endedAt ставится только при нормальном завершении — иначе стол отменили/прервали
      const status = prev.endedAt ? 'finished' : 'cancelled';
      finished.set(prev.boardKey, { view: { ...toView(prev), status }, at: Date.now() });
      broadcast(prev.boardKey);
    } catch (err) {
      console.error('Scoreboard broadcast failed:', err.message);
    }
  });

  setInterval(() => {
    for (const [key, done] of finished) if (Date.now() - done.at >= FINISHED_TTL_MS) finished.delete(key);
    for (const set of clients.values()) for (const res of set) res.write(': ping\n\n');
  }, HEARTBEAT_MS).unref();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (serveLeagueRecap(leagueRecapRoot, req, res, url.pathname, leagueRecapPublicRoot, leagueRecapPublishedData)) return;
    if (serveRecap(recapRoot, req, res, url.pathname)) return;
    const asset = url.pathname.startsWith(ASSET_PREFIX)
      ? url.pathname.slice(ASSET_PREFIX.length)
      : LEGACY_ASSETS.get(url.pathname);
    if ((req.method === 'GET' || req.method === 'HEAD') && PUBLIC_ASSETS.has(asset)) {
      fs.readFile(path.join(WEB_ROOT, asset), (err, data) => {
        if (err) {
          res.writeHead(404);
          return res.end('Not found');
        }
        res.writeHead(200, {
          'Content-Type': PUBLIC_ASSETS.get(asset),
          'Cache-Control': asset.startsWith('img/') ? 'public, max-age=3600' : 'no-cache'
        });
        // Legacy CSS is still served at its former URL; resolve images correctly there too.
        const content = url.pathname === '/t/scoreboard-winter.css'
          ? data.toString('utf8').replaceAll('../img/', ASSET_PREFIX + 'img/')
          : data;
        res.end(content);
      });
      return;
    }
    // The host key is in the fragment of the private link and sent only as an HTTP header.
    const hostMatch = url.pathname.match(/^\/t\/([A-Za-z0-9_-]{6,64})\/host\/?$/);
    if (hostMatch && setState) {
      const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' };
      if (req.method === 'GET') {
        return Promise.all([
          fs.promises.readFile(path.join(WEB_ROOT, 'boards', 'host.html'), 'utf8'),
          fs.promises.readFile(path.join(__dirname, 'handEngine.js'), 'utf8')
        ])
          .then(([html, engine]) => {
            res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' });
            res.end(html.replace('/* HAND_ENGINE */', () => engine));
          }).catch(() => res.writeHead(500).end());
      }
      const reply = (code, data) => res.writeHead(code, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify(data));
      if (req.method !== 'POST') return reply(405, {});
      if(req.headers['sec-fetch-site']==='cross-site'||(!req.headers['x-host-key']&&!req.headers['x-telegram-init-data']&&req.headers['content-type']!=='application/json'))return reply(403,{});
      return readBody(req, 65536).then(async raw => {
        // Read after await, so the timer, a transfer or another tab cannot be overwritten.
        const entry = findActive(hostMatch[1]);
        if (!entry) return reply(403, {error:'Стол закрыт. Открой бота.'});
        const { state, ownerId } = entry;
        const input = JSON.parse(raw);
        const actor=resolveAccess(entry,req,req.headers['x-host-key']);
        if (!actor) return reply(403,{error:'Нет доступа к пульту. Запроси /host в боте.'});
        const context = {getAvailablePlayers, ensurePlayerStack, getReentryPolicy,
          getTournamentView: getTournamentView ? s=>getTournamentView(s,ownerId,actor.id) : undefined};
        const view = () => {
          const full=hands.hostView(state, getAvailablePlayers ? getAvailablePlayers() : [], context);
          if(actor.role==='host')return {...full,role:'host'};
          return {...full,role:'player',playerId:String(actor.id),candidates:[],hostCandidates:[],liveSeatOpen:false,seatMoveTargets:{},canRewind:false,canUndoEvent:false,canUndoLevel:false,canUndoLast:playerTurn(state,actor)&&full.undoLastKind==='move'};
        };
        if (input.type === 'read') return reply(200, view());
        if(actor.role==='player') {
          if(!['moves','player-undo'].includes(input.type)||!playerTurn(state,actor))return reply(403,{error:'Only the current player can record their action.'});
          if(input.movesRevision!==hands.movesRevision(state))return reply(409,{error:'Table changed. Refresh.'});
          const old=state.tracker.hand.moves;
          if(input.type==='player-undo') {
            if(!view().canUndoLast||!old.length)return reply(403,{error:'No action to undo.'});
            input.type='moves';input.moves=old.slice(0,-1);
          } else {
            const move=input.moves?.at(-1);
            if(!Array.isArray(input.moves)||input.moves.length!==old.length+1||JSON.stringify(input.moves.slice(0,-1))!==JSON.stringify(old)||!move||!['fold','call','raise','all'].includes(move.type)||Object.hasOwn(move,'win'))return reply(403,{error:'Only one new action is allowed.'});
          }
        }
        if (input.revision !== hands.revision(state)) {
          const sameHand = ['moves','advance'].includes(input.type) && state.tracker?.hand &&
            input.movesRevision === hands.movesRevision(state);
          if (!sameHand) return reply(409, { error: 'Стол изменился. Обнови пульт.' });
        }
        // These close or move the table, so never write the old owner back via setState.
        if (['transfer-host','finalize-game','abort-game'].includes(input.type)) {
          const handler={ 'transfer-host':onTransferHost,'finalize-game':onFinalize,'abort-game':onAbort }[input.type];
          if (!handler) return reply(400,{error:'Действие недоступно'});
          try {
            if (input.type !== 'transfer-host' && input.confirm !== true) throw Error('Подтверди завершение');
            if (input.type === 'finalize-game' && (state.tracker?.hand || Object.keys(state.players).length-state.busted.length!==1)) throw Error('Сначала закончи турнир и последнюю раздачу');
            const result=await handler(ownerId,state,actor,input);
            return reply(200,{terminal:true,...result});
          } catch(e) { return reply(400,{error:e.message}); }
        }
        const seating = state.timer?.seating;
        let busts;
        try {
          busts = hands.update(state, input, context);
        } catch (e) {
          return reply(400, { error: e.message });
        }
        setState(ownerId, state);
        reply(200, view());
        if (onTimerChanged && (seating !== state.timer?.seating || ['pause', 'resume', 'level', 'undo-level', 'undo-event', 'undo-last'].includes(input.type))) {
          Promise.resolve().then(() => onTimerChanged(ownerId, state))
            .catch(e => console.error('Timer notification failed:', e.message));
        }
        if (busts && onHandFinished) {
          Promise.resolve().then(() => onHandFinished(ownerId, state))
            .catch(e => console.error('Hand notification failed:', e.message));
        }
      }).catch(() => { if (!res.headersSent) reply(400, { error: 'Не удалось сохранить действие' }); });
    }
    const m = url.pathname.match(/^\/t\/([A-Za-z0-9_-]{6,64})(\/state|\/stream|\/chat|\/auth|\/control)?\/?$/);
    const baseHeaders = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
    if (!m || (['/chat', '/auth', '/control'].includes(m[2]) ? req.method !== 'POST' : req.method !== 'GET')) {
      res.writeHead(404, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const [, key, sub] = m;

    if (sub === '/control') {
      const respond = (status, data) => {
        res.writeHead(status, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
      };
      if ((!req.headers['x-board-host'] && !req.headers['x-telegram-init-data'] && !cookieUser(req)) || !control) return respond(401, {});
      if (req.headers['content-type'] !== 'application/json' || req.headers['sec-fetch-site'] === 'cross-site') {
        return respond(403, {});
      }
      readBody(req).then(async raw => {
        const input = JSON.parse(raw);
        const table = findActive(key);
        if (!table) return respond(404, {});
        const access=resolveAccess(table,req,req.headers['x-board-host']);
        if(!access)return respond(403,{});
        if(access.role==='player')return input?.action==='options'?respond(200,{role:'player'}):respond(403,{});
        if (input?.action !== 'options' && (
          !['pause', 'bust', 'undo', 'join', 'rebuy'].includes(input?.action) ||
          typeof input.revision !== 'string'
        )) return respond(405, {});
        const result = await control(table, input);
        if (!result) return respond(403, {});
        respond(result.error ? 409 : 200, result);
      }).catch(() => respond(500, { error: 'Проверьте состояние стола перед повтором' }));
      return;
    }

    if (sub === '/chat') {
      if (!viewFor(key)) {
        res.writeHead(404, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'Board not found' }));
      }
      readBody(req).then(raw => {
        let input;
        try { input = JSON.parse(raw || '{}'); } catch (err) { input = null; }
        const name = String(input && input.name || '').trim().slice(0, 32);
        const text = String(input && input.text || '').trim().slice(0, 240);
        if (!text) {
          res.writeHead(400, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: 'Message is empty' }));
        }
        const message = { name: name || 'Зритель', text, at: Date.now() };
        const history = chatHistory.get(key) || [];
        history.push(message);
        while (history.length > 30) history.shift();
        chatHistory.set(key, history);
        broadcastChat(key, message);
        res.writeHead(204, baseHeaders);
        res.end();
      }).catch(() => {
        if (!res.headersSent) {
          res.writeHead(400, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Invalid request' }));
        }
      });
      return;
    }

    if (sub === '/auth') {
      readBody(req,16000).then(raw => {
        let input;
        try { input = JSON.parse(raw || '{}'); } catch (err) { input = null; }
        if (input?.initData) {
          const user=miniAppUser(input.initData,botToken);
          if (!user) {
            res.writeHead(401,{...baseHeaders,'Content-Type':'application/json; charset=utf-8'});
            return res.end(JSON.stringify({error:'Telegram authorization failed'}));
          }
          res.writeHead(200,{...baseHeaders,'Content-Type':'application/json; charset=utf-8','Set-Cookie':identityCookie(user)});
          return res.end(JSON.stringify({name:[user.first_name,user.last_name].filter(Boolean).join(' ')||user.username||'Зритель'}));
        }
        const user = input && input.user;
        const hash = String(input && input.hash || '');
        const check = user && Object.entries(user).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
        const secret = botToken ? crypto.createHash('sha256').update(botToken).digest() : null;
        const expected = secret && check ? crypto.createHmac('sha256', secret).update(check).digest('hex') : '';
        const age = user && Number(user.auth_date) ? Date.now() / 1000 - Number(user.auth_date) : Infinity;
        const valid = /^[a-f0-9]{64}$/.test(hash) && expected && Number.isSafeInteger(Number(user.id)) &&
          Number(user.id) > 0 && crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(expected));
        if (!valid || age < -60 || age > 86400) {
          res.writeHead(401, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: 'Telegram authorization failed' }));
        }
        res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie':identityCookie(user) });
        res.end(JSON.stringify({ name: [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Зритель' }));
      }).catch(() => res.end(JSON.stringify({ error: 'Invalid authorization request' })));
      return;
    }

    if (!sub) {
      fs.readFile(PAGE_FILE, (err, html) => {
        if (err) {
          res.writeHead(500, baseHeaders);
          return res.end('Scoreboard page missing');
        }
        res.writeHead(200, { ...baseHeaders, 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html.toString()
          .replaceAll('__TELEGRAM_BOT_USERNAME__', botUsername || 'strcpokerbot')
          .replaceAll('href="../css/', 'href="' + ASSET_PREFIX + 'css/')
          .replaceAll('src="../js/', 'src="' + ASSET_PREFIX + 'js/'));
      });
      return;
    }

    if (sub === '/state') {
      res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(payload(key));
    }

    // /stream
    res.writeHead(200, {
      ...baseHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    send(res, payload(key));
    if (!clients.has(key)) clients.set(key, new Set());
    clients.get(key).add(res);
    for (const message of chatHistory.get(key) || []) sendEvent(res, 'chat', message);
    broadcast(key);
    req.on('close', () => {
      const set = clients.get(key);
      if (!set) return;
      set.delete(res);
      if (set.size) broadcast(key);
      if (!set.size) clients.delete(key);
    });
  });

  server.on('error', err => console.error('Scoreboard server error:', err.message));
  server.listen(port, host, () => console.log(`Scoreboard listening on http://${host}:${port}`));
  return server;
}

module.exports = { miniAppUser, startScoreboardServer };
