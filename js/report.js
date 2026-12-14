import { getData, getSettings } from './store.js?v=9';
import { MODELS } from './bot.js?v=9';

const BP_NAMES = { 1: 'правила', 2: 'характер', 3: 'досье' };
const LAYER_LABELS = ['Правила и инструменты', 'Характер', 'Досье', 'Описание хода'];

export const STRATEGIES = (() => {
  const sets = ['', '1', '2', '3', '12', '13', '23', '123'];
  const out = [{ bps: '', ttl: '5m' }];
  for (const s of sets.slice(1)) for (const ttl of ['5m', '1h']) out.push({ bps: s, ttl });
  return out;
})();

export function strategyLabel(bps, ttl) {
  if (!bps) return 'Без кэша';
  return `${[...bps].map(d => BP_NAMES[d]).join(' + ')} · ${ttl === '1h' ? '1 ч' : '5 мин'}`;
}

const usable = c => c.L && (c.in || c.cw || c.cr);

function layerTokens(c) {
  const total = c.in + c.cw + c.cr;
  const chars = c.L.reduce((s, l) => s + l[1], 0) || 1;
  return c.L.map(l => (total * l[1]) / chars);
}

function priceOf(model) {
  return MODELS[model] || MODELS['claude-haiku-5-5'];
}

export function simulate(calls, bps, ttl, onlyMatching = false) {
  const points = [...bps].map(Number).sort((a, b) => a - b);
  const ttlMs = ttl === '1h' ? 3600e3 : 300e3;
  const wm = ttl === '1h' ? 2 : 1.25;
  const cache = new Map();
  let cost = 0, n = 0, reads = 0, writes = 0, plain = 0;
  for (const c of calls) {
    if (!usable(c)) continue;
    const M = priceOf(c.model);
    const tok = layerTokens(c);
    const cum = [0];
    for (const t of tok) cum.push(cum[cum.length - 1] + t);
    const total = cum[4];
    const key = i => `${c.model}|${c.L.slice(0, i).map(l => l[0]).join('.')}`;
    const valid = points.filter(b => cum[b] >= M.minCache);
    let hit = 0;
    for (let k = valid.length - 1; k >= 0; k--) {
      const b = valid[k];
      const exp = cache.get(key(b));
      if (exp && exp >= c.ts) { hit = b; break; }
    }
    if (hit) cache.set(key(hit), c.ts + ttlMs);
    const last = valid.length ? valid[valid.length - 1] : 0;
    for (const b of valid) if (b > hit) cache.set(key(b), c.ts + ttlMs);
    const r = hit ? cum[hit] : 0;
    const w = last > hit ? cum[last] - cum[hit] : 0;
    const u = total - r - w;
    const counts = !onlyMatching || (c.bps === bps && (c.ttl === ttl || !bps));
    if (!counts) continue;
    n++;
    reads += r; writes += w; plain += u;
    cost += (u * M.input + w * M.input * wm + r * M.input * M.read) / 1e6;
  }
  return { cost, n, reads, writes, plain };
}

function actualInputCost(c) {
  const M = priceOf(c.model);
  const wm = c.ttl === '1h' ? 2 : 1.25;
  return (c.in * M.input + c.cw * M.input * wm + c.cr * M.input * M.read) / 1e6;
}

