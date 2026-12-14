// Full-game simulation with a mocked Claude API: stresses engine, bot parsing, fallbacks, stats and the table-talk director.
const mem = new Map();
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };

const root = new URL('../js/', import.meta.url).href;
const { Game } = await import(root + 'engine.js');
const store = await import(root + 'store.js');
const { cacheReport } = await import(root + 'report.js');

let reqs = 0;
const cacheSeen = new Map();
globalThis.fetch = async (url, init) => {
  reqs++;
  const body = JSON.parse(init.body);
  const user = body.messages[0].content;
  let input;
  if (body.tool_choice?.name === 'react') {
    input = { say: Math.random() < 0.2 ? '' : `реплика ${reqs}` };
  } else {
    const r = Math.random();
    const opts = [...user.matchAll(/(\d+)×(\d) (\d+)%/g)].map(m => ({ q: +m[1], f: +m[2], p: +m[3] }));
    const hasBid = user.includes('Текущая ставка');
    if (r < 0.1) input = { action: 'bid', quantity: 0, face: 9 };
    else if (r < 0.13) input = { action: 'dance' };
    else if (hasBid && r < 0.33) input = { action: 'call' };
    else if (hasBid && r < 0.38) input = { action: 'exact' };
    else if (opts.length) { const o = opts[Math.floor(Math.random() * opts.length)]; input = { action: 'bid', quantity: o.q, face: o.f, say: Math.random() < 0.5 ? 'ну-ка' : '' }; }
    else input = { action: 'call' };
  }
  // emulate API cache semantics: blocks = [tools+rules, persona, dossier], then user message
  const tok = t => Math.ceil(t.length / 2.5);
  const blocks = body.system.map((b, i) => ({ t: tok((i === 0 ? JSON.stringify(body.tools) : '') + b.text), bp: !!b.cache_control, ttl: b.cache_control?.ttl === '1h' ? 3600e3 : 300e3, key: b.text }));
  const cum = [0];
  for (const b of blocks) cum.push(cum[cum.length - 1] + b.t);
  const now = Date.now();
  const keyAt = i => body.model + '|' + blocks.slice(0, i).map(b => b.key).join('#');
  const bps = blocks.map((b, i) => (b.bp && cum[i + 1] >= 512 ? i + 1 : 0)).filter(Boolean);
  let hit = 0;
  for (let k = bps.length - 1; k >= 0; k--) { const e = cacheSeen.get(keyAt(bps[k])); if (e && e >= now) { hit = bps[k]; break; } }
  if (hit) cacheSeen.set(keyAt(hit), now + blocks[hit - 1].ttl);
  const last = bps.length ? bps[bps.length - 1] : 0;
  for (const b of bps) if (b > hit) cacheSeen.set(keyAt(b), now + blocks[b - 1].ttl);
  const usage = { cache_read_input_tokens: hit ? cum[hit] : 0, cache_creation_input_tokens: last > hit ? cum[last] - cum[hit] : 0, output_tokens: 60 };
  usage.input_tokens = cum[blocks.length] + tok(user) - usage.cache_read_input_tokens - usage.cache_creation_input_tokens;
  const fail = false;
  if (fail) return { ok: false, status: 529, json: async () => ({ error: { message: 'overloaded' } }) };
  return { ok: true, status: 200, json: async () => ({ content: [{ type: 'tool_use', name: body.tool_choice?.name || 'move', input }], usage, stop_reason: 'tool_use' }) };
};

const { botMove } = await import(root + 'bot.js');
const { Chatter } = await import(root + 'chatter.js');

const settings = { ...store.DEFAULTS, apiKey: 'k', effort: 'off', chat: 'high' };
const pool = ['Рокко', 'Ингрид', 'Кэндзи', 'Скарлетт', 'Бруно', 'Изольда', 'Хавьер', 'Яра', 'Казимир', 'Зара'];
let problems = 0;
const bad = m => { problems++; if (problems < 15) console.log('PROBLEM:', m); };
let rounds = 0, fallbacks = 0, exactHits = 0, palificos = 0;

