const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const handEngine = require('../src/handEngine');
const table = require('../src/handTable');
const { startScoreboardServer } = require('../src/scoreboard');

const level = { sb: 10, bb: 20, ante: 20 };
const fold = { type: 'fold' },
  call = { type: 'call' },
  all = { type: 'all' };
const raise = (to) => ({ type: 'raise', to });
const hand = (start, ante = 20) => ({ start, level: { ...level, ante }, shortBBAllIn: true, d: 0, unit: 10, moves: [] });
function fixture(n = 4) {
  const ids = Array.from({ length: n }, (_, i) => String(100 + i));
  const map = (v) => Object.fromEntries(ids.map((id) => [id, v]));
  return {
    boardKey: 'demo-test',
    players: map('Player'),
    busted: [],
    rebuys: map(0),
    knockouts: map(0),
    chipStack: 2000,
    log: [],
    blindLevel: 0,
    structure: { levels: [level, { sb: 20, bb: 40, ante: 40 }], denoms: [{ value: 10 }, { value: 20 }] }
  };
}
function begin(s) {
  const order = Object.keys(s.players);
  return { type: 'deal', order, dealer: order[0], stacks: Object.fromEntries(order.map((id) => [id, 2000])) };
}

test('dead positions follow the eliminated blinds and BB advances to the next live player', () => {
  for (const eliminated of [[1], [2], [1, 2]]) {
    const s = fixture(5);
    table.update(s, begin(s));
    const h = s.tracker.hand;
    h.moves = [all, fold, fold, ...[1, 2].map(i => eliminated.includes(i) ? call : fold), {win:[3]}];
    table.update(s, {type:'finish', by:Object.fromEntries(eliminated.map(i => [i, 3]))});
    table.update(s, fromView(s));
    const next = s.tracker.hand;
    const engine = handEngine(next);
    const g = engine.replay(next);
    assert.equal(g.bb, 3);
    assert.equal(g.actor, 4);
    assert.equal(g.deadButton, eliminated.includes(1));
    assert.equal(g.sb, eliminated.includes(2) ? null : 2);
    assert.equal(engine.pot(g), eliminated.includes(2) ? 40 : 50);
    closeByFolds(s);
    table.update(s, fromView(s));
    const following = s.tracker.hand;
    assert.equal(Boolean(following.deadButton), eliminated.includes(2));
    assert.equal(following.d, 2);
    assert.equal(table.handView(s).bb, '104');
  }
});

test('a player may fold after a check without adding chips', () => {
  const s = fixture(3);
  table.update(s, begin(s));
  const check = {type:'call', check:true};
  table.update(s, {type:'moves', moves:[call, call, check, check, fold]});
  const h = s.tracker.hand;
  const g = handEngine(h).replay(h);
  assert.equal(g.fold[2], true);
  assert.equal(g.actor, 0);
  assert.equal(g.paid[2], 20);
  assert.equal(g.stat[2][1], 0);
});

