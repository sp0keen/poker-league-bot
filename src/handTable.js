'use strict';
const crypto = require('node:crypto');
const handEngine = require('./handEngine');
const { activeDenomsAtLevel } = require('./chipStructure');

const sum = (a) => a.reduce((x, y) => x + y, 0);
const total = (s) => s.chipStack * (Object.keys(s.players).length + sum(Object.values(s.rebuys)));
const currentLevel = (s) => s.structure.levels[s.blindLevel || 0];
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const MAX_SEATS = 10;
const active = (s) => Object.keys(s.players).filter((id) => !s.busted.includes(id));
const waiting = (s) => (s.hostWaiting || []).filter(id => active(s).includes(id));
const playing = (s) => active(s).filter(id => !waiting(s).includes(id));
const waitForBB = (s, id) => {
  if (s.handHistory?.length) s.hostWaiting = [...new Set([...waiting(s), id])];
};
function stackSnapshot(s) {
  if (s.tracker) return s.tracker.stacks;
  if (s.busted.length || Object.values(s.rebuys).some(Boolean) || s.handHistory?.length ||
      s.log.some(e => e.type === 'BUST' || e.type === 'REBUY')) return null;
  return Object.fromEntries(Object.keys(s.players).map(id => [id, s.chipStack]));
}
const STACK_UNAVAILABLE = 'Пульт нужно начать до первой раздачи: точные стеки старого ручного турнира неизвестны.';
// A player returning in the break after their actual elimination is dealt
// into the next hand. Other returning players enter at their physical BB.
function reentryMode(s, id) {
  if(s.tracker?.hand)return 'bb';
  const last = s.handHistory?.at(-1);
  if (!s.tracker || !last) return 'immediate';
  const bust = s.log.findLast(e => e.type === 'BUST' && e.id === id);
  return bust?.handNo === last.hand.n ? 'immediate' : 'bb';
}
function reentryOptions(s, context) {
  const policy = context?.getReentryPolicy?.(s) || {available:false,max:0,reason:'Re-entry недоступен'};
  const reason = isPaused(s) ? 'Игра на паузе' : s.tracker?.hand&&!liveSeatOpen(s) ? 'Сначала закрой раздачу' :
    !policy.available ? policy.reason || 'Re-entry сейчас недоступен' : null;
  const max = policy.max || 0;
  return { max, reason, candidates: reason ? [] : s.busted.filter(id => (s.rebuys[id] || 0) < max)
    .map(id => ({id, used:s.rebuys[id] || 0, entryMode:reentryMode(s,id)})) };
}
function reenter(s, id, context, expectedEntryMode) {
  const options = reentryOptions(s, context);
  check(!options.reason, options.reason);
  check(Object.hasOwn(s.players, id), 'Игрок не найден');
  check(s.busted.includes(id), 'Игрок не выбыл — re-entry не нужен');
  const candidate=options.candidates.find(p => p.id === id);
  check(candidate, 'Лимит re-entry исчерпан');
  const {entryMode}=candidate;
  check(expectedEntryMode===undefined || expectedEntryMode===entryMode, 'Условия входа изменились. Обнови список re-entry.');
  if (s.tracker) check(s.tracker.stacks[id] === 0, 'У игрока остались фишки');
  const bustedIndex = s.busted.indexOf(id);
  s.busted.splice(bustedIndex, 1);
  s.rebuys[id] = (s.rebuys[id] || 0) + 1;
  const event = { type:'REBUY', id, bustedIndex, entryMode, at:new Date().toISOString() };
  if (entryMode==='immediate' && s.tracker) event.previousDealer=s.tracker.dealer;
  if(s.tracker?.hand) {
    // Register the new stack without changing the immutable hand in progress.
    event.duringHand=s.tracker.hand.n;
    s.tracker.stacks[id]=s.chipStack;
    waitForBB(s,id);
  } else rosterChange(s,event);
  s.log.push(event);
  // Returning immediately may change a heads-up table into a multi-way table.
  // Keep the BB rotating from its previous physical seat as the lineup changes.
  if (entryMode==='immediate' && s.tracker) {
    const plan=waitingPlan(s,physicalSeats(s),true);
    if(plan) s.tracker.dealer=s.hostDealer=plan.dealer;
  }
  return event;
}
// BB advances from the previous BB's physical seat, including after eliminations.
function waitingPlan(s, seats, includeImmediate = false) {
  const pending = waiting(s), last = s.handHistory?.at(-1);
  if (!last || (!pending.length && !includeImmediate && !s.tracker?.autoButton)) return null;
  const old = last.seats || Array.from({length:MAX_SEATS}, (_,i)=>last.order[i] || null);
  const prev = handEngine(last.hand).replay(last.hand);
  const anchor = old.indexOf(last.order[prev.bb]);
  const regular = playing(s), alive = active(s);
  let bb;
  for (let d=1;d<=MAX_SEATS;d++) {
    const id = seats[(anchor+d+MAX_SEATS)%MAX_SEATS];
    if (alive.includes(id) && (regular.length >= 2 || pending.includes(id))) { bb=id; break; }
  }
  const admitted = pending.includes(bb) ? bb : null;
  const participants = regular.concat(admitted ? [admitted] : []);
  if (!bb || participants.length < 2) return null;
  if (participants.length === 2) {
    return { bb, dealer: participants.find(id => id !== bb), admitted };
  }
  // The old BB becomes SB. The old SB becomes the button, even on a vacant seat.
  const buttonSeat = prev.sb == null ? last.hand.smallSeat : old.indexOf(last.order[prev.sb]);
  const smallSeat = anchor;
  const deadSB = !participants.includes(seats[smallSeat]);
  const deadButton = !participants.includes(seats[buttonSeat]);
  const dealer = deadButton ? participants.find(id => id !== bb) : seats[buttonSeat];
  return { bb, dealer, admitted, deadSB, deadButton, buttonSeat, smallSeat };
}
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');