function outputCost(c) {
  return (c.out * priceOf(c.model).output) / 1e6;
}

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function cacheReport() {
  const all = getData().calls.slice().sort((a, b) => a.ts - b.ts);
  const calls = all.filter(usable);
  const settings = getSettings();
  const res = { total: all.length, used: calls.length, errors: all.filter(c => c.err).length };
  if (!calls.length) return { ...res, empty: true, advice: ['Данных пока нет. Сыграй пару партий, и здесь появятся цифры и выводы.'] };

  const layers = LAYER_LABELS.map((label, i) => {
    const seen = new Map();
    let tokens = 0;
    for (const c of calls) {
      const h = c.L[i][0];
      const s = seen.get(h) || { n: 0, last: null, gaps: [] };
      if (s.last !== null) s.gaps.push((c.ts - s.last) / 1000);
      s.n++;
      s.last = c.ts;
      seen.set(h, s);
      tokens += layerTokens(c)[i];
    }
    const gaps = [...seen.values()].flatMap(s => s.gaps);
    return { label, versions: seen.size, reuse: calls.length / seen.size, gap: median(gaps), tokens: tokens / calls.length };
  });

  const actualIn = calls.reduce((s, c) => s + actualInputCost(c), 0);
  const actualOut = calls.reduce((s, c) => s + outputCost(c), 0);
  const kinds = {};
  for (const c of calls) {
    const k = (kinds[c.kind] ||= { n: 0, cost: 0, out: 0 });
    k.n++;
    k.cost += actualInputCost(c) + outputCost(c);
    k.out += c.out;
  }

  const sims = STRATEGIES.map(s => {
    const r = simulate(calls, s.bps, s.ttl);
    return { ...s, label: strategyLabel(s.bps, s.ttl), cost: r.cost, per100: (r.cost / calls.length) * 100, hit: r.reads / (r.reads + r.writes + r.plain || 1) };
  }).sort((a, b) => a.cost - b.cost);
  const none = sims.find(s => !s.bps);
  for (const s of sims) s.saving = none.cost ? 1 - s.cost / none.cost : 0;
  const best = sims[0];
  const curKey = `${settings.cacheBps}|${settings.cacheBps ? settings.cacheTtl : '5m'}`;
  const current = sims.find(s => `${s.bps}|${s.ttl}` === curKey) || none;

  const groups = {};
  for (const c of calls) {
    const k = `${c.bps}|${c.bps ? c.ttl : '5m'}`;
    (groups[k] ||= { bps: c.bps, ttl: c.bps ? c.ttl : '5m', n: 0, actual: 0, cw: 0, cr: 0, in: 0, writes: 0 });
    const g = groups[k];
    g.n++;
    g.actual += actualInputCost(c);
    g.cw += c.cw; g.cr += c.cr; g.in += c.in;
    if (c.cw > 0) g.writes++;
  }
  const checks = Object.values(groups).map(g => {
    const sim = simulate(calls, g.bps, g.ttl, true);
    return {
      label: strategyLabel(g.bps, g.ttl), n: g.n, actual: g.actual, simulated: sim.cost,
      error: g.actual ? sim.cost / g.actual - 1 : 0,
      hit: g.cr / (g.cr + g.cw + g.in || 1), writesPer100: (g.writes / g.n) * 100,
    };
  });

  const perRound = {};
  for (const c of calls) perRound[`${c.gid}|${c.rd}|${c.bot}`] = (perRound[`${c.gid}|${c.rd}|${c.bot}`] || 0) + 1;
  const callsPerBotRound = Object.values(perRound).reduce((a, b) => a + b, 0) / (Object.keys(perRound).length || 1);
  const gapsBot = calls.map(c => c.gapBot).filter(g => g !== null && g !== undefined);
  const longGaps = gapsBot.filter(g => g > 300).length / (gapsBot.length || 1);

  const fallbacks = all.filter(c => c.fb).length;
  const advice = [];
  if (calls.length < 30) advice.push(`Пока ${calls.length} запросов с данными. Выводы станут надёжнее после 50–100.`);
  if (best !== current && current.cost - best.cost > none.cost * 0.03) {
    advice.push(best.bps
      ? `Выгоднее всего «${best.label}»: на истории твоих запросов это ${Math.round(best.saving * 100)}% экономии на входе против ${Math.round(current.saving * 100)}% у текущей настройки.`
      : `На твоей истории кэш не окупается: без него вход дешевле текущей настройки на ${Math.round((1 - none.cost / current.cost) * 100)}%.`);
  } else {
    advice.push(`Текущая стратегия кэша близка к лучшей из возможных на твоей истории запросов (экономия на входе ${Math.round(current.saving * 100)}%).`);
  }
  const best5 = sims.find(s => s.bps && s.ttl === '5m');
  const best1h = sims.find(s => s.bps && s.ttl === '1h');
  if (best5 && best1h) {
    advice.push(best1h.cost < best5.cost
      ? `Паузы между ходами одного бота длиннее 5 минут в ${Math.round(longGaps * 100)}% случаев, поэтому кэш на час выходит дешевле пятиминутного.`
      : `Паузы длиннее 5 минут редки (${Math.round(longGaps * 100)}% запросов), кэша на 5 минут хватает, час переплачивает за запись.`);
  }
  const dossier = layers[2];
  advice.push(`Досье меняется после каждого раунда: ${dossier.versions} версий на ${calls.length} запросов, в среднем ${callsPerBotRound.toFixed(1)} запроса на бота за раунд. ` +
    (callsPerBotRound > 1.3 ? 'Этого хватает, чтобы кэширование досье окупалось.' : 'Это мало, кэширование досье почти не окупается.'));
  const totalCost = actualIn + actualOut;
  if (actualOut / (totalCost || 1) > 0.6) {
    advice.push(`${Math.round((actualOut / totalCost) * 100)}% расходов уходит на ответы и размышления модели, кэш влияет только на оставшуюся часть. Сильнее всего на цену влияет глубина обдумывания ходов.`);
  }
  if (kinds.react) advice.push(`Реплики за столом стоят ${Math.round((kinds.react.cost / (totalCost || 1)) * 100)}% всех расходов (${kinds.react.n} запросов).`);
  const hopeless = all.filter(c => c.hopeless).length;
  if (fallbacks / (all.length || 1) > 0.08) advice.push(`В ${Math.round((fallbacks / all.length) * 100)}% ходов модель выбрала недопустимый или заведомо проигрышный ход, и сработала запасная логика${hopeless ? ` (заведомо проигрышных: ${hopeless})` : ''}. Помогут модель посильнее или более глубокое обдумывание.`);
  if (res.errors / (all.length || 1) > 0.05) advice.push(`${res.errors} запросов завершились ошибкой: проверь ключ, лимиты и соединение.`);

  return {
    ...res, layers, sims, best, current, checks, kinds, actualIn, actualOut, totalCost,
    callsPerBotRound, longGaps, advice, perMove: totalCost / calls.length,
  };
}
