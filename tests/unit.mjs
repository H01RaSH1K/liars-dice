const mem = new Map();
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
};

const root = new URL('../js/', import.meta.url).href;
const { BUILD } = await import(root + 'version.js');
const V = '?v=' + BUILD;
const { Game, countMatching } = await import(root + 'engine.js' + V);
const { pAtLeast, pExactly, bidOdds, optionsByFace } = await import(root + 'probs.js' + V);
const store = await import(root + 'store.js' + V);
const { simulate } = await import(root + 'report.js' + V);

let fails = 0, passes = 0;
function ok(cond, msg) { if (cond) passes++; else { fails++; console.log('FAIL:', msg); } }
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`); }
function near(a, b, msg, tol = 1e-9) { ok(Math.abs(a - b) <= tol, `${msg}: got ${a} expected ${b}`); }

function mk(names = ['H', 'A', 'B'], dice) {
  const g = new Game(names);
  g.events = [];
  g.roundNo = 1;
  g.bids = [];
  g.palifico = false;
  g.roundOver = false;
  g.result = null;
  g.current = 0;
  if (dice) dice.forEach((d, i) => { g.players[i].dice = d; g.players[i].diceCount = d.length; });
  return g;
}

{
  const g = mk(['H', 'A', 'B'], [[1, 2, 3, 4, 5], [2, 2, 3, 6, 6], [1, 1, 4, 5, 6]]);
  ok(!g.isLegalBid(1, 1), 'opening on ones illegal');
  ok(g.isLegalBid(1, 2), 'opening 1x2 legal');
  ok(!g.isLegalBid(16, 2), 'over total illegal');
  ok(!g.isLegalBid(NaN, 3), 'NaN illegal');
  ok(!g.isLegalBid(2.5, 3), 'fraction illegal');
  g.bids.push({ player: 0, quantity: 4, face: 3 });
  ok(g.isLegalBid(4, 4), '4x3 -> 4x4');
  ok(!g.isLegalBid(4, 2), '4x3 -> 4x2 illegal');
  ok(!g.isLegalBid(4, 3), 'same bid illegal');
  ok(g.isLegalBid(5, 2), '4x3 -> 5x2');
  ok(g.isLegalBid(2, 1), '4x3 -> 2x1 (half up)');
  ok(!g.isLegalBid(1, 1), '4x3 -> 1x1 illegal');
  g.bids.push({ player: 1, quantity: 5, face: 3 });
  ok(g.isLegalBid(3, 1), '5x3 -> 3x1');
  ok(!g.isLegalBid(2, 1), '5x3 -> 2x1 illegal');
  g.bids.push({ player: 2, quantity: 3, face: 1 });
  ok(g.isLegalBid(4, 1), '3x1 -> 4x1');
  ok(g.isLegalBid(7, 2), '3x1 -> 7x2');
  ok(!g.isLegalBid(6, 6), '3x1 -> 6x6 illegal');
  eq(g.minLegal(5), 7, 'minLegal after ones');
  eq(g.minLegal(1), 4, 'minLegal ones after ones');
}
{
  const g = mk(['H', 'A'], [[3], [2, 4, 4, 5, 6]]);
  g.palifico = true;
  ok(g.isLegalBid(1, 1), 'palifico open on ones');
  g.bids.push({ player: 0, quantity: 2, face: 4 });
  ok(g.isLegalBid(3, 4), 'palifico raise qty');
  ok(!g.isLegalBid(2, 5), 'palifico face change illegal');
  ok(!g.isLegalBid(3, 5), 'palifico face change with qty illegal');
  ok(!g.isLegalBid(1, 1), 'palifico to ones illegal');
  eq(g.countOnTable(4), 2, 'palifico ones not wild');
}

{
  const g = mk(['H', 'A', 'B'], [[1, 2, 3, 4, 5], [2, 2, 3, 6, 6], [1, 1, 4, 5, 6]]);
  g.act(0, 'bid', 5, 2);
  g.act(1, 'call');
  eq(g.result.actual, 6, 'count of twos with wild');
  eq(g.result.loser, 1, 'caller loses when bid true');
  eq(g.players[1].diceCount, 4, 'caller lost a die');
  eq(g.result.starter, 1, 'loser starts');
}
{
  const g = mk(['H', 'A', 'B'], [[1, 2, 3, 4, 5], [2, 2, 3, 6, 6], [1, 1, 4, 5, 6]]);
  g.act(0, 'bid', 7, 2);
  g.act(1, 'call');
  eq(g.result.loser, 0, 'bidder loses when bid false');
}
{
  const g = mk(['H', 'A', 'B'], [[1, 2, 3, 4], [2, 2, 3, 6, 6], [1, 1, 4, 5, 6]]);
  g.act(0, 'bid', 5, 2);
  g.current = 0;
  g.bids[0].player = 2;
  g.act(0, 'exact');
  eq(g.result.success, false, 'exact miss (6 twos)');
  eq(g.players[0].diceCount, 3, 'exact miss loses die');
}
{
  const g = mk(['H', 'A', 'B'], [[1, 2, 3, 4], [2, 2, 3, 6, 6], [1, 1, 4, 5, 6]]);
  g.act(0, 'bid', 6, 2);
  g.act(1, 'exact');
  eq(g.result.success, true, 'exact hit');
  eq(g.players[1].diceCount, 5, 'exact hit at max keeps 5');
  eq(g.result.loser, null, 'no loser on exact hit');
  eq(g.result.starter, 1, 'exact caller starts');
}
{
  const g = mk(['H', 'A', 'B'], [[1, 2, 3, 4], [2, 2, 3, 6], [1, 1, 4, 5, 6]]);
  g.act(0, 'bid', 6, 2);
  g.act(1, 'exact');
  eq(g.players[1].diceCount, 5, 'exact hit regains die');
}
{
  const g = mk(['H', 'A', 'B'], [[2, 3], [4], [5, 5]]);
  g.act(0, 'bid', 1, 6);
  g.act(1, 'call');
  eq(g.players[0].diceCount, 1, 'H down to 1');
  eq(g.result.palificoNext, true, 'palifico next');
  g.nextRound();
  ok(g.palifico, 'palifico round started');
  eq(g.current, 0, 'palifico player starts');
  g.players[0].dice = [6]; g.players[1].dice = [4]; g.players[2].dice = [5, 5];
  g.act(0, 'bid', 2, 6);
  g.act(1, 'call');
  eq(g.players[0].diceCount, 0, 'H eliminated');
  ok(g.winner === null, 'no winner yet');
  g.nextRound();
  eq(g.current, 1, 'starter skips eliminated player');
  ok(!g.palifico, 'no palifico after elimination');
  g.players[1].dice = [4]; g.players[2].dice = [5, 5];
  g.act(1, 'bid', 1, 4);
  g.act(2, 'call');
  eq(g.players[2].diceCount, 1, 'B down to 1');
  eq(g.result.palificoNext, true, 'B palifico');
  g.nextRound();
  g.players[1].dice = [3]; g.players[2].dice = [3];
  g.act(2, 'bid', 1, 3);
  ok(!g.isLegalBid(1, 4), 'palifico face locked');
  g.act(1, 'bid', 2, 3);
  g.act(2, 'call');
  eq(g.result.actual, 2, 'two threes');
  eq(g.players[2].diceCount, 0, 'B eliminated');
  eq(g.winner, 1, 'A wins');
  ok(!g.players[1].hadPalifico, 'A started at 1 die without losing, so no palifico flag');
}
{
  const g = mk(['H', 'A', 'B'], [[2, 3], [4, 4, 4], [5, 5, 5]]);
  g.players[0].hadPalifico = true;
  g.act(0, 'bid', 1, 6);
  g.act(1, 'call');
  eq(g.result.palificoNext, false, 'palifico only once');
}

near(pAtLeast(5, 3, 1 / 3), 0.20987654320987656, 'P(>=3 of 5, 1/3)');
near(pAtLeast(4, 2, 1 / 6), 0.13194444444444445, 'P(>=2 of 4, 1/6)');
near(pExactly(5, 2, 1 / 3), 0.32921810699588477, 'P(=2 of 5, 1/3)');
near(pAtLeast(10, 0, 1 / 3), 1, 'k<=0');
near(pAtLeast(3, 4, 1 / 3), 0, 'k>n');
{
  const g = mk(['H', 'A'], [[1, 4, 4, 5, 6], [1, 2, 3, 4, 5]]);
  const o = bidOdds(g, 0, 4, 4);
  eq(o.own, 3, 'own fours with wild');
  near(o.true, pAtLeast(5, 1, 1 / 3), 'bidOdds true');
  const opts = optionsByFace(g, 0);
  ok(opts.every(x => g.isLegalBid(x.q, x.f)), 'options all legal');
  ok(!opts.some(x => x.f === 1), 'no ones on opening');
  ok(opts.filter(x => x.f === 4).length >= 2, 'several points for fours');
}

{
  const g = mk(['Данила', 'Рокко', 'Ингрид'], [[1, 2, 3, 4, 5], [2, 2, 3, 6, 6], [1, 1, 4, 5, 6]]);
  g.act(0, 'bid', 3, 2);
  g.act(1, 'bid', 9, 4);
  g.act(2, 'call');
  store.recordRound(g, 'G1');
  const S = store.computeStats();
  eq(S['Рокко'].bids, 1, 'Рокко bids');
  eq(S['Рокко'].bluffs, 1, 'Рокко bluffed 9x4');
  eq(S['Рокко'].bidsFalse, 1, '9x4 false');
  eq(S['Ингрид'].calls, 1, 'Ингрид called');
  eq(S['Ингрид'].callsWon, 1, 'Ингрид call won');
  eq(S['Данила'].opens, 1, 'Данила opened');
  const d = store.dossierFor(['Рокко', 'Данила']);
  ok(d.includes('данных почти нет'), 'small sample note');
  const mm = store.memorable(['Рокко', 'Ингрид', 'Данила'], 'G1', 3);
  ok(mm.length >= 1, 'memorable moment found: ' + JSON.stringify(mm));
  ok(mm.some(x => x.includes('Рокко попался на ставке')), 'bluff moment phrased');
  eq(store.vf('Ингрид', 'поймал', 'поймала'), 'поймала', 'gender female');
  eq(store.vf('Данила', 'поймал', 'поймала'), 'поймал', 'human default male');
  const merged = store.mergeData({ rounds: [{ id: 'a', ts: 2 }], calls: [] }, { rounds: [{ id: 'a', ts: 2 }, { id: 'b', ts: 1 }], calls: [] });
  eq(merged.rounds.map(r => r.id), ['b', 'a'], 'merge dedup + sort');
}

{
  const L = (a, b, c, d) => [[a, 2000], [b, 1000], [c, 500], [d, 500]];
  const base = { model: 'claude-haiku-5-5', in: 4000, cw: 0, cr: 0, out: 50, bps: '', ttl: '5m' };
  const calls = [
    { ...base, ts: 0, L: L('R', 'P1', 'D1', 's1') },
    { ...base, ts: 10e3, L: L('R', 'P1', 'D1', 's2') },
    { ...base, ts: 20e3, L: L('R', 'P2', 'D2', 's3') },
    { ...base, ts: 20e3 + 400e3, L: L('R', 'P1', 'D3', 's4') },
  ];
  const M = 0.10;
  const none = simulate(calls, '', '5m');
  near(none.cost, (4 * 4000 * M) / 1e6, 'no cache cost');
  const s12 = simulate(calls, '12', '5m');
  const expected = (1000 * M + 3000 * M * 1.25 + 1000 * M + 3000 * M * 0.1 + 1000 * M + 2000 * M * 0.1 + 1000 * M * 1.25 + 1000 * M + 3000 * M * 1.25) / 1e6;
  near(s12.cost, expected, 'sim 12/5m');
  const s12h = simulate(calls, '12', '1h');
  const expectedH = (1000 * M + 3000 * M * 2 + 1000 * M + 3000 * M * 0.1 + 1000 * M + 2000 * M * 0.1 + 1000 * M * 2 + 1000 * M + 3000 * M * 0.1) / 1e6;
  near(s12h.cost, expectedH, 'sim 12/1h');
  const short = [{ ...base, ts: 0, in: 400, L: [['R', 100], ['P', 100], ['D', 100], ['s', 100]] }];
  const sShort = simulate(short, '123', '5m');
  near(sShort.cost, (400 * M) / 1e6, 'below min cache = plain');
}

{
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push({ url, headers: init.headers, body });
    const forced = body.tool_choice?.type === 'tool' ? body.tool_choice.name : body.messages[0].content.includes('Что произошло:') ? 'react' : 'move';
    const input = forced === 'react' ? { say: 'Ну-ну, посмотрим.' } : { action: 'bid', quantity: 99, face: 3, say: 'Держись!' };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'tool_use', name: forced, input }], usage: { input_tokens: 300, cache_creation_input_tokens: 1500, cache_read_input_tokens: 0, output_tokens: 40 }, stop_reason: 'tool_use' }) };
  };
  const { botMove, botReact } = await import(root + 'bot.js' + V);
  const g = mk(['Данила', 'Рокко', 'Ингрид'], [[1, 2, 3, 4, 5], [2, 2, 3, 6, 6], [1, 1, 4, 5, 6]]);
  g.current = 1;
  const settings = { ...store.DEFAULTS, apiKey: 'k', cacheBps: '123', cacheTtl: '5m', effort: 'off' };
  const mv = await botMove(g, 1, settings, { gid: 'G', talk: true, recent: '', mine: [], moments: [] });
  eq(mv.fallback, true, 'illegal 99x3 -> fallback');
  ok(g.isLegalBid(mv.quantity, mv.face) || mv.action !== 'bid', 'fallback legal');
  eq(mv.say, 'Держись!', 'say kept on fallback');
  const b0 = bodies[0];
  ok(!('temperature' in b0.body), 'no temperature');
  eq(b0.body.tool_choice, { type: 'tool', name: 'move' }, 'forced move when effort off');
  ok(!b0.body.output_config, 'no effort when off');
  eq(b0.body.system.map(s => !!s.cache_control), [true, true, true], 'three breakpoints');
  eq(b0.headers['anthropic-dangerous-direct-browser-access'], 'true', 'browser header');
  eq(b0.body.tools.map(t => t.name), ['move', 'react'], 'both tools always');
  const s2 = { ...settings, effort: 'medium', cacheBps: '12', cacheTtl: '1h' };
  await botMove(g, 1, s2, { gid: 'G', talk: false, recent: '', mine: [], moments: [] });
  const b1 = bodies[1];
  eq(b1.body.tool_choice, { type: 'auto' }, 'auto tool choice when thinking');
  eq(b1.body.output_config, { effort: 'medium' }, 'effort set');
  eq(b1.body.system.map(s => s.cache_control?.ttl || null), ['1h', '1h', null], '1h ttl on two breakpoints');
  ok(b1.body.messages[0].content.includes('промолчи'), 'silence instruction when talk false');
  const say = await botReact(g, 1, 'Тест события', s2, { gid: 'G', recent: '', mine: [], moments: [] });
  eq(say, 'Ну-ну, посмотрим.', 'react returns say');
  eq(bodies[2].body.tool_choice, { type: 'auto' }, 'sonnet talk uses auto tool choice');
  eq(bodies[2].body.thinking, { type: 'between_tools' }, 'sonnet talk uses quiet thinking');
  eq(bodies[1].body.model, 'claude-haiku-5-5', 'moves on move model');
  eq(bodies[2].body.model, 'claude-sonnet-5-5', 'talk on talk model by default');
  await botReact(g, 1, 'Тест', { ...s2, talkModel: 'claude-haiku-5-5' }, { gid: 'G', recent: '', mine: [], moments: [] });
  eq(bodies[3].body.tool_choice, { type: 'tool', name: 'react' }, 'haiku talk forced');
  ok(!('thinking' in bodies[3].body), 'haiku talk without thinking field');
  eq(bodies[2].body.output_config, { effort: 'medium' }, 'same effort on react keeps cache');
  eq(JSON.stringify(bodies[2].body.system), JSON.stringify(bodies[1].body.system), 'react shares system prefix with move');
  const calls = store.getData().calls;
  eq(calls.length, 4, 'four calls logged');
  ok(calls.every(c => c.L && c.L.length === 4), 'layers logged');
  eq(calls[0].L[0][0], calls[1].L[0][0], 'rules hash stable');
  ok(calls[0].fb === true, 'fallback flagged');
}

{
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'tool_use', name: 'move', input: { action: 'exact' } }], usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 }, stop_reason: 'tool_use' }) };
  };
  const { botMove } = await import(root + 'bot.js' + V);
  const g = mk(['Данила', 'Кэндзи'], [[2, 5], [1, 1, 1, 4]]);
  g.act(0, 'bid', 1, 3);
  const settings = { ...store.DEFAULTS, apiKey: 'k', effort: 'off' };
  const mv = await botMove(g, 1, settings, { gid: 'G', talk: false, recent: '', mine: [], moments: [] });
  ok(mv.action !== 'exact', 'hopeless exact replaced: ' + JSON.stringify(mv));
  eq(mv.fallback, true, 'hopeless flagged as fallback');
  ok(bodies[0].messages[0].content.includes('«Ровно» сейчас проиграет наверняка'), 'exact warning in state');
  ok(bodies[0].messages[0].content.includes('«Не верю» проиграет наверняка'), 'call warning in state');
  ok(store.getData().calls.some(c => c.hopeless === 'exact'), 'hopeless logged');
}

{
  const seen = [];
  let first = true;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push(body);
    if (first && body.tool_choice?.type === 'tool') {
      first = false;
      return { ok: false, status: 400, json: async () => ({ error: { message: 'tool_choice: type "tool" and "any" are not supported for this model.' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: '«Ну-ну, посмотрим.»' }], usage: { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 3 }, stop_reason: 'end_turn' }) };
  };
  const { botReact } = await import(root + 'bot.js' + V);
  const g = mk(['Данила', 'Рокко'], [[2, 5], [1, 1, 4]]);
  const say = await botReact(g, 1, 'Данила написал за столом: привет', { ...store.DEFAULTS, apiKey: 'k', talkModel: 'claude-opus-5-5' }, { gid: 'G', recent: '', mine: [], moments: [], addressed: true });
  eq(say, 'Ну-ну, посмотрим.', 'text reply used when no tool call');
  eq(seen.length, 2, 'retried once after tool_choice rejection');
  eq(seen[1].tool_choice, { type: 'auto' }, 'switched to auto after rejection');
}

{
  const { extractSay, cleanSay } = await import(root + 'bot.js' + V);
  const ex = t => cleanSay(extractSay(t, 'Зара'));
  eq(ex('react say: Ну что ты, не наговаривай на себя... хотя да.'), 'Ну что ты, не наговаривай на себя... хотя да.', 'pseudo call prefix stripped');
  eq(ex('react\nsay: Ну что ты.'), 'Ну что ты.', 'multiline pseudo call');
  eq(ex('Зара: Ну и ну.'), 'Ну и ну.', 'own name prefix stripped');
  eq(ex('{"say": "Смело"}'), 'Смело', 'json say');
  eq(ex('react({"say": "Смело"})'), 'Смело', 'call-style json say');
  eq(ex('<say>Ну-ну</say>'), 'Ну-ну', 'tagged say');
  eq(ex('Данила подкалывает. Отвечу коротко.\n\nНу что ты, держись.'), 'Ну что ты, держись.', 'reasoning before reply dropped');
  eq(ex('Ну что ты, держись.\n\n(Зара усмехается)'), 'Ну что ты, держись.', 'stage direction line dropped');
  eq(ex('*усмехается* Ну-ну, посмотрим)'), 'Ну-ну, посмотрим)', 'inline stage direction dropped');
  eq(ex('**Ну что ты**'), 'Ну что ты', 'bold kept as text');
  eq(ex('(молчит)'), '', 'silence');
  eq(ex('Смешно :)'), 'Смешно :)', 'smiley kept');
  eq(ex('Ага: держи карман шире'), 'Ага: держи карман шире', 'colon inside speech kept');
}

{
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'react say: Ну что ты, не наговаривай на себя.' }], usage: { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 3 }, stop_reason: 'end_turn' }) };
  };
  const { botReact } = await import(root + 'bot.js' + V);
  const g = mk(['Данила', 'Казимир', 'Рокко'], [[2, 5], [6, 6, 1], [3, 4]]);
  g.act(0, 'bid', 2, 3);
  g.act(1, 'bid', 4, 6);
  const ctx = { gid: 'G', recent: '', mine: [], moments: [], addressed: true };
  const say = await botReact(g, 1, 'Данила написал за столом: 4 шестёрки на 4 костях?', { ...store.DEFAULTS, apiKey: 'k' }, ctx);
  eq(say, 'Ну что ты, не наговаривай на себя.', 'pseudo call text cleaned');
  const msg = seen[0].messages[0].content;
  ok(msg.includes('Твои кости: 6, 6, 1.'), 'react sees own dice');
  ok(msg.includes('Ставки в раунде: Данила 2×3 → ты 4×6.'), 'react sees round bids');
  ok(msg.includes('Текущая ставка 4×6 твоя: у тебя подходящих 3'), 'react knows own bid and matches');
  ok(msg.includes('Сейчас ходит Рокко.'), 'react knows who moves');
  ok(msg.includes('по существу'), 'addressed asks for substance');
  g.roundOver = true;
  await botReact(g, 1, 'Вскрытие.', { ...store.DEFAULTS, apiKey: 'k' }, { ...ctx, addressed: false });
  ok(!seen[1].messages[0].content.includes('Твои кости'), 'no stale dice after round');
}

{
  const { Chatter } = await import(root + 'chatter.js' + V);
  const g = mk(['Данила', 'Рокко', 'Казимир', 'Ингрид'], [[2, 5], [3, 4, 4], [6, 6, 1], [2, 2]]);
  const st = { ...store.DEFAULTS, chat: 'normal' };
  const ch = new Chatter({ game: () => g, settings: () => st, gid: () => 'G', onTyping() {}, onSay() {}, onError() {} });
  const calls = [];
  ch.react = (i, text, opts) => calls.push({ who: g.players[i].name, text, opts });
  g.act(0, 'bid', 2, 3);
  g.act(1, 'bid', 2, 4);
  g.act(2, 'bid', 4, 6);
  g.events.push({ kind: 'say', player: 0, say: '4 шестёрки на 4 костях?', round: 1 });
  for (let n = 0; n < 20; n++) ch.onHumanSay('4 шестёрки на 4 костях?');
  ok(calls.every(c => c.who === 'Казимир'), 'unnamed question goes to last bidder: ' + [...new Set(calls.map(c => c.who))]);
  ok(calls.every(c => c.opts.addressed && c.text.includes('Последняя ставка твоя') && c.text.includes('Это вопрос')), 'bidder told it is about the bid');
  calls.length = 0;
  ch.onHumanSay('Ингрид, а ты что думаешь?');
  eq(calls.map(c => c.who), ['Ингрид'], 'named bot answers instead of bidder');
  ok(calls[0].text.includes('Это обращено к тебе.') && calls[0].text.includes('Это вопрос'), 'named question flagged');
  calls.length = 0;
  ch.onHumanSay('Рокко, Ингрид, привет');
  eq(calls.map(c => c.who).sort(), ['Ингрид', 'Рокко'], 'two named bots');
  ok(ch.recentTalk().includes('- Данила: 4 шестёрки на 4 костях?'), 'plain talk in history');
  g.events.push({ kind: 'bid', player: 3, quantity: 5, face: 6, say: 'Держи' });
  ok(ch.recentTalk().includes('- Ингрид (ставит 5×6): Держи'), 'move shown with remark in history');

  const g2 = mk(['Данила', 'Рокко', 'Казимир'], [[6, 6], [3, 4], [2, 5]]);
  const ch2 = new Chatter({ game: () => g2, settings: () => ({ ...st, chat: 'off' }), gid: () => 'G', onTyping() {}, onSay() {}, onError() {} });
  const c2 = [];
  ch2.react = (i, text, opts) => c2.push({ who: g2.players[i].name, text, opts });
  g2.act(0, 'bid', 2, 3);
  g2.act(1, 'bid', 3, 3);
  g2.act(2, 'bid', 4, 3);
  const r2 = g2.act(0, 'call', undefined, undefined, 'Рокко, врёшь же');
  ch2.onReveal(r2);
  eq(c2.map(c => c.who), ['Рокко'], 'call remark addresses named bot even with chat off');
  ok(c2[0]?.text.includes('Данила обращался к тебе.') && c2[0]?.text.includes('При этом Данила сказал: Рокко, врёшь же') && c2[0]?.opts.addressed, 'addressed reveal text');
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