test('BB ante counts in pot and post-flop sizing but not in call, VPIP or raise size', () => {
  const h = hand([2000, 2000, 2000, 2000]);
  const e = handEngine(h),
    g = e.replay(h);
  assert.equal(e.pot(g), 50);
  assert.equal(g.stack[2], 1960);
  assert.deepEqual(g.put, [0, 10, 20, 0]);
  assert.equal(e.options(g).cost, 20);
  assert.equal(e.options(g).min, 40);
  assert.deepEqual(g.stat[2], [1, 0, 0, 0, 0, 0, 0]);
  const flop = e.replay(h, [call, fold, fold, call]);
  assert.equal(flop.street, 1);
  assert.equal(e.pot(flop), 70);
  assert.equal(e.presets(flop)[3].to, 70);
  assert.equal(flop.stat[2][1], 0);
  const win = e.replay(h, [raise(60), fold, fold, fold]);
  assert.equal(win.refund, 40);
  assert.equal(win.win[3], 70);
  assert.equal(win.stack[3], 2050);
  assert.equal(e.pot(win), 0);
  assert.equal(e.pot(e.replay(h, [])), 50);
});
test('short BB posts the full stack as a live all-in without ante', () => {
  for (const [stack, bb, ante] of [
    [10, 10, 0],
    [20, 20, 0],
    [30, 30, 0],
    [40, 20, 20]
  ]) {
    const h = hand([100, 100, stack, 100]);
    const e = handEngine(h),
      g = e.replay(h);
    assert.equal(g.stack[2], 0);
    assert.equal(g.ante, ante);
    assert.equal(g.put[2], bb);
    assert.equal(e.options(g).cost, bb);
    assert.equal(e.options(g).min, bb + 20);
    const showdown = e.replay(h, [all, call, fold]);
    assert.deepEqual(
      showdown.parts.map((p) => p.value),
      [10 + 3 * bb + ante, 2 * (100 - bb)]
    );
    const done = e.replay(h, [all, call, fold, { win: [2] }, { win: [3, 0] }]);
    assert.equal(done.stack[2], 10 + 3 * bb + ante);
    assert.equal(done.stage, 'done');
  }
});
test('old hands replay the original BB and partial ante', () => {
  const h = hand([100, 100, 30, 100]);
  delete h.shortBBAllIn;
  const e = handEngine(h), g = e.replay(h);
  assert.equal(g.ante, 10);
  assert.equal(g.put[2], 20);
  assert.equal(e.options(g).cost, 20);
});
test('heads up dealer posts SB, folded SB cannot win ante, and tied main pot splits in chip units', () => {
  const h = hand([100, 100]);
  const e = handEngine(h),
    g = e.replay(h);
  assert.equal(g.actor, 0);
  assert.equal(g.sb, 0);
  assert.deepEqual(e.replay(h, [fold]).stack, [90, 110]);
  assert.deepEqual(e.replay(h, [all, call, { win: [0, 1] }]).stack, [110, 90]);
  assert.throws(() => e.replay(h, [all, call, { win: [0, 0] }]));
});
test('changing level during play does not charge a second ante, rewind restores the previous frozen level', () => {
  const s = fixture();
  table.update(s, begin(s));
  s.blindLevel++;
  table.update(s, { type: 'moves', moves: [fold, fold, fold] });
  assert.equal(table.handView(s).stack['102'], 2010);
  table.update(s, { type: 'next' });
  assert.equal(table.handView(s).pot, 100);
  assert.equal(table.handView(s).bb, '103');
  assert.equal(s.handStats['102'][0], 1);
  table.update(s, { type: 'rewind' });
  assert.equal(s.handStats['102'][0], 0);
  table.update(s, { type: 'moves', moves: [] });
  assert.equal(table.handView(s).pot, 50);
  table.update(s, { type: 'void' });
  assert.equal(table.handView(s).stack['102'], 2000);
  assert.throws(() => table.update(s, { type: 'off' }), /отключено/);
  assert.equal(table.handView(s).stack['102'], 2000);
});
test('manual bust attribution, re-entry and undo preserve the number of issued chips', () => {
  const s = fixture();
  table.update(s, begin(s));
  table.update(s, { type: 'moves', moves: [all, call, fold, fold, { win: [0] }] });
  assert.throws(() => table.update(s, { type: 'next' }));
  table.update(s, { type: 'finish', by: { 3: 0 } });
  assert.deepEqual(s.busted, ['103']);
  assert.equal(s.knockouts['100'], 1);
  assert.equal(s.log[0].by, '100');
  table.update(s, { type: 'rewind' });
  assert.equal(s.knockouts['100'], 0);
  assert.deepEqual(s.busted, []);
  table.update(s, { type: 'finish', by: { 3: null } });
  const entry = { type: 'REBUY', id: '103' };
  s.busted = [];
  s.rebuys['103']++;
  s.log.push(entry);
  table.rosterChange(s, entry);
  assert.equal(table.handView(s).stack['103'], 2000);
  assert.throws(() => table.update(s, { type: 'rewind' }));
  table.update(s, { type: 'deal', stacks: s.tracker.stacks, order: s.tracker.order, dealer: s.tracker.dealer });
  const v = table.handView(s);
  assert.equal(Object.values(v.stack).reduce((a, b) => a + b, 0) + v.pot, 10000);
});
test('replaying the corrected sequence recomputes 3-bet and C-bet opportunities', () => {
  const h = hand([2000, 2000, 2000, 2000], 0);
  const e = handEngine(h);
  const g = e.replay(h, [raise(60), fold, raise(180), fold, call, raise(190), fold]);
  assert.deepEqual(g.stat[1], [1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(g.stat[3], [1, 1, 1, 0, 0, 0, 0]);
  assert.equal(g.stack[1], 2200);
  assert.equal(e.replay(h, [fold, fold, fold]).stat[1][1], 0);
});
test('only a current host link may write, stale clients cannot overwrite, no secrets leak to viewers', async (t) => {
  const state = fixture();
  let db = state;
  const token = table.issueLink(state);
  const events = new EventEmitter();
  const server = startScoreboardServer({
    host: '127.0.0.1',
    port: 0,
    gameEvents: events,
    getActiveGames: () => [{ ownerId: 1, state: structuredClone(db) }],
    setState: (id, next) => {
      db = next;
      events.emit('change', id, next);
    },
    toView: (s) => ({ hand: table.handView(s) })
  });
  t.after(() => server.close());
  await once(server, 'listening');
  const root = `http://127.0.0.1:${server.address().port}/t/demo-test`;
  const hostPage = await fetch(root + '/host');
  assert.equal(hostPage.status, 200);
  const html = await hostPage.text();
  assert.match(html, /function handEngine/);
  assert(!html.includes(token));
  const post = (body, key = token) =>
    fetch(root + '/host', { method: 'POST', headers: { 'X-Host-Key': key }, body: JSON.stringify(body) });
  assert.equal((await post({ type: 'read' }, state.boardKey)).status, 403);
  const { revision } = await (await post({ type: 'read' })).json();
  assert.equal((await post({ ...begin(state), revision })).status, 200);
  assert.equal((await post({ type: 'void', revision })).status, 409);
  const invalid = await post({ type: 'moves', moves: [raise(30)], revision: table.revision(db) });
  assert.equal(invalid.status, 400);
  const publicView = await (await fetch(root + '/state')).json();
  assert.equal(publicView.hand.pot, 50);
  assert(!JSON.stringify(publicView).includes(token));
  assert(!JSON.stringify(publicView).includes(db.hostDigest));
  table.issueLink(db);
  assert.equal((await post({ type: 'read' })).status, 403);
});
test('conservation over 4–10 seats, variable stacks, all-ins, ordinary and ante levels', () => {
  let seed = 3819;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 1000; n++) {
    const h = hand(
      Array.from({ length: 4 + (n % 7) }, () => 10 * (1 + Math.floor(rand() * 60))),
      n % 2 ? 20 : 0
    );
    const e = handEngine(h),
      g = e.replay(h);
    while (g.stage !== 'done') {
      let m;
      if (g.stage === 'show') m = { win: g.parts[g.potIndex].eligible };
      else {
        const o = e.options(g),
          r = rand(),
          p = e.presets(g).find((x) => x.ok);
        m = o.due && r < 0.24 ? fold : o.raise && r > 0.9 ? all : p && r > 0.7 ? raise(p.to) : call;
      }
      h.moves.push(m);
      e.perform(g, m);
      assert(h.moves.length < 300);
      assert(g.stack.every((v) => Number.isSafeInteger(v) && v >= 0));
      assert.equal(
        g.stack.reduce((a, b) => a + b, 0) + e.pot(g),
        h.start.reduce((a, b) => a + b, 0)
      );
    }
    assert.deepEqual(e.replay(h).stack, g.stack);
  }
});

test('heads-up alternates the button, BB and ante even after undoing a timer change', () => {
  const s = fixture(2);
  table.update(s, begin(s));
  for (const id of ['101', '100', '101']) {
    assert.equal(table.handView(s).bb, id);
    assert.equal(table.handView(s).pot, 50);
    table.rosterChange(s, { type: 'LEVEL' }, true);
    table.update(s, { type: 'moves', moves: [fold] });
    table.update(s, { type: 'next' });
  }
});

test('league preset starts without ante and posts it once on the next configured level', () => {
  const { CHIP_SETS, computeBlindLevels } = require('../src/chipStructure');
  const s = fixture(8);
  const denoms = CHIP_SETS[0].denoms;
  s.structure = { denoms, levels: computeBlindLevels(denoms, { ante: true }) };
  table.update(s, begin(s));
  assert.equal(table.handView(s).pot, 30);
  s.blindLevel++;
  table.update(s, { type: 'moves', moves: Array(7).fill(fold) });
  table.update(s, { type: 'next' });
  const restored = JSON.parse(JSON.stringify(s));
  const view = table.handView(restored);
  assert.equal(view.pot, 50);
  assert.equal(view.stack[view.bb], 1960);
  assert.equal(view.put[view.bb], 20);
  assert.equal(view.ante, 20);
  assert.equal(Object.values(view.stack).reduce((a, b) => a + b) + view.pot, 16000);
});

test('physical seats survive reloads, move/swap, dealer choice and subsequent deals', () => {
  const s = fixture();
  const seats = ['101', null, '100', null, '103', null, null, '102', null, null];
  const a = table.hostView(s);
  assert.deepEqual(a.seats.slice(0, 4), ['100', '101', '102', '103']);
  assert.throws(() => table.update(s, { type: 'seating', seats: ['100'], dealer: '100' }));
  assert.throws(() => table.update(s, { type: 'seating', seats: seats.map(id => id === '101' ? '100' : id), dealer: '100' }));
  table.update(s, { type: 'seating', seats, dealer: '103' });
  assert.deepEqual(table.hostView(JSON.parse(JSON.stringify(s))).seats, seats);
  const view = table.hostView(s);
  const stacks = Object.fromEntries(view.order.map(id => [id, 2000]));
  assert.throws(() => table.update(s, { type: 'deal', seats, order: [...view.order].reverse(), dealer: '103', stacks }));
  table.update(s, { type: 'deal', seats, order: view.order, dealer: '103', stacks });
  assert.equal(table.hostView(s).hand.d, view.order.indexOf('103'));
  assert.equal(table.handView(s).bb, '101');
  assert.throws(() => table.update(s, { type: 'seating', seats, dealer: '100' }));
  table.update(s, { type: 'moves', moves: [fold, fold, fold] });
  table.update(s, { type: 'next' });
  assert.deepEqual(table.hostView(s).seats, seats);
  table.update(s, { type: 'rewind' });
  assert.deepEqual(table.hostView(s).seats, seats);
});

test('host late registration validates candidate, vacant seat and physical stack before mutating; supports Telegram undo', () => {
  const s = fixture();
  const config = { getAvailablePlayers: () => [{ telegram_id: 104, display_name: 'Guest' }],
     ensurePlayerStack: () => {} };
  const initial = structuredClone(s);
  for(const input of [{id:'999',seat:9},{id:'104',seat:1},{id:'104',seat:11}]) {
    assert.throws(() => table.update(s, { type:'join', ...input }, config));
    assert.deepEqual(s, initial);
  }
  assert.throws(() => table.update(s, {type:'join', id:'104', seat:9},
    {...config, ensurePlayerStack:()=>{throw Error('Недостаточно фишек');}}));
  assert.deepEqual(s, initial);
  table.update(s, begin(s));
  assert.throws(() => table.update(s, {type:'join', id:'104', seat:9}, config));
  table.update(s,{type:'void'});
  const view = table.hostView(s);
  table.update(s, { type:'join', id:'104', seat:9, seats:view.seats, dealer:'100' }, config);
  assert.equal(table.hostView(s).players['104'],'Guest');
  assert.equal(table.hostView(s).seats[8],'104');
  assert.equal(table.hostView(s).stacks['104'],2000);
  assert.equal(table.hostView(s).total,10000);
  assert.equal(s.log.at(-1).type,'JOIN');
  assert.throws(() => table.update(s, {type:'join', id:'104',seat:10},config));
  const event=s.log.pop();table.rosterChange(s,event,true);
  delete s.players['104'];delete s.rebuys['104'];delete s.knockouts['104'];
  assert.equal(table.hostView(s).seats[8],null);
  assert.equal(table.hostView(s).total,8000);
  assert(!s.tracker.order.includes('104'));
  assert(!Object.hasOwn(s.tracker.stacks,'104'));
});

test('2/3 BB and all extra chip sizes share server validation, including a short all-in', () => {
  const h = hand([2000,2000,2000,2000]);
  const e=handEngine(h);let g=e.replay(h);
  assert.deepEqual(e.hostSizes(g).slice(0,2).map(p=>[p.to,p.ok]),[[40,true],[60,true]]);
  assert.equal(e.hostSizes(g).length,10);
  assert(!e.validRaise(g,39));
  assert(!e.validRaise(g,50.5));
  assert(!e.validRaise(g,2001));
  assert(e.validRaise(g,50));
  e.perform(g,raise(60));
  assert(e.hostSizes(g).slice(0,2).every(p=>!p.ok));
  assert(!e.validRaise(g,70));
  assert(e.validRaise(g,100));
  const short = hand([50,2000,2000,2000]);
  const sh=handEngine(short), sg=sh.replay(short,[raise(40)]);
  assert.equal(sg.actor,0);
  assert(sh.validRaise(sg,50));
  assert.throws(()=>sh.replay(short,[raise(40),raise(45)]));
  sh.perform(sg,raise(50));
  assert.equal(sg.stack[0],0);
});

test('private host API exposes available names only to host, persists seat selection and rejects stale or invalid joins', async (t) => {
  let db=fixture();
  const token=table.issueLink(db);
  const events=new EventEmitter();
  const server=startScoreboardServer({host:'127.0.0.1',port:0,gameEvents:events,
    getActiveGames:()=>[{ownerId:1,state:structuredClone(db)}],
    setState:(_,state)=>{db=state;events.emit('change',1,state)},
    toView:s=>({hand:table.handView(s)}),
    getAvailablePlayers:()=>[{telegram_id:104,display_name:'Guest'}],
    ensurePlayerStack:()=>{}});
  t.after(()=>server.close());await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/t/demo-test';
  const post=(body,key=token)=>fetch(url+'/host',{method:'POST',headers:{'X-Host-Key':key},body:JSON.stringify(body)});
  assert.equal((await post({type:'read'},'fake')).status,403);
  let view=await(await post({type:'read'})).json();
  assert.deepEqual(view.candidates,[{id:'104',name:'Guest'}]);
  assert.equal((await post({type:'join',id:'104',seat:2,revision:view.revision})).status,400);
  const joined=await post({type:'join',id:'104',seat:10,revision:view.revision});
  assert.equal(joined.status,200);assert.equal((await joined.json()).seats[9],'104');
  assert.equal((await post({type:'join',id:'104',seat:9,revision:view.revision})).status,409);
  assert(!JSON.stringify(await(await fetch(url+'/state')).json()).includes('Guest'));
});

test('pause is shared, preserves the hand and exact blind time, and rejects moves until resume', () => {
  const s = fixture();
  s.timer = {levelEndsAt: 100000, pausedRemainingMs: null, pins: {}};
  table.update(s, begin(s));
  s.tracker.hand.at = 10000;
  const before = table.revision(s);
  const original = structuredClone(s.tracker.hand);
  assert(table.setPaused(s, true, 25000));
  assert.equal(s.timer.pausedRemainingMs, 75000);
  assert.equal(table.hostView(s).timer.pauseStartedAt, 25000);
  assert.notEqual(table.revision(s), before);
  assert.deepEqual(s.tracker.hand, original);
  assert.throws(() => table.update(s, {type:'moves',moves:[call]}), /паузе/);
  assert.throws(() => table.update(s, {type:'void'}), /паузе/);
  assert(!table.setPaused(s, true, 30000));
  assert.equal(s.timer.pausedRemainingMs, 75000);
  assert(table.setPaused(s, false, 45000));
  assert.equal(s.timer.levelEndsAt, 120000);
  assert.equal(s.tracker.hand.at, original.at + 20000);
  assert.deepEqual(s.tracker.hand.moves, original.moves);
  assert.equal(table.hostView(s).timer.pausedRemainingMs, null);
  table.update(s, {type:'moves',moves:[call]});
  assert.equal(s.tracker.hand.moves.length, 1);
});

test('host HTTP pause/resume uses current revision and emits shared timer state', async (t) => {
  let db = fixture();
  db.timer = {levelEndsAt: Date.now()+60000, pausedRemainingMs:null};
  const token=table.issueLink(db), events=new EventEmitter();
  let changes=0, notifications=0;
  events.on('change',()=>changes++);
  const server=startScoreboardServer({host:'127.0.0.1',port:0,gameEvents:events,
    getActiveGames:()=>[{ownerId:1,state:structuredClone(db)}],
    setState:(_,state)=>{db=state;events.emit('change',1,state)},
    toView:s=>({timer:s.timer,hand:table.handView(s)}),onTimerChanged:()=>{notifications++}});
  t.after(()=>server.close()); await once(server,'listening');
  const root='http://127.0.0.1:'+server.address().port+'/t/demo-test';
  const post=(body,key=token)=>fetch(root+'/host',{method:'POST',headers:{'X-Host-Key':key},body:JSON.stringify(body)});
  const pre=table.revision(db);
  assert.equal((await post({type:'pause',revision:pre},'bad')).status,403);
  const r=await post({type:'pause',revision:pre});assert.equal(r.status,200);
  const p=await r.json();assert(p.timer.pausedRemainingMs>0);
  assert.equal((await post({type:'resume',revision:pre})).status,409);
  assert.equal((await post({...begin(db),revision:p.revision})).status,400);
  assert.equal((await(await fetch(root+'/state')).json()).timer.pausedRemainingMs,p.timer.pausedRemainingMs);
  const resumed=await post({type:'resume',revision:p.revision});assert.equal(resumed.status,200);
  assert.equal((await resumed.json()).timer.pausedRemainingMs,null);
  assert.equal(changes,2);assert.equal(notifications,2);
});

test('stacks cannot be changed in initial or later deals, and manual mode cannot reset them', () => {
  const s=fixture();
  const cmd=begin(s);
  assert.throws(()=>table.update(s,{...cmd,stacks:{...cmd.stacks,'100':2100,'101':1900}}),/вручную|автоматически/);
  table.update(s,{type:'deal',order:cmd.order,dealer:cmd.dealer});
  table.update(s,{type:'moves',moves:[fold,fold,fold]});
  table.update(s,{type:'finish',by:{}});
  const snapshot=structuredClone(s.tracker.stacks);
  assert.throws(()=>table.update(s,{...cmd,stacks:cmd.stacks}),/автоматически/);
  assert.throws(()=>table.update(s,{type:'off'}),/отключено/);
  assert.deepEqual(s.tracker.stacks,snapshot);
  table.update(s,{type:'deal',order:cmd.order,dealer:s.tracker.dealer});
  assert.deepEqual(s.tracker.hand.start,cmd.order.map(id=>snapshot[id]));
});

const reConfig={getReentryPolicy:()=>({available:true,max:2}),getAvailablePlayers:()=>[{telegram_id:104,display_name:'Guest'},{telegram_id:105,display_name:'Guest 2'}],ensurePlayerStack:()=>{}};
function closeByFolds(s) {
  const h=s.tracker.hand,e=handEngine(h);let g=e.replay(h);
  const moves=[];
  while(g.stage==='play'){const m=e.options(g).due?fold:{type:'call',check:true};moves.push(m);e.perform(g,m);}
  table.update(s,{type:'moves',moves});
  table.update(s,{type:'finish',by:{}});
}
function fromView(s){const v=table.hostView(s);return{type:'deal',seats:v.seats,order:v.seats.filter(Boolean),dealer:v.dealer}}

test('re-entry restores exactly one stack, records event, obeys availability and limit', () => {
  const s=fixture();
  table.update(s,begin(s));
  assert.throws(()=>table.update(s,{type:'reentry',id:'103'},reConfig));
  table.update(s,{type:'moves',moves:[all,call,fold,fold,{win:[0]}]});
  table.update(s,{type:'finish',by:{3:0}});
  assert.equal(table.hostView(s,[],reConfig).reentry.candidates[0].id,'103');
  assert.throws(()=>table.update(s,{type:'reentry',id:'103'},{getReentryPolicy:()=>({available:false,max:2,reason:'Лимит резерва'})}),/резерва/);
  assert.throws(()=>table.update(s,{type:'reentry',id:'103'},{getReentryPolicy:()=>({available:true,max:0})}),/Лимит/);
  assert.throws(()=>table.update(s,{type:'reentry',id:'100'},reConfig),/не выбыл/);
  table.update(s,{type:'reentry',id:'103'},reConfig);
  assert.equal(s.rebuys['103'],1);
  assert.equal(s.tracker.stacks['103'],2000);
  assert.equal(table.hostView(s).total,10000);
  assert.equal(s.log.at(-1).type,'REBUY');
  assert.deepEqual(table.hostView(s).waiting,[]);
  assert.equal(s.log.at(-1).entryMode,'immediate');
  assert.throws(()=>table.update(s,{type:'reentry',id:'103'},reConfig),/не выбыл/);
  table.update(s,fromView(s));
  assert.equal(table.handView(s).bb,'103');
  assert.deepEqual(table.hostView(s).waiting,[]);
});
test('new seats wait for the physical BB, do not pay blinds or act, then enter on BB only', () => {
  const s=fixture();
  table.update(s,begin(s));
  assert.equal(table.handView(s).bb,'102');
  closeByFolds(s);
  // A newcomer behind the button waits until the BB passes the last original seat.
  table.update(s,{type:'join',id:'104',seat:5},reConfig);
  table.update(s,{type:'join',id:'105',seat:6},reConfig);
  assert.deepEqual(table.hostView(s).waiting,['104','105']);
  table.update(s,fromView(s));
  let v=table.handView(s);let e=handEngine(s.tracker.hand),g=e.replay(s.tracker.hand);
  assert.equal(v.bb,'103');assert.equal(v.stack['104'],2000);assert.equal(v.stack['105'],2000);
  assert.equal(g.seated.length,4);assert(!g.pending.includes(s.tracker.order.indexOf('104')));
  closeByFolds(s);
  table.update(s,fromView(s));
  v=table.handView(s);assert.equal(v.bb,'104');assert.equal(v.stack['104'],1960);assert.equal(v.stack['105'],2000);
  assert.deepEqual(table.hostView(s).waiting,['105']);
  table.update(s,{type:'void'});
  assert.deepEqual(table.hostView(s).waiting,['104','105']);
  table.update(s,fromView(s));
  assert.equal(table.handView(s).bb,'104');closeByFolds(s);
  table.update(s,fromView(s));assert.equal(table.handView(s).bb,'105');assert.deepEqual(table.hostView(s).waiting,[]);
  assert.equal(table.handView(s).stack['105'],1960);
});

test('automatic transition settles once, rotates blinds and immediately opens the next ordinary hand', () => {
  const s=fixture();
  table.update(s,begin(s));
  assert.throws(()=>table.update(s,{type:'advance'},reConfig),/не закончена/);
  table.update(s,{type:'moves',moves:[fold,fold,fold]});
  const result=table.handView(s).stack;
  table.update(s,{type:'advance'},reConfig);
  assert.equal(s.handHistory.length,1);assert.equal(s.tracker.hand.n,2);
  assert.equal(table.hostView(s).roundBreak,null);
  assert.equal(table.handView(s).bb,'103');
  assert.deepEqual(s.tracker.hand.start,s.tracker.order.map(id=>result[id]));
  assert.throws(()=>table.update(s,{type:'advance'},reConfig),/не закончена/);
  table.update(s,{type:'rewind'});assert.equal(s.tracker.hand.n,1);
  assert.equal(s.handHistory.length,0);
});

function knockout(s, winners=[0], moves=[all,call,fold,fold]) {
  table.update(s,begin(s));
  table.update(s,{type:'moves',moves:[...moves,{win:winners}]});
}
test('automatic transition stops only for a newly busted eligible player, handles multiple busts and re-entry', () => {
  const s=fixture();
  knockout(s,[0],[all,call,call,fold]);
  table.update(s,{type:'advance'},reConfig);
  assert.equal(s.tracker.hand,null);
  const v=table.hostView(s,[],reConfig);
  assert.equal(v.roundBreak.reason,'reentry');
  assert.deepEqual(v.roundBreak.eliminated.sort(),['101','103']);
  assert.deepEqual(v.roundBreak.eligible.sort(),['101','103']);
  assert.equal(s.knockouts['100'],2);
  table.update(s,{type:'reentry',id:'103'},reConfig);
  assert.deepEqual(table.hostView(s,[],reConfig).reentry.candidates.map(p=>p.id),['101']);
  table.update(s,fromView(s));assert.equal(s.tracker.hand.n,2);
  assert.equal(table.hostView(s).roundBreak,null);
  assert.equal(s.rebuys['103'],1);
});
test('automatic transition continues on knockout when re-entry closed or player limit exhausted', () => {
  for (const policy of [{available:false,max:2,reason:'Время вышло'}, {available:true,max:0}]) {
    const s=fixture();knockout(s);
    table.update(s,{type:'advance'},{getReentryPolicy:()=>policy});
    assert.equal(s.tracker.hand.n,2);assert.equal(s.knockouts['100'],1);
    assert.deepEqual(s.busted,['103']);assert.equal(s.hostBreak,null);
  }
});
test('automatic transition does not falsely award a knockout on a split bank; ends with one remaining', () => {
  const split=fixture();
  knockout(split,[0,1],[all,call,call,fold]);
  table.update(split,{type:'advance'},reConfig);
  assert.deepEqual(split.busted,['103']);assert.equal(split.log.at(-1).by,null);
  assert.equal(split.knockouts['100'],0);assert.equal(split.knockouts['101'],0);
  const final=fixture(2);
  table.update(final,begin(final));
  table.update(final,{type:'moves',moves:[all,call,{win:[0]}]});
  table.update(final,{type:'advance'},{getReentryPolicy:()=>({available:false,max:2})});
  assert.equal(final.tracker.hand,null);assert.equal(final.hostBreak.reason,'finished');
  assert.deepEqual(final.busted,['101']);
});
test('manual seating hold is opt-in and does not lose the completed hand',()=>{
  const s=fixture();table.update(s,begin(s));table.update(s,{type:'moves',moves:[fold,fold,fold]});
  table.update(s,{type:'advance',hold:true},reConfig);
  assert.equal(s.tracker.hand,null);assert.equal(s.hostBreak.reason,'seating');
  assert.equal(s.handHistory.length,1);table.update(s,fromView(s));assert.equal(s.tracker.hand.n,2);
});

test('authenticated automatic advance is revision-safe, persists re-entry stop and cannot double-deal', async t=>{
  let db=fixture();const token=table.issueLink(db), events=new EventEmitter();
  knockout(db);
  const server=startScoreboardServer({host:'127.0.0.1',port:0,gameEvents:events,
    getActiveGames:()=>[{ownerId:1,state:structuredClone(db)}],
    setState:(_,state)=>{db=state;events.emit('change',1,state)},
    toView:s=>({hand:table.handView(s)}),getReentryPolicy:reConfig.getReentryPolicy});
  t.after(()=>server.close());await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/t/demo-test/host';
  const post=(body,key=token)=>fetch(url,{method:'POST',headers:{'X-Host-Key':key},body:JSON.stringify(body)});
  const rev=table.revision(db);
  assert.equal((await post({type:'advance',revision:rev},'bad')).status,403);
  const closed=await post({type:'advance',revision:rev});assert.equal(closed.status,200);
  const v=await closed.json();assert.equal(v.roundBreak.reason,'reentry');
  assert.equal((await post({type:'advance',revision:rev})).status,409);
  assert.equal(db.handHistory.length,1);assert.equal(db.knockouts['100'],1);
  assert.equal((await post({type:'advance',revision:v.revision})).status,400);
  const dealt=await post({type:'deal',order:v.order,seats:v.seats,dealer:v.dealer,revision:v.revision});
  assert.equal(dealt.status,200);assert.equal((await dealt.json()).hand.n,2);
});

test('manual level and repeated undo restore remaining time and freeze active hand blinds',()=>{
  const s=fixture();s.structure.levels=[{...level,minutes:12},{sb:20,bb:40,ante:40,minutes:10},{sb:40,bb:80,ante:80,minutes:8}];
  s.timer={levelEndsAt:100000,pausedRemainingMs:null};table.update(s,begin(s));
  const old=structuredClone(s.tracker.hand.level);
  table.nextLevel(s,30000);assert.equal(s.timer.levelEndsAt,630000);
  table.setPaused(s,true,40000);assert.equal(s.timer.pausedRemainingMs,590000);
  table.nextLevel(s,45000);assert.equal(s.timer.pausedRemainingMs,480000);
  assert.deepEqual(s.tracker.hand.level,old);assert.equal(s.blindLevel,2);
  table.undoEvent(s,45000);assert.equal(s.timer.pausedRemainingMs,590000);
  table.undoEvent(s,45000);assert.equal(s.timer.pausedRemainingMs,70000);
  assert.equal(s.blindLevel,0);assert.equal(s.log.length,0);assert(!table.canUndoEvent(s));
});
test('undo late joins and re-entry repeatedly, including an untouched next hand, then reopen the knockout hand',()=>{
  const s=fixture();knockout(s);table.update(s,{type:'advance'},reConfig);
  table.update(s,{type:'reentry',id:'103'},reConfig);
  table.update(s,{type:'join',id:'104',seat:5},reConfig);
  table.update(s,fromView(s));assert.equal(s.tracker.hand.n,2);
  table.update(s,{type:'undo-event'});assert.equal(s.tracker.hand,null);assert(!s.players['104']);
  table.update(s,{type:'undo-event'});assert(s.busted.includes('103'));assert.equal(s.rebuys['103'],0);assert.equal(s.tracker.stacks['103'],0);
  assert(table.hostView(s).canUndoEvent);
  table.update(s,{type:'undo-event'});assert.deepEqual(s.busted,[]);assert.equal(s.knockouts['100'],0);assert.equal(s.tracker.hand.n,1);
  assert.deepEqual(s.tracker.stacks,Object.fromEntries(Object.keys(s.players).map(id=>[id,2000])));
});
test('edit recorded KO only to an actual winning player or no KO, without modifying stacks or result',()=>{
  const s=fixture();knockout(s);table.update(s,{type:'advance'},reConfig);
  const before=structuredClone(s.tracker), b=structuredClone(s.busted), index=s.log.findIndex(e=>e.type==='BUST');
  assert.deepEqual(table.hostView(s).log[index].eligible,['100']);
  assert.throws(()=>table.update(s,{type:'ko',index,by:'101'}),/банк/);
  table.update(s,{type:'ko',index,by:null});assert.equal(s.knockouts['100'],0);
  table.update(s,{type:'ko',index,by:'100'});assert.equal(s.knockouts['100'],1);
  assert.deepEqual(s.tracker,before);assert.deepEqual(s.busted,b);
  table.update(s,{type:'ko',index,by:'100'});assert.equal(s.knockouts['100'],1);
  table.update(s,{type:'undo-event'});assert.equal(s.knockouts['100'],0);
  table.update(s,{type:'undo-event'});assert.equal(s.knockouts['100'],1);
  assert.deepEqual(s.tracker,before);
});
function signedMini(userId,secret,at=Math.floor(Date.now()/1000),extra={}){
  const crypto=require('node:crypto'),fields={auth_date:String(at),query_id:'test-query',user:JSON.stringify({id:userId,first_name:'Test'}),...extra};
  const check=Object.entries(fields).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n');
  const key=crypto.createHmac('sha256','WebAppData').update(secret).digest();
  return new URLSearchParams({...fields,hash:crypto.createHmac('sha256',key).update(check).digest('hex')}).toString();
}
test('real Mini App signed identity, role enforcement, shared blind changes, transfer revocation and terminal finalization',async t=>{
  const secret='synthetic-key',events=new EventEmitter();let db=fixture(),owner=100,finalized=0;
  db.timer={levelEndsAt:Date.now()+60000,pausedRemainingMs:null};db.structure.levels=db.structure.levels.map(l=>({...l,minutes:10}));
  const key=table.issueLink(db);
  const server=startScoreboardServer({host:'127.0.0.1',port:0,gameEvents:events,botToken:secret,
    getActiveGames:()=>db?[{ownerId:owner,state:structuredClone(db)}]:[],setState:(id,next)=>{assert.equal(id,owner);db=next;events.emit('change',id,next)},
    toView:s=>({blindLevel:s.blindLevel,knockouts:s.knockouts}),control:()=>({hostName:'Host'}),getTournamentView:(s,id,actor)=>({host:String(id),actor}),
    authorizeHost:(id,owner)=>id===owner,
    onTransferHost:(id,s,actor,input)=>{assert.equal(actor.id,id);assert.equal(input.id,'101');delete s.hostDigest;owner=101;db=s;return{message:'transferred'};},
    onFinalize:(id,s,actor)=>{assert.equal(actor.id,id);finalized++;db=null;events.emit('clear',id,{...s,endedAt:new Date().toISOString()});return{message:'finished'};}
  });
  t.after(()=>server.close());await once(server,'listening');const root=`http://127.0.0.1:${server.address().port}/t/demo-test`;
  const post=(body,init,key)=>fetch(root+'/host',{method:'POST',headers:{...(init?{'X-Telegram-Init-Data':init}:{}),...(key?{'X-Host-Key':key}:{})},body:JSON.stringify(body)});
  const host=signedMini(100,secret),other=signedMini(101,secret);
  assert.equal((await (await post({type:'read'},other)).json()).role,'player');
  assert.equal((await post({type:'pause'},other)).status,403);
  const boardAuth=initData=>fetch(root+'/auth',{method:'POST',body:JSON.stringify({initData})});
  const viewer=await boardAuth(other);assert.equal(viewer.status,200);assert.equal((await viewer.json()).name,'Test');
  assert.equal((await boardAuth(other.replace('test-query','changed'))).status,401);
  assert.equal((await post({type:'read'},host.replace('test-query','changed'))).status,403);
  assert.equal((await post({type:'read'},signedMini(100,secret,Math.floor(Date.now()/1000)-86401))).status,403);
  assert.equal((await post({type:'read'},host+'&user=bad')).status,403);
  const access = (identity, action='options') => fetch(root+'/control',{
    method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Init-Data':identity},
    body:JSON.stringify({action})
  });
  assert.equal((await access(host)).status,200);
  assert.equal((await (await access(other)).json()).role,'player');
  assert.equal((await access(other,'pause')).status,403);
  assert.equal((await access(host,'pause')).status,405);
  let view=await(await post({type:'read'},host)).json();assert.equal(view.host,'100');
  const lv=await post({type:'level',revision:view.revision},host);assert.equal(lv.status,200);view=await lv.json();assert.equal(view.blindLevel,1);
  assert.equal((await(await fetch(root+'/state')).json()).blindLevel,1);
  view=await(await post({type:'undo-level',revision:view.revision},host)).json();assert.equal(view.blindLevel,0);
  assert.equal((await post({type:'finalize-game',revision:view.revision,confirm:true},host)).status,400);
  assert.equal((await post({type:'transfer-host',id:'101',revision:view.revision},host)).status,200);
  assert.equal((await (await post({type:'read'},host)).json()).role,'player');assert.equal((await post({type:'pause'},host)).status,403);assert.equal((await post({type:'read'},null,key)).status,403);
  assert.equal((await (await access(host)).json()).role,'player');assert.equal((await access(host,'pause')).status,403);assert.equal((await access(other)).status,200);
  view=await(await post({type:'read'},other)).json();assert.equal(view.host,'101');
  db.busted=['100','102','103'];view=await(await post({type:'read'},other)).json();
  assert.equal((await post({type:'finalize-game',revision:view.revision},other)).status,400);
  assert.equal((await post({type:'finalize-game',revision:view.revision,confirm:true},other)).status,200);
  assert.equal((await post({type:'finalize-game',revision:view.revision,confirm:true},other)).status,403);assert.equal(finalized,1);
  assert.equal((await(await fetch(root+'/state')).json()).status,'finished');
});

test('heads-up short BB requires only the actual all-in difference', () => {
  const h={start:[100,15],level:{sb:10,bb:20,ante:20},unit:5,d:0,moves:[]};
  const e=handEngine(h),g=e.replay(h);
  assert.equal(e.options(g).cost,5);
  e.perform(g,{type:'call'});
  assert.equal(g.log[0].title,'Колл +5');
  assert.equal(e.pot(g),30);
  assert.equal(g.stack[0],85);
});

test('level changes permit moves on the same frozen hand, but stale hand revisions are rejected', async t=>{
  let db=fixture();
  const token=table.issueLink(db), events=new EventEmitter();
  db.timer={levelEndsAt:Date.now()+10000,pausedRemainingMs:null};
  db.structure.levels.forEach(l=>l.minutes=20);
  table.update(db,begin(db));
  const server=startScoreboardServer({host:'127.0.0.1',port:0,gameEvents:events,
    getActiveGames:()=>[{ownerId:1,state:structuredClone(db)}],
    setState:(_,state)=>{db=state;events.emit('change',1,state)}, toView:s=>({hand:table.handView(s)})});
  t.after(()=>server.close());await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/t/demo-test/host';
  const post=body=>fetch(url,{method:'POST',headers:{'X-Host-Key':token},body:JSON.stringify(body)});
  const first=table.hostView(db);
  table.nextLevel(db);
  const moves={type:'moves',moves:[call],revision:first.revision,movesRevision:first.movesRevision};
  assert.equal((await post(moves)).status,200);
  assert.equal(db.blindLevel,1);
  assert.equal(db.tracker.hand.level.bb,20);
  assert.equal((await post(moves)).status,409);
});

function freshAndDelayedReentry() {
  const s=fixture();
  // Seats 100 and 101 bust on the same hand. Only 100 takes the immediate re-entry.
  knockout(s,[3],[all,call,call,fold]);
  table.update(s,{type:'advance'},reConfig);
  assert.deepEqual(s.busted.sort(),['100','101']);
  assert.deepEqual(table.hostView(s,[],reConfig).reentry.candidates.map(p=>p.entryMode),['immediate','immediate']);
  // A stale client cannot force a different mode.
  table.update(s,{type:'reentry',id:'100',entryMode:'bb'},reConfig);
  assert.equal(s.log.at(-1).entryMode,'immediate');
  assert.deepEqual(table.hostView(s).waiting,[]);
  table.update(s,fromView(s));
  const h=s.tracker.hand,g=handEngine(h).replay(h),i=s.tracker.order.indexOf('100');
  assert(g.seated.includes(i));
  assert(g.pending.includes(i));
  assert.equal(table.handView(s).pot,50);
  // Close the next hand without a bust before 101 takes the delayed re-entry.
  closeByFolds(s);
  assert.equal(table.hostView(s,[],reConfig).reentry.candidates.find(p=>p.id==='101').entryMode,'bb');
  return s;
}

test('reentry immediately after bust automatically participates; delayed reentry waits for BB',()=>{
  const s=freshAndDelayedReentry();
  table.update(s,{type:'reentry',id:'101',entryMode:'immediate'},reConfig);
  assert.equal(s.log.at(-1).entryMode,'bb');
  assert.deepEqual(table.hostView(s).waiting,['101']);
  assert.equal(s.tracker.stacks['101'],2000);
  table.update(s,fromView(s));
  let g=handEngine(s.tracker.hand).replay(s.tracker.hand),i=s.tracker.order.indexOf('101');
  assert(!g.seated.includes(i));
  assert.equal(g.stack[i],2000);
  assert.equal(table.handView(s).pot,50);
  closeByFolds(s);
  table.update(s,fromView(s));
  assert.equal(table.handView(s).bb,'101');
  assert.equal(table.handView(s).stack['101'],1960);
  assert.deepEqual(table.hostView(s).waiting,[]);
  assert.equal(s.rebuys['101'],1);
});

test('undo of immediate and delayed reentry restores eliminated stack and waiting state',()=>{
  const immediate=fixture();
  knockout(immediate,[3]);
  table.update(immediate,{type:'advance'},reConfig);
  const delayed=freshAndDelayedReentry();
  for(const [s,id] of [[immediate,'100'],[delayed,'101']]){
    table.update(s,{type:'reentry',id},reConfig);
    table.update(s,fromView(s));
    table.update(s,{type:'undo-event'},reConfig);
    assert(s.busted.includes(id));
    assert.equal(s.tracker.stacks[id],0);
    assert.equal(s.rebuys[id],0);
    assert.deepEqual(table.hostView(s).waiting,[]);
  }
});

function reportedSidePotHand() {
  const h={n:1,start:[2000,5430,500,2000,2000,2000,2000,2000,2000],d:2,sitOut:[3],
    level:{sb:20,bb:40,ante:40},unit:10,
    moves:['call','call','call','call','all','call','fold','fold','fold','fold','fold','call'].map(type=>({type}))};
  return h;
}

test('reported three-player all-in: Sasha wins the main and side pot in a single decision',()=>{
  const h=reportedSidePotHand(), e=handEngine(h);
  const g=e.replay(h);
  assert.deepEqual(g.parts.map(p=>p.value),[1720,3000]);
  assert.equal(e.pot(g),4720);
  assert.equal(g.stack[1],3430);
  const done=e.replay(h,[...h.moves,{win:[1],potIndex:0}]);
  assert.equal(done.stage,'done');
  assert.equal(done.stack[1],8150);
  assert.deepEqual(done.win.slice(0,3),[0,4720,0]);
  assert.deepEqual(done.parts.map(p=>p.winners),[[1],[1]]);
  assert.equal(e.pot(done),0);
  assert.equal(e.replay(h).stage,'show'); // undo once restores both banks
  const oldPartial={...h,moves:[...h.moves,{win:[1]}]};
  assert.equal(e.replay(oldPartial).stage,'done'); // already open from the older panel
});

test('a short-stack main pot winner does not determine the side pot; tied winners determine it when eligible',()=>{
  const h=reportedSidePotHand(),e=handEngine(h);
  const short=e.replay(h,[...h.moves,{win:[2],potIndex:0}]);
  assert.equal(short.stage,'show');
  assert.equal(short.potIndex,1);
  assert.deepEqual(short.parts[1].eligible,[0,1]);
  const done=e.replay(h,[...h.moves,{win:[2],potIndex:0},{win:[1],potIndex:1}]);
  assert.equal(done.stage,'done');
  assert.deepEqual(done.win.slice(0,3),[0,3000,1720]);
  const tie=e.replay(h,[...h.moves,{win:[1,2],potIndex:0}]);
  assert.equal(tie.stage,'done');
  assert.deepEqual(tie.win.slice(0,3),[0,3860,860]);
  const tieBoth=e.replay(h,[...h.moves,{win:[0,1],potIndex:0}]);
  assert.equal(tieBoth.stage,'done');
  assert.deepEqual(tieBoth.win.slice(0,3),[2360,2360,0]);
});

test('indexed decisions skip inferred intermediate side pots and resume at the next undecided pot',()=>{
  const h={start:[100,200,300,400,500],d:0,level:{sb:10,bb:20,ante:0},unit:10,
    moves:Array.from({length:5},()=>({type:'all'}))};
  const e=handEngine(h),g=e.replay(h,[...h.moves,{win:[1],potIndex:0}]);
  assert.equal(g.stage,'show');
  assert.equal(g.potIndex,2);
  assert.deepEqual(g.parts[2].eligible,[2,3,4]);
  const done=e.replay(h,[...h.moves,{win:[1],potIndex:0},{win:[3],potIndex:2}]);
  assert.equal(done.stage,'done');
  assert.deepEqual(done.parts.map(p=>p.winners),[[1],[1],[3],[3]]);
  assert.equal(done.stack.reduce((a,b)=>a+b,0),1500);
});

test('new decisions cannot give an inferred side pot to a different player; legacy recorded history remains readable',()=>{
  const h=reportedSidePotHand(),s=fixture(9);
  s.tracker={order:Object.keys(s.players),hand:h};
  const before=structuredClone(s);
  for (const extra of [{win:[0],potIndex:1},{win:[0]}]) {
    assert.throws(()=>table.update(s,{type:'moves',moves:[...h.moves,{win:[1],potIndex:0},extra]}),/Банк уже распределён/);
    assert.deepEqual(s,before);
  }
  table.update(s,{type:'moves',moves:[...h.moves,{win:[1],potIndex:0}]});
  assert.equal(table.handView(s).stage,'done');
  assert.equal(table.handView(s).stack['101'],8150);
  const old=handEngine(h).replay(h,[...before.tracker.hand.moves,{win:[1]},{win:[0]}]);
  assert.deepEqual(old.win.slice(0,3),[3000,1720,0]);
});


test('current-hand reentry excludes earlier busts; server rejects stale or mismatched entry mode',()=>{
  const s=freshAndDelayedReentry();
  table.update(s,fromView(s));
  const h=s.tracker.hand,e=handEngine(h),g=e.replay(h),moves=[];
  const loser=s.tracker.order.indexOf('100'), winner=s.tracker.order.indexOf('103');
  // 103 has the large stack from hand 1; race it against 100 while 102 folds.
  while(g.stage==='play') {
    const m=g.actor===winner ? (g.high < g.put[winner]+g.stack[winner] ? all : call) : g.actor===loser ? call : fold;
    moves.push(m);e.perform(g,m);
  }
  assert.equal(g.stage,'show');
  while(g.stage==='show'){const m={win:[winner],potIndex:g.potIndex};moves.push(m);e.perform(g,m);}
  table.update(s,{type:'moves',moves});
  table.update(s,{type:'advance'},reConfig);
  let v=table.hostView(s,[],reConfig);
  assert.deepEqual(v.roundBreak.eliminated,['100']);
  assert.deepEqual(v.roundBreak.eligible,['100']);
  assert.deepEqual(v.reentry.candidates.filter(p=>p.entryMode==='immediate').map(p=>p.id),['100']);
  assert.deepEqual(v.reentry.candidates.filter(p=>p.entryMode==='bb').map(p=>p.id),['101']);
  const before=structuredClone(s);
  assert.throws(()=>table.update(s,{type:'reentry',id:'101',expectedEntryMode:'immediate'},reConfig),/Условия входа изменились/);
  assert.throws(()=>table.update(s,{type:'reentry',id:'100',expectedEntryMode:'bb'},reConfig),/Условия входа изменились/);
  assert.deepEqual(s,before);
  table.update(s,{type:'reentry',id:'101',expectedEntryMode:'bb'},reConfig);
  assert.deepEqual(table.hostView(s).waiting,['101']);
  table.update(s,{type:'reentry',id:'100',expectedEntryMode:'immediate'},reConfig);
  assert.deepEqual(table.hostView(s).waiting,['101']);
  assert.equal(s.tracker.stacks['100'],2000);
  assert.equal(s.tracker.stacks['101'],2000);
  assert.equal(table.hostView(s,[],reConfig).reentry.candidates.length,0);
  table.update(s,fromView(s));
  const next=table.handView(s), replay=handEngine(s.tracker.hand).replay(s.tracker.hand);
  assert(replay.seated.includes(s.tracker.order.indexOf('100')));
  assert.equal(replay.seated.includes(s.tracker.order.indexOf('101')), next.bb==='101');
});


test('universal undo reopens a settled hand before its last action, including after reload',()=>{
  const s=fixture();
  table.update(s,begin(s));
  const h=s.tracker.hand;
  h.moves=[fold,fold,fold];
  assert.equal(handEngine(h).replay(h).stage,'done');
  table.update(s,{type:'advance'},reConfig);
  assert.equal(s.tracker.hand.n,2);
  assert(table.hostView(s).canUndoLast);
  const reopened=structuredClone(s);
  table.update(reopened,{type:'undo-last'},reConfig);
  assert.equal(reopened.handHistory.length,0);
  assert.equal(reopened.tracker.hand.n,1);
  assert.deepEqual(reopened.tracker.hand.moves,[fold,fold]);
  assert.equal(handEngine(reopened.tracker.hand).replay(reopened.tracker.hand).stage,'play');
  table.update(reopened,{type:'undo-last'},reConfig);
  table.update(reopened,{type:'undo-last'},reConfig);
  assert.deepEqual(reopened.tracker.hand.moves,[]);
  assert(!table.hostView(reopened).canUndoLast);
  assert.throws(()=>table.update(reopened,{type:'undo-last'},reConfig));
});

test('universal undo after knockout and auto-dealt reentry restores the reentry screen then the last award',()=>{
  const s=fixture();knockout(s);
  const before=structuredClone(s.tracker.hand.moves);
  table.update(s,{type:'advance'},reConfig);
  assert.equal(s.hostBreak.reason,'reentry');
  assert(table.hostView(s).canUndoLast);
  table.update(s,{type:'reentry',id:'103'},reConfig);
  table.update(s,fromView(s));
  assert.equal(s.tracker.hand.n,2);
  table.update(s,{type:'undo-last'},reConfig);
  assert.equal(s.tracker.hand,null);
  assert.equal(s.hostBreak.reason,'reentry');
  assert.equal(s.rebuys['103'],0);
  assert(s.busted.includes('103'));
  table.update(s,{type:'undo-last'},reConfig);
  assert.equal(s.tracker.hand.n,1);
  assert.equal(s.handHistory.length,0);
  assert.deepEqual(s.tracker.hand.moves,before.slice(0,-1));
  assert.deepEqual(s.busted,[]);
  assert.equal(s.knockouts['100'],0);
  assert.equal(s.hostBreak,null);
  assert.equal(handEngine(s.tracker.hand).replay(s.tracker.hand).stage,'show');
});

test('universal undo orders level changes and hand moves, survives reload and pause',()=>{
  const s=fixture();s.structure.levels=[{...level,minutes:20},{sb:20,bb:40,ante:40,minutes:20},{sb:40,bb:80,ante:80,minutes:20}];
  s.timer={levelEndsAt:Date.now()+100000,pausedRemainingMs:null};
  table.update(s,begin(s));
  table.update(s,{type:'moves',moves:[call]});
  table.update(s,{type:'level'});
  assert.equal(table.hostView(s).undoLastKind,'level');
  table.update(s,{type:'moves',moves:[call,call]});
  assert.equal(table.hostView(s).undoLastKind,'move');
  table.update(s,{type:'moves',moves:[call]});
  assert.equal(table.hostView(s).undoLastKind,'level');
  table.update(s,{type:'pause'});
  table.update(s,{type:'undo-last'});
  assert.equal(s.blindLevel,0);assert.equal(s.tracker.hand.moves.length,1);
  table.update(s,{type:'undo-last'});assert.equal(s.tracker.hand.moves.length,0);assert(table.isPaused(s));
  assert.throws(()=>table.update(s,{type:'undo-last'}));
  table.update(s,{type:'resume'});assert.equal(s.tracker.hand.moves.length,0);
});
test('restart-hand restarts the same active hand, without reseating or applying changed blinds',()=>{
  const s=fixture();table.update(s,begin(s));const initial=structuredClone(s.tracker.hand);
  table.update(s,{type:'moves',moves:[call,call]});table.update(s,{type:'level'});
  table.update(s,{type:'restart-hand'});
  assert.equal(s.tracker.hand.n,initial.n);assert.deepEqual(s.tracker.hand.level,initial.level);
  assert.deepEqual(s.tracker.hand.start,initial.start);assert.equal(s.tracker.hand.d,initial.d);
  assert.deepEqual(s.tracker.hand.moves,[]);assert.equal(s.handHistory?.length||0,0);
  assert.equal(handEngine(s.tracker.hand).replay(s.tracker.hand).stage,'play');
});

test('live physical shift cannot jump an occupied seat, preserves cards, order and blind rotation',()=>{
  const s=fixture();table.update(s,begin(s));
  const before=structuredClone(s.tracker.hand);
  assert.throws(()=>table.update(s,{type:'move-seat',id:'101',to:4}));
  // First occupied player can slide counter-clockwise into the vacant end of the ring.
  table.update(s,{type:'move-seat',id:'100',to:9});
  assert.equal(s.hostSeats[9],'100');assert.deepEqual(s.tracker.hand,before);assert.equal(table.hostView(s).undoLastKind,'event');
  table.update(s,{type:'undo-last'});assert.equal(s.hostSeats[0],'100');
  table.update(s,{type:'move-seat',id:'100',to:9});table.update(s,{type:'moves',moves:[fold,fold,fold]});
  table.update(s,{type:'advance'},reConfig);
  assert.deepEqual(s.tracker.order,['101','102','103','100']);
  assert.equal(table.handView(s).bb,'103');assert.equal(s.tracker.hand.n,2);
});
test('late addition during play waits for physical BB and can be undone without changing bets',()=>{
  const s=fixture();table.update(s,begin(s));table.update(s,{type:'moves',moves:[call]});
  const handBefore=structuredClone(s.tracker.hand);table.update(s,{type:'join-next',id:'104',seat:5},reConfig);
  assert.deepEqual(s.tracker.hand,handBefore);assert.deepEqual(s.tracker.order,['100','101','102','103']);
  assert.equal(table.handView(s).stack['104'],2000);assert.deepEqual(table.hostView(s).waiting,['104']);
  assert.equal(table.hostView(s).undoLastKind,'event');
  table.update(s,{type:'undo-last'},reConfig);assert(!s.players['104']);assert.deepEqual(s.tracker.hand,handBefore);
  table.update(s,{type:'join-next',id:'104',seat:5},reConfig);
  table.update(s,{type:'moves',moves:[call,fold,fold,call]});
  // Settle by the ordinary engine and ensure new player never participates in the old hand.
  let cur=s.tracker.hand,e=handEngine(cur),g=e.replay(cur);
  const moves=cur.moves.slice();
  while(g.stage==='play'){const m=e.options(g).due?fold:{type:'call',check:true};moves.push(m);e.perform(g,m);}
  if(g.stage==='show') moves.push({win:[g.parts[g.potIndex].eligible[0]],potIndex:g.potIndex});
  table.update(s,{type:'moves',moves});table.update(s,{type:'advance'},reConfig);
  assert(s.tracker.order.includes('104'));assert.equal(s.handHistory[0].order.includes('104'),false);
  assert.equal(s.tracker.hand.n,2);assert(table.hostView(s).canUndoLast);
  table.update(s,{type:'undo-last'},reConfig);
  assert.equal(s.tracker.hand.n,1);assert.equal(s.tracker.hand.start.length,4);assert.equal(s.tracker.stacks['104'],2000);assert(s.hostWaiting.includes('104'));
});


test('universal undo on pause restores the previous action without resuming either clock',()=>{
  const s=fixture();s.timer={levelEndsAt:Date.now()+100000,pausedRemainingMs:null};table.update(s,begin(s));
  table.update(s,{type:'moves',moves:[call]});const frozen=Date.now();table.setPaused(s,true,frozen);const remaining=s.timer.pausedRemainingMs;
  assert(table.hostView(s).canUndoWhilePaused);table.update(s,{type:'undo-last'});assert.equal(s.tracker.hand.moves.length,0);assert.equal(s.timer.pausedRemainingMs,remaining);assert.equal(s.tracker.hand.at,frozen);assert(table.isPaused(s));
  assert.throws(()=>table.update(s,{type:'moves',moves:[call]}));table.setPaused(s,false,frozen+2000);assert.equal(s.tracker.hand.at,frozen+2000);
});


test('a previously busted player can re-enter mid-hand without touching bets and undo stays chronological',()=>{
  const s=freshAndDelayedReentry();table.update(s,fromView(s));
  table.update(s,{type:'moves',moves:[call]});const frozen=structuredClone(s.tracker.hand), pot=table.handView(s).pot,actor=table.handView(s).actor;
  assert.equal(table.hostView(s,[],reConfig).reentry.candidates.find(p=>p.id==='101').entryMode,'bb');
  const denied=structuredClone(s);assert.throws(()=>table.update(s,{type:'reentry',id:'101',expectedEntryMode:'immediate'},reConfig));assert.deepEqual(s,denied);
  table.update(s,{type:'reentry',id:'101',expectedEntryMode:'bb'},reConfig);assert.deepEqual(s.tracker.hand,frozen);assert.equal(table.handView(s).actor,actor);assert.equal(table.handView(s).pot,pot);assert.equal(table.handView(s).stack['101'],2000);assert(s.hostWaiting.includes('101'));assert.equal(table.hostView(s).undoLastKind,'event');
  table.update(s,{type:'undo-last'},reConfig);assert(s.busted.includes('101'));assert.equal(s.tracker.stacks['101'],0);assert.deepEqual(s.tracker.hand,frozen);
  table.update(s,{type:'reentry',id:'101',expectedEntryMode:'bb'},reConfig);
  const h=s.tracker.hand,e=handEngine(h),g=e.replay(h),moves=h.moves.slice();while(g.stage==='play'){const m=e.options(g).due?fold:{type:'call',check:true};moves.push(m);e.perform(g,m);}if(g.stage==='show'){while(g.stage==='show'){const m={win:[g.parts[g.potIndex].eligible[0]],potIndex:g.potIndex};moves.push(m);e.perform(g,m);}}
  table.update(s,{type:'moves',moves});const n=h.n;table.update(s,{type:'advance'},reConfig);assert.equal(s.tracker.hand.n,n+1);assert.equal(s.tracker.stacks['101'],2000);assert.equal(s.rebuys['101'],1);
  table.update(s,{type:'undo-last'},reConfig);assert.equal(s.tracker.hand.n,n);assert(s.hostWaiting.includes('101'));assert.equal(table.handView(s).stack['101'],2000);assert.equal(s.tracker.hand.start[s.tracker.order.indexOf('101')],0);
});