// A new link invalidates all previous controllers, independently of the spectator URL.
function issueLink(s) {
  const token = crypto.randomBytes(32).toString('hex');
  s.hostDigest = digest(token);
  return token;
}
function authorized(s, token) {
  return (
    !!s.hostDigest &&
    typeof token === 'string' &&
    /^[a-f0-9]{64}$/.test(token) &&
    crypto.timingSafeEqual(Buffer.from(s.hostDigest), Buffer.from(digest(token)))
  );
}
function revision(s) {
  return digest(JSON.stringify([s.handVersion, s.players, s.busted, s.rebuys, s.hostSeats, s.hostDealer, s.hostWaiting, s.blindLevel, s.knockouts, s.log, s.timer?.pausedRemainingMs, s.timer?.pauseStartedAt]));
}
// A running hand freezes its own blind level. A timer tick cannot invalidate
// an otherwise current move, but changes to the hand, roster or pause can.
function movesRevision(s) {
  return digest(JSON.stringify([s.tracker?.hand, s.players, s.busted, s.rebuys,
    s.hostSeats, s.timer?.pausedRemainingMs, s.timer?.pauseStartedAt]));
}
function isPaused(s) {
  return !s.timer?.seating && s.timer?.pausedRemainingMs != null;
}
// Both Telegram and the authenticated host panel operate on the same persisted timer.
function setPaused(s, paused, now = Date.now()) {
  check(s.timer, 'Таймер турнира недоступен');
  if (paused === isPaused(s)) return false;
  if (paused) {
    s.timer.pausedRemainingMs = Math.max(0, s.timer.levelEndsAt - now);
    s.timer.pauseStartedAt = now;
  } else {
    s.timer.levelEndsAt = now + s.timer.pausedRemainingMs;
    const h = s.tracker?.hand;
    if (h && Number.isFinite(s.timer.pauseStartedAt)) h.at += Math.max(0, now - s.timer.pauseStartedAt);
    s.timer.pausedRemainingMs = null;
    delete s.timer.pauseStartedAt;
  }
  return true;
}
function check(condition, message = 'Некорректное действие') {
  if (!condition) throw Error(message);
}
// Physical seats are stable through reloads, joins and hand transitions. Older states
// had only a compact order; retain that clockwise ordering when migrating lazily.
function physicalSeats(s) {
  const all = Object.keys(s.players);
  const preferred = s.hostSeats || s.tracker?.order || all;
  const seen = new Set();
  const seats = Array.from({ length: MAX_SEATS }, (_, i) => {
    const id = preferred[i];
    if (all.includes(id) && !seen.has(id)) { seen.add(id); return id; }
    return null;
  });
  for (const id of all) if (!seen.has(id)) seats[seats.indexOf(null)] = id;
  return seats;
}
function checkedSeats(s, seats) {
  check(Array.isArray(seats) && seats.length === MAX_SEATS, 'Нужно указать все 10 мест');
  const occupied = seats.filter((id) => id !== null);
  const all = Object.keys(s.players);
  check(occupied.length === all.length && new Set(occupied).size === all.length &&
    occupied.every((id) => all.includes(id)), 'Состав стола изменился');
  return occupied;
}
function saveSeats(s, seats, dealer, manualButton = false) {
  check(!s.tracker?.hand, 'Рассадка меняется между раздачами');
  const order = checkedSeats(s, seats);
  check(playing(s).includes(dealer), 'Выбери дилера из играющих участников');
  s.hostSeats = seats.slice();
  s.hostDealer = dealer;
  if (s.tracker) {
    if (manualButton || dealer !== s.tracker.dealer) s.tracker.autoButton = false;
    s.tracker.order = order;
    s.tracker.dealer = dealer;
  }
}
function liveSeatOpen(s) {
  const h=s.tracker?.hand;
  return !!h && !isPaused(s) && handEngine(h).replay(h).stage==='play';
}
function reservedSeats(h) {
  return [h?.deadButton?h.buttonSeat:null,h?.deadSB?h.smallSeat:null].filter(Number.isInteger);
}
function seatMoveTargets(s,id) {
  if (!liveSeatOpen(s) || s.busted.includes(id)) return [];
  const seats=physicalSeats(s),from=seats.indexOf(id),reserved=reservedSeats(s.tracker.hand),out=[];
  if (from<0) return out;
  for(const direction of [-1,1]) for(let d=1;d<MAX_SEATS;d++){
    const i=(from+direction*d+MAX_SEATS)%MAX_SEATS;
    if(seats[i] || reserved.includes(i)) break;
    if(!out.includes(i)) out.push(i);
  }
  return out;
}
function moveSeat(s,input) {
  check(Number.isInteger(input.to) && seatMoveTargets(s,input.id).includes(input.to),
    'Можно пересесть только в свободное место без смены очереди');
  const seats=physicalSeats(s),from=seats.indexOf(input.id);
  seats[from]=null;seats[input.to]=input.id;s.hostSeats=seats;
  s.log.push({type:'SEAT_MOVE',id:input.id,from,to:input.to,at:new Date().toISOString()});
}
function joinNext(s,input,context) {
  check(liveSeatOpen(s));
  const seats=physicalSeats(s),i=input.seat-1;
  check(Number.isInteger(i) && i>=0 && i<MAX_SEATS && !seats[i] && !reservedSeats(s.tracker.hand).includes(i));
  check(context?.getAvailablePlayers && context?.ensurePlayerStack);
  const player=context.getAvailablePlayers().find(p=>String(p.telegram_id)===input.id);
  check(player&&!Object.hasOwn(s.players,input.id));
  context.ensurePlayerStack(s);
  const id=String(player.telegram_id);
  s.players[id]=player.display_name;s.rebuys[id]=0;s.knockouts[id]=0;
  s.tracker.stacks[id]=s.chipStack;
  s.hostWaiting=[...new Set([...waiting(s),id])];
  seats[i]=id;s.hostSeats=seats;
  s.log.push({type:'JOIN',id,duringHand:s.tracker.hand.n,at:new Date().toISOString()});
}
function join(s, input, context) {
  check(!s.tracker?.hand, 'Состав меняется между раздачами');
  check(Object.keys(s.players).length < MAX_SEATS, 'Все 10 мест заняты');
  check(context?.getAvailablePlayers && context?.ensurePlayerStack, 'Добавление игроков недоступно');
  const seats = input.seats || physicalSeats(s);
  checkedSeats(s, seats);
  const seat = input.seat;
  check(Number.isInteger(seat) && seat >= 1 && seat <= MAX_SEATS && seats[seat - 1] === null, 'Выбери свободное место');
  const player = context.getAvailablePlayers().find((p) => String(p.telegram_id) === input.id);
  check(player && !Object.hasOwn(s.players, input.id), 'Игрок недоступен или уже участвует в турнире');
  const dealer = input.dealer || [s.tracker?.dealer,s.hostDealer].find(id => playing(s).includes(id)) || playing(s)[0];
  check(playing(s).includes(dealer), 'Выбери дилера из играющих участников');
  context.ensurePlayerStack(s);
  const id = String(player.telegram_id);
  s.players[id] = player.display_name;
  s.rebuys[id] = 0;
  s.knockouts[id] = 0;
  s.log.push({ type: 'JOIN', id, at: new Date().toISOString() });
  if (s.tracker) s.tracker.stacks[id] = s.chipStack;
  waitForBB(s, id);
  const next = seats.slice();
  next[seat - 1] = id;
  saveSeats(s, next, dealer);
}
// Returns a separate view for the public scoreboard. No host key or draft actions.
function handView(s) {
  const t = s.tracker;
  if (!t) return null;
  const h = t.hand;
  if (!h) return { stage: 'between', breakReason:s.hostBreak?.reason||null, stack: t.stacks, put: {}, pot: 0, n: s.handHistory?.length || 0, waiting: waiting(s) };
  const e = handEngine(h),
    g = e.replay(h);
  const map = (values) => Object.fromEntries(t.order.map((id, i) => [id, values[i]]));
  const pendingStacks=Object.fromEntries(waiting(s).filter(id=>!g.seated.includes(t.order.indexOf(id))).map(id=>[id,t.stacks[id]]));
  return {
    n: h.n,
    stage: g.stage,
    street: g.street,
    actor: t.order[g.actor] || null,
    stack: {...t.stacks, ...map(g.stack), ...pendingStacks},
    put: map(g.put),
    pot: e.pot(g),
    ante: g.ante,
    bb: t.order[g.bb],
    level: h.level, waiting: waiting(s)
  };
}
// Shared tournament events, used by both Telegram and the web controller.
function nextLevel(s, now = Date.now()) {
  const levels = s.structure?.levels || [], idx = s.blindLevel || 0;
  check(idx + 1 < levels.length, 'Следующего уровня нет');
  const prevRemainingMs = s.timer ? Math.max(0, s.timer.pausedRemainingMs ?? s.timer.levelEndsAt - now) : null;
  const lv = levels[idx + 1];
  s.blindLevel = idx + 1;
  if (s.timer) setLevelRemaining(s, lv.minutes * 60000, now);
  s.log.push({type:'LEVEL', sb:lv.sb, bb:lv.bb, ante:lv.ante, prevRemainingMs, at:new Date(now).toISOString()});
  return lv;
}
function setLevelRemaining(s, ms, now = Date.now()) {
  if (s.timer.seating || isPaused(s)) s.timer.pausedRemainingMs = ms;
  else s.timer.levelEndsAt = now + ms;
}
function canUndoEvent(s) {
  const e = s.log.at(-1), t = s.tracker;
  if (!e) return false;
  if (e.type === 'LEVEL') return (s.blindLevel || 0) > 0;
  if (e.type === 'KO_EDIT') return s.log[e.index]?.type === 'BUST';
  if (e.type === 'SEAT_MOVE') {const seats=physicalSeats(s);return seats[e.to]===e.id && seats[e.from]===null;}
  if (e.type === 'JOIN' && e.duringHand && t?.hand && !t.order.includes(e.id)) return Object.hasOwn(s.players,e.id);
  if(e.type==='REBUY'&&e.duringHand===t?.hand?.n&&t?.hand&&waiting(s).includes(e.id))return Number(s.rebuys[e.id])>0;
  if (e.handNo) return false; // a settled hand is unwound as a unit, not by changing one stack
  if (!['JOIN','REBUY','BUST'].includes(e.type)) return false;
  if (!t) return true;
  const latest = s.handHistory?.at(-1);
  return !t.hand?.moves.length && (!latest || s.log.length > latest.logIndex);
}
function undoEvent(s, now = Date.now(), context) {
  check(canUndoEvent(s), 'Сначала отмени более поздние действия или раздачу');
  const e = s.log.pop();
  const liveJoin=e.type==='JOIN' && e.duringHand && s.tracker?.hand && !s.tracker.order.includes(e.id);
  const liveReentry=e.type==='REBUY'&&s.tracker?.hand&&e.duringHand===s.tracker.hand.n&&waiting(s).includes(e.id);
  // The next hand may have been opened but not played. Remove its forced bets
  // before changing the roster; the immutable pre-hand stacks are still intact.
  if (!['LEVEL','KO_EDIT','SEAT_MOVE'].includes(e.type) && !liveJoin && !liveReentry && s.tracker?.hand) {
    if (s.tracker.hand.waitingBefore) s.hostWaiting = s.tracker.hand.waitingBefore.slice();
    s.tracker.hand = null;
    s.hostBreak = null;
  }
  if (liveJoin) {
    s.hostWaiting=waiting(s).filter(id=>id!==e.id);
    delete s.tracker.stacks[e.id];
    s.hostSeats=physicalSeats(s).map(id=>id===e.id?null:id);
  } else if(liveReentry){
    s.hostWaiting=waiting(s).filter(id=>id!==e.id);
    s.tracker.stacks[e.id]=0;
  } else rosterChange(s,e,true);
  if (e.type==='SEAT_MOVE') {
    const seats=physicalSeats(s);seats[e.to]=null;seats[e.from]=e.id;s.hostSeats=seats;
    if(s.tracker&&!s.tracker.hand) s.tracker.order=seats.filter(Boolean);
  } else if (e.type === 'REBUY') {
    s.busted.splice(e.bustedIndex, 0, e.id); s.rebuys[e.id]--;
  } else if (e.type === 'BUST') {
    s.busted = s.busted.filter(id=>id!==e.id);
    if (e.by) s.knockouts[e.by]--;
  } else if (e.type === 'JOIN') {
    delete s.players[e.id];delete s.rebuys[e.id];delete s.knockouts[e.id];
  } else if (e.type === 'KO_EDIT') {
    const bust=s.log[e.index];
    if(bust.by) s.knockouts[bust.by]--;
    bust.by=e.previousBy;
    if(bust.by) s.knockouts[bust.by]=(s.knockouts[bust.by]||0)+1;
  } else if (e.type === 'LEVEL') {
    s.blindLevel = Math.max(0,(s.blindLevel || 0)-1);
    if (s.timer) setLevelRemaining(s,e.prevRemainingMs>0?e.prevRemainingMs:currentLevel(s).minutes*60000,now);
  }
  if (['JOIN','REBUY'].includes(e.type) && s.tracker && !s.tracker.hand) {
    const last=s.handHistory?.at(-1),eliminated=last?s.log.filter(x=>x.type==='BUST'&&x.handNo===last.hand.n&&s.busted.includes(x.id)).map(x=>x.id):[];
    const eligible=reentryOptions(s,context).candidates.filter(p=>p.entryMode==='immediate' && eliminated.includes(p.id)).map(p=>p.id);
    s.hostBreak=eligible.length?{reason:'reentry',eliminated,eligible}:active(s).length<2?{reason:'finished',eliminated,eligible:[]}:null;
  }
  return e;
}
function knockoutCandidates(s, event) {
  if (event.type !== 'BUST') return [];
  if (!event.handNo) {
    // Legacy manual event: no pot record. Recover who was still at the table then.
    const index=s.log.indexOf(event), out=new Set();
    const laterJoins=new Set(s.log.slice(index+1).filter(e=>e.type==='JOIN').map(e=>e.id));
    for(const e of s.log.slice(0,index)){if(e.type==='BUST')out.add(e.id);else if(e.type==='REBUY')out.delete(e.id);}
    return Object.keys(s.players).filter(id=>id!==event.id&&!out.has(id)&&!laterJoins.has(id));
  }
  const last = s.handHistory?.find(h=>h.hand.n===event.handNo);
  if (!last) return [];
  const g = handEngine(last.hand).replay(last.hand);
  return last.order.filter((id,i)=>id!==event.id && g.stack[i]>0 && g.win[i]>0);
}
function correctKO(s, input) {
  check(Number.isSafeInteger(input.index), 'Событие не найдено');
  const e=s.log[input.index];
  check(e?.type==='BUST','Событие не найдено');
  check(input.by===null || knockoutCandidates(s,e).includes(input.by),'Этот игрок не получал банк раздачи');
  if ((e.by??null)===input.by) return;
  const previousBy=e.by??null;
  if (e.by) s.knockouts[e.by]--;
  e.by=input.by;
  if (e.by) s.knockouts[e.by]=(s.knockouts[e.by]||0)+1;
  s.log.push({type:'KO_EDIT',index:input.index,id:e.id,by:e.by,previousBy,at:new Date().toISOString()});
}
function hostView(s, availablePlayers = [], context) {
  const t = s.tracker;
  const seats = physicalSeats(s);
  const ids = t?.order || seats.filter(Boolean);
  const plan = !t?.hand ? waitingPlan(s, seats) : null;
  return {
    revision: revision(s),
    movesRevision: movesRevision(s),
    order: ids,
    seats,
    candidates: availablePlayers.filter(p=>!Object.hasOwn(s.players,String(p.telegram_id))).map(p=>({id:String(p.telegram_id),name:p.display_name})),
    liveSeatOpen: liveSeatOpen(s),
    reservedSeats: reservedSeats(t?.hand),
    seatMoveTargets: liveSeatOpen(s)?Object.fromEntries(seats.filter(Boolean).map(id=>[id,seatMoveTargets(s,id)])):{},
    players: s.players,
    busted: s.busted,
    chipStack: s.chipStack,
    total: total(s),
    level: currentLevel(s),
    timer: s.timer ? {
      levelEndsAt: s.timer.levelEndsAt,
      seating: s.timer.seating,
      pausedRemainingMs: s.timer.pausedRemainingMs ?? null,
      pauseStartedAt: s.timer.pauseStartedAt ?? null,
      lastLevel: (s.blindLevel || 0) >= s.structure.levels.length - 1
    } : null,
    tracked: !!t,
    hand: t?.hand || null,
    stacks: stackSnapshot(s) || {},
    stackError: stackSnapshot(s) ? null : STACK_UNAVAILABLE,
    waiting: waiting(s),
    nextBB: plan?.bb || null,
    deadButtonSeat: plan?.deadButton ? plan.buttonSeat : null,
    deadSBSeat: plan?.deadSB ? plan.smallSeat : null,
    dealer: plan?.dealer || [t?.dealer, s.hostDealer].find(id => playing(s).includes(id)) || playing(s)[0],
    reentry: reentryOptions(s, context),
    roundBreak: s.hostBreak || null,
    stats: s.handStats || {},
    count: s.handHistory?.length || 0,
    gameNo: s.gameNo,
    denoms: t?.hand?.denoms || [],
    canRewind: canRewind(s),
    canUndoLast: canUndoLast(s),
    canUndoWhilePaused: isPaused(s) && canUndoLast(s),
    undoLastKind: undoLastKind(s),
    canUndoEvent: canUndoEvent(s) || (!!s.log.at(-1)?.handNo && canRewind(s)),
    canUndoLevel: s.log.at(-1)?.type === 'LEVEL' && canUndoEvent(s),
    rebuys: s.rebuys, knockouts: s.knockouts,
    log: s.log.map((e,index)=>({...e,index,eligible:knockoutCandidates(s,e)})),
    blindLevel: s.blindLevel || 0,
    levels: s.structure.levels,
    ...(context?.getTournamentView?.(s) || {})
  };
}
function deal(s) {
  const t = s.tracker,
    { sb, bb, ante = 0 } = currentLevel(s);
  check([sb, bb, ante, s.chipStack].every(Number.isSafeInteger), 'Пульт поддерживает целые номиналы фишек');
  const start = t.order.map((id) => t.stacks[id]);
  const denoms = activeDenomsAtLevel(s.structure.denoms || [{ value: 1 }], s.structure.levels, s.blindLevel || 0)
    .map((d) => d.effectiveValue)
    .sort((a, b) => a - b);
  check(denoms.every(Number.isSafeInteger), 'Пульт поддерживает целые номиналы фишек');
  check(sum(start) === total(s) && active(s).length >= 2, 'Проверь стеки и состав игроков');
  const unit = [sb, bb, ante, ...denoms, ...start].reduce(gcd);
  const pending = waiting(s);
  const plan = waitingPlan(s, physicalSeats(s));
  if (pending.length) check(plan, 'Недостаточно игроков, ожидающих большой блайнд');
  const dealer = plan?.dealer || t.dealer;
  const sitOut = pending.filter(id => id !== plan?.admitted).map(id=>t.order.indexOf(id));
  const seats = physicalSeats(s);
  const d = plan?.deadButton
    ? seats.slice(0, plan.buttonSeat + 1).filter(Boolean).length - 1
    : t.order.indexOf(dealer);
  check(plan?.deadButton || (start[d] > 0 && !sitOut.includes(d)), 'Выбери дилера из играющих участников');
  t.hand = {
    n: (s.handHistory?.length || 0) + 1,
    d,
    ...(plan?.deadButton ? { deadButton: true, buttonSeat: plan.buttonSeat } : {}),
    ...(plan?.deadSB ? { deadSB: true, smallSeat: plan.smallSeat } : {}),
    start,
    unit,
    denoms,
    level: { sb, bb, ante },
    shortBBAllIn: true,
    moves: [],
    moveLogIndices: [],
    ...(pending.length ? {sitOut, waitingBefore:pending, waitingAfter:pending.filter(id=>id!==plan?.admitted)} : {}),
    at: Date.now()
  };
  const opening = handEngine(t.hand).replay(t.hand);
  check(!plan || t.order[opening.bb] === plan.bb, 'Проверь рассадку и большой блайнд');
  t.dealer = s.hostDealer = dealer;
  if (pending.length) s.hostWaiting = t.hand.waitingAfter;
  if (s.timer?.seating) {
    const start = s.timer.playStartedAt ?? Date.parse(s.date);
    const stopped = s.timer.pauseStartedAt ?? start;
    s.timer.playStartedAt = s.timer.pauseStartedAt ? start + t.hand.at - stopped : t.hand.at;
    delete s.timer.seating;
    setPaused(s, false, t.hand.at);
  }
  s.hostBreak = null;
}
function setup(s, { order, stacks, dealer, seats, manualButton }) {
  const all = Object.keys(s.players);
  check(
    !s.tracker?.hand && Array.isArray(order) && order.length === all.length && all.every((id) => order.includes(id)),
    'Состав стола изменился'
  );
  if (seats !== undefined) {
    check(checkedSeats(s, seats).join() === order.join(), 'Порядок мест не совпадает');
  } else {
    const existing = physicalSeats(s);
    seats = existing.filter(Boolean).join() === order.join()
      ? existing : Array.from({ length: MAX_SEATS }, (_, i) => order[i] || null);
  }
  check(playing(s).includes(dealer), 'Выбери дилера из играющих участников');
  const snapshot = stackSnapshot(s);
  check(snapshot, STACK_UNAVAILABLE);
  if (stacks !== undefined) check(stacks && typeof stacks === 'object' &&
    Object.keys(stacks).length === order.length && order.every(id=>stacks[id]===snapshot[id]),
    'Стеки вычисляются автоматически. Изменять их нельзя.');
  const values = order.map((id) => snapshot[id]);
  check(
    values.every((n, i) => Number.isSafeInteger(n) && (s.busted.includes(order[i]) ? n === 0 : n > 0)) &&
      sum(values) === total(s),
    'Сумма стеков не совпадает с количеством выданных фишек'
  );
  s.hostSeats = seats.slice();
  s.hostDealer = dealer;
  const autoButton = !manualButton && s.tracker?.autoButton && dealer === waitingPlan(s, seats)?.dealer;
  s.tracker = { dealer, order, autoButton, stacks: Object.fromEntries(order.map((id) => [id, snapshot[id]])), floor: s.log.length };
  deal(s);
}
function changeStats(s, order, g, sign) {
  s.handStats ??= {};
  order.forEach((id, i) => {
    const old = s.handStats[id] || [];
    s.handStats[id] = g.stat[i].map((x, k) => (old[k] || 0) + sign * x);
  });
}
function finish(s, by, again) {
  const t = s.tracker,
    h = t.hand,
    e = handEngine(h),
    g = e.replay(h);
  check(g.stage === 'done', 'Раздача ещё не закончена');
  const eliminated = g.seated.filter((i) => !g.stack[i]).sort((a, b) => h.start[a] - h.start[b]);
  const alive = g.seated.filter((i) => g.stack[i] > 0);
  check(!again || !eliminated.length, 'Подтверди вылеты перед новой раздачей');
  const at = new Date().toISOString();
  const busts = eliminated.map((i) => {
    const killer = by?.[i];
    check(
      killer === null || (Number.isInteger(killer) && alive.includes(killer) && g.win[killer] > 0),
      'Укажи нокаут или выбери «Без KO»'
    );
    return { type: 'BUST', id: t.order[i], by: killer === null ? null : t.order[killer], at, handNo: h.n };
  });
  (s.handHistory ??= []).push({ order: t.order.slice(), seats: physicalSeats(s), hand: h, at, logIndex: s.log.length });
  changeStats(s, t.order, g, 1);
  for (const entry of busts) {
    s.busted.push(entry.id);
    if (entry.by) s.knockouts[entry.by]++;
    s.log.push(entry);
  }
  t.order.forEach((id, i) => {
    if(!g.seated.includes(i)&&waiting(s).includes(id))return;
    t.stacks[id] = g.stack[i];
  });
  // Heads up the button is the small blind. Advance the BB first, even after a knockout.
  t.autoButton = true;
  t.dealer = waitingPlan(s, physicalSeats(s))?.dealer || t.order[alive[0]];
  s.hostDealer = t.dealer;
  t.hand = null;
  // Physical shifts can rotate the array's index zero without changing clockwise order.
  // Pending guests only join this order after the old immutable hand is settled.
  t.order = physicalSeats(s).filter(Boolean);
  t.floor = s.log.length;
  if (again) deal(s);
  return busts.length;
}
// The last contested pot containing the eliminated player's chips determines
// an unambiguous KO. A split pot is recorded as no KO rather than guessing.
function automaticKOs(g) {
  return Object.fromEntries(g.seated.filter(i => !g.stack[i]).map(i => {
    const part = g.parts.findLast(p=>p.members.includes(i));
    const winners = part?.winners || [];
    return [i, winners.length === 1 && g.stack[winners[0]] > 0 ? winners[0] : null];
  }));
}
// An automatic transition is atomic: settle the current hand, check the latest
// re-entry policy, and either open the next hand or persist the reason to stop.
function advanceHand(s, context, hold = false, by) {
  const next = structuredClone(s);
  const t = next.tracker, h = t?.hand;
  check(h, 'Нет активной раздачи');
  const g = handEngine(h).replay(h);
  check(g.stage === 'done', 'Раздача ещё не закончена');
  const eliminated = g.seated.filter(i => !g.stack[i]).map(i=>t.order[i]);
  const count = finish(next, by ?? automaticKOs(g), false);
  const eligible = reentryOptions(next,context).candidates.filter(p=>p.entryMode==='immediate' && eliminated.includes(p.id)).map(p=>p.id);
  if (eligible.length) next.hostBreak = {reason:'reentry',eliminated,eligible};
  else if (active(next).length < 2) next.hostBreak = {reason:'finished',eliminated,eligible:[]};
  else if (hold) {
    next.hostBreak = {reason:'seating',eliminated,eligible:[]};
    if (next.timer) {
      setPaused(next, true);
      next.timer.seating = true;
    }
  }
  else deal(next);
  Object.assign(s,next);
  return count;
}
function canRewind(s) {
  const last = s.handHistory?.at(-1);
  return !!(
    last &&
    s.tracker &&
    !s.tracker.hand?.moves.length &&
    last.order.every(id=>Object.hasOwn(s.players,id)) &&
    Object.keys(s.players).filter(id=>!last.order.includes(id)).every(id=>last.seats?.includes(id) &&
      s.log.slice(0,last.logIndex).some(e=>e.type==='JOIN' && e.id===id && e.duringHand===last.hand.n)) &&
    s.log.slice(last.logIndex).every((e) => e.type === 'LEVEL' || e.handNo === last.hand.n)
  );
}
function rewind(s) {
  check(canRewind(s), 'Состав уже изменился');
  const { order, seats, hand, logIndex } = s.handHistory.pop();
  const extra=Object.keys(s.players).filter(id=>!order.includes(id));
  const extraStacks=Object.fromEntries(extra.map(id=>[id,s.tracker.stacks[id]]));
  changeStats(s, order, handEngine(hand).replay(hand), -1);
  s.log = s.log.filter((e, i) => {
    if (i < logIndex || e.handNo !== hand.n) return true;
    s.busted = s.busted.filter((id) => id !== e.id);
    if (e.by) s.knockouts[e.by]--;
    return false;
  });
  s.hostSeats = seats || Array.from({ length: MAX_SEATS }, (_, i) => order[i] || null);
  s.hostDealer = hand.deadButton ? order.find((id, i) => hand.start[i] && !hand.sitOut?.includes(i)) : order[hand.d];
  s.hostBreak = null;
  const returning=s.log.filter(e=>e.type==='REBUY'&&e.duringHand===hand.n&&!s.busted.includes(e.id)).map(e=>e.id);
  if (hand.waitingBefore || extra.length || returning.length) s.hostWaiting = [...new Set([...(hand.waitingAfter||[]),...extra,...returning])];
  s.tracker = {
    order,
    hand,
    stacks: {...Object.fromEntries(order.map((id, i) => [id, hand.start[i]])),...extraStacks,...Object.fromEntries(returning.map(id=>[id,s.chipStack]))},
    dealer: s.hostDealer,
    floor: logIndex
  };
}
// Undo the latest player action or, between hands, the latest roster event.
// Reopening a settled hand and removing its final move is one transaction;
// never leave a completed hand eligible for the automatic advance timer.
// Each move records how many tournament events existed at that point. This
// orders level changes (including while a hand is frozen at its original
// blinds) against moves, even after undoing a later move or reloading.
function moveLogIndex(s,h,i) {
  const idx=h.moveLogIndices?.[i];
  if (Number.isSafeInteger(idx) && idx>=0) return idx;
  // Legacy hands have only their turn timestamp; preserve compatibility.
  let n=s.log.length;
  while(n && Date.parse(s.log[n-1].at)>h.at) n--;
  return n;
}
function undoLastKind(s) {
  const h=s.tracker?.hand, last=s.handHistory?.at(-1)?.hand;
  if (canUndoEvent(s)) {
    const event=s.log.at(-1), kind=event.type==='LEVEL'?'level':'event';
    const relevant=h?.moves.length?h:(canRewind(s)&&last?.moves.length?last:null);
    if (!relevant || moveLogIndex(s,relevant,relevant.moves.length-1)<s.log.length) return kind;
  }
  return h?.moves.length?'move':canRewind(s)?'rewind':canUndoEvent(s)?(s.log.at(-1).type==='LEVEL'?'level':'event'):null;
}
function canUndoLast(s) { return !!undoLastKind(s); }
function undoLast(s, context) {
  const kind=undoLastKind(s);
  check(kind);
  const next=structuredClone(s);
  if (kind==='level'||kind==='event') {
    undoEvent(next, Date.now(), context);
    Object.assign(s,next);
    return;
  }
  if (kind==='rewind') {
    rewind(next);
    if (next.timer?.seating) {
      delete next.timer.seating;
      setPaused(next, false);
    }
  }
  const h=next.tracker.hand;
  h.moves=h.moves.slice(0,-1);
  if (h.moveLogIndices) h.moveLogIndices=h.moveLogIndices.slice(0,-1);
  handEngine(h).replay(h);
  h.at=isPaused(next) && Number.isFinite(next.timer.pauseStartedAt) ? next.timer.pauseStartedAt : Date.now();
  Object.assign(s,next);
}
// Called synchronously on the latest state read after the HTTP body. Only setState persists a valid command.
function update(s, input, context) {
  const t = s.tracker;
  let busts = 0;
  check(!isPaused(s) || (['pause', 'resume', 'level', 'undo-level', 'ko'].includes(input.type) || (input.type==='undo-last' && canUndoLast(s))), 'Игра на паузе. Сначала продолжи игру.');
  switch (input.type) {
    case 'pause':
    case 'resume':
      check(!s.timer?.seating, 'Таймер запустится после рассадки');
      setPaused(s, input.type === 'pause');
      break;
    case 'level':
      nextLevel(s);
      break;
    case 'undo-level':
      check(s.log.at(-1)?.type === 'LEVEL', 'Последнее событие не смена уровня');
      undoEvent(s,Date.now(),context);
      break;
    case 'undo-last':
      undoLast(s, context);
      break;
    case 'undo-event':
      if (s.log.at(-1)?.handNo && canRewind(s)) rewind(s);
      else undoEvent(s,Date.now(),context);
      break;
    case 'ko':
      correctKO(s,input);
      break;
    case 'seating':
      saveSeats(s, input.seats, input.dealer, input.manualButton);
      break;
    case 'join':
      join(s, input, context);
      break;
    case 'join-next':
      joinNext(s,input,context);
      break;
    case 'move-seat':
      moveSeat(s,input);
      break;
    case 'reentry':
      reenter(s, input.id, context, input.expectedEntryMode);
      break;
    case 'deal':
      setup(s, input);
      break;
    case 'moves': {
      const h = t?.hand;
      check(h && Array.isArray(input.moves) && input.moves.length <= 500);
      const moves = input.moves.map((m) => {
        if (Array.isArray(m.win)) {
          check(m.potIndex === undefined || Number.isInteger(m.potIndex), 'Некорректный номер банка');
          return m.potIndex === undefined ? {win:m.win} : {win:m.win,potIndex:m.potIndex};
        }
        if (m.type === 'raise') return { type: m.type, to: m.to };
        if (m.type === 'call') return { type: m.type, check: m.check };
        check(m.type === 'fold' || m.type === 'all');
        return { type: m.type };
      });
      const engine=handEngine(h);
      let unchanged=true;
      for (let i=0;i<moves.length;i++) {
        const move=moves[i];
        unchanged=unchanged && JSON.stringify(move)===JSON.stringify(h.moves[i]);
        if (!unchanged && Array.isArray(move.win) && move.potIndex===undefined) {
          // A legacy client can still submit a winner for the pot it saw.
          // Refuse ambiguous new choices if an implied award has skipped it.
          const prefix=moves.slice(0,i);
          const raw=engine.replay(h,prefix,false), resolved=engine.replay(h,prefix);
          check(resolved.stage==='show' && resolved.potIndex===raw.potIndex,'Банк уже распределён. Обнови пульт.');
          move.potIndex=resolved.potIndex;
        }
      }
      engine.replay(h, moves);
      let prefix=0;
      while(prefix<moves.length && prefix<h.moves.length && JSON.stringify(moves[prefix])===JSON.stringify(h.moves[prefix])) prefix++;
      h.moveLogIndices=moves.map((_,i)=>i<prefix?moveLogIndex(s,h,i):s.log.length);
      h.moves = moves;
      h.at = Date.now();
      break;
    }
    case 'advance':
      busts = advanceHand(s, context, input.hold === true, input.by);
      break;
    case 'next':
    case 'finish':
      check(t?.hand);
      busts = finish(s, input.by, input.type === 'next');
      break;
    case 'rewind':
      rewind(s);
      break;
    case 'void':
      check(t?.hand);
      if(t.hand.waitingBefore) s.hostWaiting = [...new Set([...t.hand.waitingBefore,...waiting(s)])];
      t.hand = null;
      break;
    case 'restart-hand':
      check(t?.hand);
      // Restart exactly this hand: keep the frozen blinds, button, seating and pre-hand stacks.
      t.hand.moves=[];
      t.hand.moveLogIndices=[];
      t.hand.at=Date.now();
      handEngine(t.hand).replay(t.hand);
      break;
    case 'off':
      throw Error('Ручное изменение стеков отключено');
    default:
      throw Error('Неизвестная команда');
  }
  s.handVersion = crypto.randomUUID();
  return busts;
}
function rosterChange(s, event, undo = false) {
  const t = s.tracker;
  if (!['JOIN', 'REBUY'].includes(event.type)) return;
  check(!t?.hand, 'Состав меняется между раздачами');
  const { id, type } = event;
  if (type === 'JOIN') {
    if (undo) s.hostWaiting = waiting(s).filter(player => player !== id);
    else waitForBB(s,id);
    if (t) {
      if (undo) delete t.stacks[id];
      else t.stacks[id] = s.chipStack;
    }
    const seats = physicalSeats(s).map((player) => undo && player === id ? null : player);
    s.hostSeats = seats;
    if (t) t.order = seats.filter(Boolean);
    const alive = active(s).filter((player) => !undo || player !== id);
    if (!alive.includes(s.hostDealer)) s.hostDealer = alive[0];
    if (t && !alive.includes(t.dealer)) t.dealer = s.hostDealer;
  }
  if (type === 'REBUY') {
    if (!undo && event.entryMode === 'bb') waitForBB(s,id);
    else s.hostWaiting = waiting(s).filter(player => player !== id);
    if (t) {
      t.stacks[id] = undo ? 0 : s.chipStack;
      if (undo && event.previousDealer) t.dealer=s.hostDealer=event.previousDealer;
    }
  }
}
module.exports = { issueLink, authorized, revision, movesRevision, handView, hostView, update, rosterChange, setPaused, isPaused, reenter, reentryOptions, nextLevel, canUndoEvent, undoEvent, knockoutCandidates };