for (let gi = 0; gi < 40; gi++) {
  const n = 2 + (gi % 5);
  const names = [...pool].sort(() => Math.random() - 0.5).slice(0, n);
  const g = new Game(names, { calza: true });
  const gid = 'g' + gi;
  let guard = 0;
  const palSeen = new Set();
  while (g.winner === null && guard++ < 400) {
    if (g.palifico) palificos++;
    const before = g.totalDice();
    let steps = 0;
    while (!g.roundOver && steps++ < 300) {
      const i = g.current;
      if (g.players[i].diceCount === 0) bad('current player eliminated');
      const mv = await botMove(g, i, settings, { gid, talk: true, recent: '', mine: [], moments: [] });
      if (mv.fallback) fallbacks++;
      try { g.act(i, mv.action, mv.quantity, mv.face, mv.say); }
      catch (e) { bad(`act threw after validation: ${e.message} ${JSON.stringify(mv)}`); break; }
    }
    if (!g.roundOver) { bad('round did not finish'); break; }
    rounds++;
    const r = g.result;
    if (r.bids.length === 0) bad('resolved without bids');
    const after = g.totalDice();
    if (r.exact && r.success) { exactHits++; if (after !== before && after !== before + 1) bad('exact hit dice delta'); }
    else if (after !== before - 1) bad(`dice delta ${before}->${after}`);
    if (r.palificoNext) { const nm = g.players[r.loser].name; if (palSeen.has(nm)) bad('palifico twice for ' + nm); palSeen.add(nm); }
    store.recordRound(g, gid);
    g.nextRound();
  }
  if (g.winner === null) bad('game without winner');
  if (g.alive().length !== 1) bad('alive count at end ' + g.alive().length);
}

const S = store.computeStats();
const rep = cacheReport();
console.log(`games 40, rounds ${rounds}, requests ${reqs}, fallbacks ${fallbacks}, exact hits ${exactHits}, palifico rounds ${palificos}`);
console.log('players with stats:', Object.keys(S).length, 'Рокко row:', JSON.stringify(store.statRow('Рокко', S['Рокко'])));
console.log('dossier sample:\n' + store.dossierFor(['Рокко', 'Ингрид']));
console.log('memorable:', store.memorable(['Рокко', 'Ингрид', 'Скарлетт'], 'g149', 3));
console.log('report advice:\n- ' + rep.advice.join('\n- '));
console.log('best:', rep.best.label, 'current:', rep.current.label);
console.log('layers:', rep.layers.map(l => `${l.label}: ${l.versions} versions, reuse ${l.reuse.toFixed(1)}`).join(' | '));
console.log('checks:', JSON.stringify(rep.checks.map(c => ({ l: c.label, n: c.n, err: c.error.toFixed(2) }))));

// ---- chatter director ----
const g = new Game(['Данила', 'Рокко', 'Ингрид', 'Казимир'], { calza: true });
const said = [];
const typingLog = [];
const app = {
  game: () => g, settings: () => settings, gid: () => 'chat-test',
  onTyping: (i, on) => typingLog.push([i, on]),
  onSay: (i, text) => { said.push([g.players[i].name, text]); g.events.push({ kind: 'say', player: i, say: text, round: g.roundNo }); },
  onError: e => bad('chatter error ' + e.message),
};
const ch = new Chatter(app);
ch.onGameStart();
g.current = 0;
g.act(0, 'bid', 3, 4);
ch.onBid(0);
ch.onHumanSay('Рокко, ты опять блефуешь?');
ch.onHumanSay('всем привет');
await new Promise(r => setTimeout(r, 9000));
const stillTyping = new Map();
for (const [i, on] of typingLog) stillTyping.set(i, on);
console.log('chatter said:', JSON.stringify(said));
if (!said.some(([n]) => n === 'Рокко')) bad('Рокко did not answer when addressed');
if ([...stillTyping.values()].some(Boolean)) bad('typing indicator stuck');
const ctx = ch.moveCtx(1);
console.log('move ctx keys:', Object.keys(ctx), 'talk', ctx.talk, 'mine', ctx.mine.length);

console.log(problems ? `\n${problems} PROBLEMS` : '\nno problems');
process.exit(problems ? 1 : 0);
