'use strict';

const hands = require('./handTable');

function createBoardControl({
  playerName, setState, getAvailablePlayers, canAddPlayer, ensurePlayerStack,
  recordJoin, getReentryPolicy, refreshTimer, finalize
}) {
  return async ({ ownerId, state }, request) => {
    const { action, id, by } = request;
    const revision = hands.revision(state);
    const paused = hands.isPaused(state);
    const active = Object.keys(state.players).filter(id => !state.busted.includes(id));
    const betweenHands = !state.tracker?.hand;
    const available = betweenHands && canAddPlayer(state) ? getAvailablePlayers() : [];
    const context = { getReentryPolicy };
    const eligible = betweenHands ? hands.reentryOptions(state, context).candidates : [];
    const last = state.log.at(-1);
    const stale = { error: 'Состояние изменилось. Выбери действие заново.' };
    if (action === 'options') {
      return {
        hostName: state.players[ownerId] || playerName(ownerId) || 'Хост',
        revision, paused, timer: !!state.timer,
        active: state.tracker ? [] : active.map(id => ({ id, name: state.players[id] })),
        eligible: eligible.map(({ id, entryMode }) => ({
          id, name: state.players[id] + (entryMode === 'bb' ? ' · на ББ' : ' · сразу')
        })),
        available: available.map(p => ({ id: String(p.telegram_id), name: p.display_name })),
        last: hands.canUndoEvent(state) ? [
          { BUST: 'Вылет', JOIN: 'Вход', REBUY: 'Ре-энтри', LEVEL: 'Смена уровня', KO_EDIT: 'Исправление KO' }[last.type],
          state.players[last.id]
        ].filter(Boolean).join(' · ') : null
      };
    }
    if (revision !== request.revision) return stale;
    if (action === 'pause' && state.timer) {
      hands.setPaused(state, !paused);
    } else if (paused) {
      return stale;
    } else if (action === 'undo' && hands.canUndoEvent(state)) {
      hands.undoEvent(state, Date.now(), context);
    } else if (action === 'bust' && !state.tracker && active.length > 1 && active.includes(id) &&
        (by === null || (active.includes(by) && by !== id))) {
      state.busted.push(id);
      if (by) state.knockouts[by] = (state.knockouts[by] || 0) + 1;
      state.log.push({ type: 'BUST', id, by, at: new Date().toISOString() });
      if (active.length === 2) {
        await finalize(ownerId, state);
        return { finished: true };
      }
    } else if (action === 'rebuy' && eligible.some(p => p.id === id)) {
      hands.reenter(state, id, context);
    } else if (action === 'join') {
      const player = available.find(p => String(p.telegram_id) === id);
      if (!player) return stale;
      try { ensurePlayerStack(state); } catch (error) { return { error: error.message }; }
      recordJoin(ownerId, state, player);
      return { ok: true };
    } else return stale;
    setState(ownerId, state);
    if (action === 'pause' || action === 'undo') refreshTimer(ownerId);
    return { ok: true };
  };
}
module.exports = { createBoardControl };
