'use strict';
// This same factory runs in the browser for instant previews and on the server for validation.
// Chips are integral. The level is frozen at the start of a hand.
function handEngine({ start: stacks, level: { sb: small, bb: BB, ante = 0 }, unit }) {
  const size = stacks.length,
    ids = Array.from({ length: size }, (_, i) => i);
  const sum = (a) => a.reduce((x, y) => x + y, 0),
    fmt = (x) => x.toLocaleString('ru-RU');
  const next = (i, arr) => ids.map((j) => (i + 1 + j) % size).find((k) => arr.includes(k));
  const filled = (v = 0) => ids.map(() => v);
  const pot = (g) => (g.stage === 'play' ? sum(g.paid) + g.ante : sum(g.parts.slice(g.potIndex).map((p) => p.value)));
  function position(g, i) {
    const n = g.seated.length;
    if (i === g.bb) return 'BB';
    if (i === g.sb) return n === 2 ? 'D' : 'SB';
    if (i === g.d && !g.deadButton) return 'D';
    const k = (g.seated.indexOf(i) - g.seated.indexOf(g.bb) + n) % n;
    const remaining = n - 1 - Number(g.sb != null) - Number(!g.deadButton);
    if (remaining <= 2) return ['HJ', 'CO'].slice(2 - remaining)[k - 1];
    return ['UTG', ...['UTG+1', 'UTG+2', 'MP', 'LJ'].slice(0, remaining - 3), 'HJ', 'CO'][k - 1];
  }
  function pay(g, i, x) {
    const v = Math.min(x, g.stack[i]);
    g.stack[i] -= v;
    g.put[i] += v;
    g.paid[i] += v;
  }
  const live = (g) => g.seated.filter((i) => !g.fold[i]),
    able = (g) => live(g).filter((i) => g.stack[i] > 0);
  function start(h) {
    const seated = ids.filter((i) => h.start[i] > 0 && !h.sitOut?.includes(i));
    const sb = h.deadSB ? null : seated.length === 2 ? h.d : next(h.d, seated);
    const bb = next(sb ?? h.d, seated);
    const g = {
      d: h.d,
      deadButton: Boolean(h.deadButton),
      seated,
      sb,
      bb,
      stack: h.start.slice(),
      put: filled(),
      paid: filled(),
      fold: filled(false),
      street: 0,
      high: BB,
      step: BB,
      acted: filled(null),
      raises: 0,
      raiser: null,
      log: [],
      stage: 'play',
      stat: ids.map((i) => [+seated.includes(i), 0, 0, 0, 0, 0, 0])
    };
    if (sb != null) pay(g, sb, small);
    // Keep the original posting rule when replaying hands saved before this change.
    if (h.shortBBAllIn && g.stack[bb] < BB + ante) {
      pay(g, bb, g.stack[bb]);
      g.ante = 0;
      g.high = Math.max(g.put[bb], g.put[sb] ?? 0);
    } else {
      pay(g, bb, BB);
      g.ante = Math.min(ante, g.stack[bb]);
      g.stack[bb] -= g.ante;
    }
    g.sbPosted = g.put[sb] ?? 0;
    g.bbPosted = g.put[bb];
    g.pending = able(g);
    advance(g, bb);
    return g;
  }
  function options(g) {
    const i = g.actor,
      max = g.stack[i] + g.put[i],
      // A lone player with chips only has to match actual all-in contributions.
      high = able(g).length === 1 ? Math.min(g.high, Math.max(...live(g).map(j => g.put[j]))) : g.high,
      due = Math.max(0, high - g.put[i]),
      min = g.high + g.step;
    const raise = max > g.high && able(g).length > 1 && (g.acted[i] === null || due >= g.step);
    return { max, min, due, raise, cost: Math.min(due, g.stack[i]) };
  }
  function validRaise(g, target) {
    const { raise, min, max } = options(g);
    return raise && Number.isSafeInteger(target) && target > g.high &&
      target <= max && target % unit === 0 && (target >= min || target === max);
  }
  function hostSizes(g) {
    const o = options(g);
    const afterCall = pot(g) + o.cost;
    const values = [
      ['2 ББ', 2 * BB], ['3 ББ', 3 * BB],
      ['2,5 ББ', 2.5 * BB], ['4 ББ', 4 * BB], ['5 ББ', 5 * BB],
      ...[['⅓ банка', 1/3], ['½ банка', 0.5], ['¾ банка', 0.75], ['Банк', 1]]
        .map(([text, ratio]) => [text, g.high + Math.round(afterCall * ratio / unit) * unit]),
      ['Олл-ин', o.max]
    ];
    return values.map(([text, to]) => ({ text, to, ok: validRaise(g, to) }));
  }
  function pots(g) {
    const caps = [...new Set(g.paid.filter((v) => v > 0))].sort((a, b) => a - b),
      parts = [];
    let last = 0;
    for (const cap of caps) {
      const members = ids.filter((i) => g.paid[i] >= cap),
        value = members.length * (cap - last);
      last = cap;
      const eligible = members.filter((i) => !g.fold[i]);
      if (members.length === 1) {
        g.stack[members[0]] += value;
        g.refund = value;
        continue;
      }
      const prev = parts.at(-1);
      // A voluntary fold can leave a side pot with no eligible players.
      if (!eligible.length && prev) {
        prev.value += value;
        continue;
      }
      if (prev && prev.eligible.join() === eligible.join()) {
        prev.value += value;
        prev.members = [...new Set([...prev.members, ...members])];
      } else parts.push({ value, eligible, members });
    }
    if (g.ante) {
      if (!parts.length) parts.push({ value: 0, eligible: live(g), members: [] });
      parts[0].value += g.ante;
      if (!parts[0].members.includes(g.bb)) parts[0].members.push(g.bb);
    }
    return parts;
  }
  function settle(g) {
    while (g.parts[g.potIndex]?.eligible.length === 1) award(g, g.parts[g.potIndex].eligible);
    if (g.potIndex === g.parts.length) g.stage = 'done';
  }
  // The next side pot is a subset of the previous pot's eligible players.
  // Any previous winner who is still eligible necessarily wins this pot too.
  function awardDeterminedPots(g) {
    while (g.stage === 'show' && g.potIndex > 0) {
      const current = g.parts[g.potIndex];
      const winners = g.parts[g.potIndex - 1].winners.filter(i => current.eligible.includes(i));
      if (!winners.length) break;
      award(g, winners);
      settle(g);
    }
  }
  function award(g, winners) {
    const p = g.parts[g.potIndex++];
    p.winners = winners.slice();
    const order = [...new Set(winners)].sort((a, b) => ((a - g.d + size - 1) % size) - ((b - g.d + size - 1) % size));
    const each = Math.floor(p.value / unit / order.length) * unit;
    let extra = (p.value - each * order.length) / unit;
    for (const i of order) {
      const v = each + (extra-- > 0 ? unit : 0);
      g.stack[i] += v;
      g.win[i] += v;
    }
  }
  function end(g) {
    g.actor = null;
    g.stage = 'show';
    g.win = filled();
    g.parts = pots(g);
    g.potIndex = 0;
    g.put = filled();
    settle(g);
  }
  function advance(g, after) {
    if (live(g).length === 1) return end(g);
    const a = able(g);
    g.pending = g.pending.filter(
      (i) => a.includes(i) && (a.length > 1 || g.put[i] < Math.max(...live(g).map((j) => g.put[j])))
    );
    if (!g.pending.length) {
      if (a.length < 2 || g.street === 3) return end(g);
      g.street++;
      g.put = filled();
      g.high = 0;
      g.acted = filled(null);
      g.step = BB;
      g.pending = a;
      after = g.d;
    }
    g.actor = next(after, g.pending);
  }
  function perform(g, m) {
    // Older saved hands contain one unindexed decision for every disputed pot.
    // New decisions carry the pot index, so replay can skip inferred awards
    // without reinterpreting previously saved tournament history.
    if (m.potIndex !== undefined) {
      awardDeterminedPots(g);
      if (g.stage !== 'show' || !Number.isInteger(m.potIndex) || m.potIndex !== g.potIndex)
        throw Error('Банк уже распределён или изменился');
    }
    if (g.stage === 'done') throw Error('Раздача уже закончилась');
    if (g.stage === 'show') {
      if (
        !Array.isArray(m.win) ||
        new Set(m.win).size !== m.win.length ||
        !m.win.length ||
        !m.win.every((i) => g.parts[g.potIndex].eligible.includes(i))
      )
        throw Error('Нужно выбрать победителя');
      award(g, m.win);
      settle(g);
      return;
    }
    const i = g.actor,
      { max, min, due, raise, cost } = options(g),
      st = g.stat[i];
    const target = m.type === 'all' ? max : m.to;
    const aggressive = m.type === 'raise' || (m.type === 'all' && max > g.high);
    let title = '',
      label = '';
    if (!g.street && g.raises === 1 && raise && i !== g.raiser) st[4] = 1;
    if (g.street === 1 && i === g.raiser && !g.high && raise) st[6] = 1;
    if (m.type === 'fold') {
      g.fold[i] = true;
      title = label = 'Пас';
    } else if (m.type === 'call' || (m.type === 'all' && !aggressive)) {
      if (m.type === 'call' && m.check !== undefined && m.check !== (due === 0))
        throw Error('Изменилась ставка перед игроком');
      pay(g, i, cost);
      if (!g.street && cost) st[1] = 1;
      title = cost ? (g.stack[i] ? 'Колл +' : 'Олл-ин +') + fmt(cost) : 'Чек';
      label = cost ? 'Колл' : 'Чек';
    } else if (aggressive) {
      if (!validRaise(g, target))
        throw Error('Недопустимый размер ставки');
      title = (target === max ? 'Олл-ин ' : g.high ? 'Рейз до ' : 'Ставка ') + fmt(target);
      label = target === max ? 'Олл-ин' : g.high ? 'Рейз' : 'Бет';
      if (!g.street) {
        st[1] = st[2] = 1;
        if (st[4] && g.raises === 1) st[3] = 1;
        g.raiser = i;
        g.raises++;
      } else if (g.street === 1 && st[6] && g.high === 0) st[5] = 1;
      pay(g, i, target - g.put[i]);
      g.step = Math.max(g.step, target - g.high);
      g.high = target;
      g.pending = able(g);
    } else throw Error('Требуется действие игрока');
    g.log.push({ i, title, label, street: g.street, due });
    g.acted[i] = g.high;
    g.pending = g.pending.filter((j) => j !== i);
    advance(g, i);
  }
  function replay(h, moves = h.moves, determineRemaining = true) {
    const g = start(h);
    for (const m of moves) perform(g, m);
    if (determineRemaining) awardDeterminedPots(g);
    if (sum(g.stack) + pot(g) !== sum(h.start)) throw Error('Нарушена сумма фишек');
    return g;
  }
  function presets(g) {
    const { min, max, raise } = options(g),
      post = g.street && !g.high,
      open = !g.street && !g.raises;
    const ratios = post ? [1 / 3, 0.5, 0.75, 1] : [2, 2.5, 3, open ? 5 : 4];
    return ratios.map((r, j) => {
      const to = Math.round((r * (post ? pot(g) : g.high)) / unit) * unit;
      return {
        text: post ? ['⅓ банка', '½ банка', '¾ банка', 'Банк'][j] : open ? r + ' BB' : '×' + r,
        to,
        ok: raise && to >= min && to < max
      };
    });
  }

  return { start, position, options, replay, perform, presets, validRaise, hostSizes, pot, live, next };
}
if (typeof module !== 'undefined') module.exports = handEngine;
