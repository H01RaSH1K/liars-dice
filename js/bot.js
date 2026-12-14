import { PERSONAS } from './personas.js?v=9';
import { bidOdds, optionsByFace } from './probs.js?v=9';
import { dossierFor, logCall, vf } from './store.js?v=9';
import { hash, sleep, plural } from './util.js?v=9';

export const MODELS = {
  'claude-haiku-5-5': { label: 'Haiku 5.5', input: 0.10, output: 0.50, read: 0.1, minCache: 512, forcedTool: true },
  'claude-sonnet-5-5': { label: 'Sonnet 5.5', input: 2, output: 10, read: 0.05, minCache: 512, forcedTool: false, quietThinking: { type: 'between_tools' } },
  'claude-opus-5-5': { label: 'Opus 5.5', input: 4, output: 20, read: 0.05, minCache: 512, forcedTool: true },
};

const API_URL = 'https://api.anthropic.com/v1/messages';

const RULES = `Ты игрок за столом в «Кости лжеца» (Перудо). Играй, чтобы выиграть партию, и всегда держи свой характер.

ПРАВИЛА
- У каждого игрока от 1 до 5 костей. В начале раунда все бросают кости тайно, свои кости видит только их владелец.
- Игроки по кругу делают ставки вида «количество×номинал». Например, 4×3 означает «на столе всего не меньше четырёх троек». Считаются кости всех игроков вместе.
- Единицы — джокеры: они засчитываются в любой номинал. Ставка на сами единицы считает только единицы.
- Каждая следующая ставка должна быть выше предыдущей: больше количество (номинал любой, кроме единиц) или то же количество и номинал выше.
- Переход на единицы: количество делится пополам с округлением вверх. После 5×4 можно 3×1. Выход с единиц: количество удваивается плюс один. После 3×1 нужно минимум 7 любого другого номинала.
- Открывать раунд ставкой на единицы нельзя (кроме палифико).
- Вместо ставки можно сказать «Не верю» (call). Тогда все вскрываются. Если костей нужного номинала (с джокерами) меньше, чем в ставке, кость теряет автор ставки, иначе — тот, кто не поверил.
- Можно сказать «Ровно» (exact). Если костей ровно столько, сколько в ставке, сказавший возвращает себе кость (больше пяти не бывает), иначе теряет кость.
- Проигравший кость начинает следующий раунд. Кто остался без костей, выбывает. Побеждает последний с костями.
- Палифико: когда у игрока впервые за партию остаётся одна кость, следующий раунд особый. Единицы не джокеры, номинал задаёт первая ставка и менять его нельзя, можно только поднимать количество. Открыть палифико можно любым номиналом, включая единицы.

ЧТО ТЕБЕ ДАЮТ НА КАЖДОМ ХОДУ
- Твои кости, число костей у всех, порядок хода и все ставки этого раунда.
- Точные вероятности: шанс, что текущая ставка правдива, шанс, что она ровно верна, и для каждого номинала ключевые допустимые ставки с шансом их правдивости с учётом твоих костей. Числа уже посчитаны точно, не пересчитывай их.
- Досье на соперников по прошлым партиям: как часто блефуют, насколько ставки опираются на их кости, как часто уходят в единицы, как вскрывают. Учитывай размер выборки: на десятке ставок выводы шаткие.
- Случайное число от 0 до 99 для тех, кому нужно смешивать стратегии.

КАК ДЕЛАТЬ ХОД
- Ход делается только инструментом move. action: "bid" со ставкой quantity и face, "call" — «Не верю», "exact" — «Ровно».
- Ставка обязана быть допустимой по правилам. Самые маленькие допустимые количества для каждого номинала есть в описании хода.
- Блеф — нормальная часть игры. Решай осознанно: кто ходит после тебя, как этот игрок обычно реагирует, выгоднее давить, тянуть время или вскрывать.

РАЗГОВОР ЗА СТОЛОМ
Ты болтаешь за игровым столом с приятелями. Реплика в поле say должна звучать так, как говорят вслух в компании:
- По делу: про эту ставку, этого игрока, этот раунд или про то, что сейчас сказали. Отвлечённые рассуждения, афоризмы, метафоры и красивые обобщения не годятся.
- Если тебя спросили или обратились к тебе, отвечай именно на это. Можно уклониться, соврать, огрызнуться, отшутиться или предложить проверить, но в тему вопроса.
- Коротко: обычно 1–6 слов, изредка фраза подлиннее, но не больше 12 слов. Одна мысль, без вступлений, объяснений и выводов.
- Со всеми на «ты». Разговорная речь, междометия, недосказанность.
- Не начинай реплику с имени. Имя нужно, только когда правда обращаешься к конкретному человеку, и то нечасто.
- Не пересказывай событие и не объявляй свою ставку: стол все видят. Числа внутри живой реплики можно: «Шесть шестёрок? Ну ты даёшь».
- Не строй фразы по шаблонам «это не X, а Y» и «X — это Y».
- Твой характер, манера речи и стратегия — тайна. Никогда не описывай себя и свой стиль, не объясняй свои решения и не обещай, как будешь играть дальше. Характер виден только по поведению.
- Никаких вежливых формул и канцелярита: не «спасибо за добрые слова», не «отыгрываться будете».
- Тон меняй по ситуации и характеру: злость, торжество, подколка, притворная наивность, ворчание, азарт, суеверие, наигранная паника, уважение к красивому ходу, обида, попытка сбить с толку, самоирония и что угодно ещё.
- Не повторяй ни свои прошлые реплики, ни чужие, не начинай одинаково. Без кавычек и эмодзи.
- Молчать нормально. Если сказать нечего, оставь say пустым. Если в описании хода сказано промолчать, тоже оставь пустым.
- Свои кости честно не называй. Врать словами можно.

Так не надо: «Рокко, спасибо за добрые слова. Отыгрываться будете в следующем раунде, а я пока подожду» — длинно, вежливо, пересказ планов. «Я вернусь и заберу своё, громко и с хвастовством» — описание собственного характера. «Вот что такое настоящая ставка, восемь пятёрок» — пересказ ставки. На вопрос «Четыре шестёрки на четырёх костях?» ответ «Четыре на четыре — это уже не игра, а признание» — афоризм вместо ответа.
Примерно так звучит живая речь (только для длины и тона, не повторяй их): «Ну-ну.» «Опять единицы, да?» «Пф. Верю. Почти.» «Ой, зря.» «Так-так…» «Ты вообще считаешь?» На вопрос про четыре шестёрки: «А ты вскрой.» «Ага. Страшно?» «Ну рискнул, и что?»

РЕАКЦИИ
Иногда тебя просят отреагировать на событие за столом (инструмент react). Хода при этом нет: ты говоришь одну короткую реплику по тем же правилам или молчишь. В описании есть твои кости и ставки раунда, чтобы ты понимал, о чём речь. Не пересказывай событие, его все видели. Если вопрос к тебе, ответь на него.`;

const MOVE_TOOL = {
  name: 'move',
  description: 'Сделать ход в «Кости лжеца».',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['bid', 'call', 'exact'] },
      quantity: { type: 'integer', description: 'Количество для ставки (только для bid)' },
      face: { type: 'integer', description: 'Номинал 1–6 (только для bid)' },
      say: { type: 'string', description: 'Реплика за столом или пустая строка' },
    },
    required: ['action'],
  },
};

const REACT_TOOL = {
  name: 'react',
  description: 'Отреагировать репликой на событие за столом, без хода.',
  input_schema: {
    type: 'object',
    properties: { say: { type: 'string', description: 'Реплика до 20 слов или пустая строка' } },
    required: ['say'],
  },
};

const TOOLS = [MOVE_TOOL, REACT_TOOL];
const LAYER1 = JSON.stringify(TOOLS) + RULES;
const LAYER1_HASH = hash(LAYER1);

const pct = p => `${Math.round(p * 100)}%`;

const STAGE = /^(?:\([^()]*\)|\[[^[\]]*\]|\*[^*]+\*|_[^_]+_)$/;

export function extractSay(text, self = '') {
  let t = String(text || '').trim();
  if (!t) return '';
  const json = t.match(/"say"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (json) {
    try {
      return JSON.parse(`"${json[1]}"`).trim();
    } catch {
      return json[1].trim();
    }
  }
  const tag = t.match(/<say>([\s\S]*?)<\/say>/i);
  if (tag) return tag[1].trim();
  const marks = [...t.matchAll(/(?:^|[\s>*`_(])(?:react|move)?\s*[({]?\s*say\s*[:=]\s*/gi)];
  if (marks.length) {
    const m = marks[marks.length - 1];
    t = t.slice(m.index + m[0].length).trim();
    if (/[({]/.test(m[0])) t = t.replace(/["'»”]?\s*[)}]+\s*$/, '');
  } else {
    t = t.replace(/^(?:react|move)\s*[:=—-]\s*/i, '');
    const lines = t.split(/\n+/).map(x => x.trim()).filter(x => x && !STAGE.test(x));
    t = lines.length ? lines[lines.length - 1] : '';
  }
  if (self) t = t.replace(new RegExp(`^${self.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`, 'i'), '');
  return t.trim();
}

export function cleanSay(text, limit = 110) {
  let t = String(text || '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*[^*]{1,60}\*/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[«"'„“”\-—–\s]+|[»"'„“”\s]+$/g, '')
    .trim();
  if (t.length <= limit) return t;
  const parts = t.match(/[^.!?…]+[.!?…]*/g) || [t];
  let out = '';
  for (const part of parts) {
    if ((out + part).trim().length > limit) break;
    out += part;
  }
  out = out.trim();
  if (!out) {
    const cut = t.slice(0, limit);
    out = cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : limit).trim() + '…';
  }
  return out;
}

function seatsLine(game, me) {
  return game.players
    .map((pl, j) => ({ pl, j }))
    .filter(({ pl, j }) => pl.diceCount > 0 || j === me)
    .map(({ pl, j }) => `${pl.name}${j === me ? ' (ты)' : ''} — ${pl.diceCount}`)
    .join(', ');
}

function talkLines(ctx) {
  const out = [];
  if (ctx.recent) out.push(`Недавние реплики за столом:\n${ctx.recent}`);
  if (ctx.mine?.length) out.push(`Твои последние реплики (не повторяй их и не начинай так же):\n${ctx.mine.map(s => `- ${s}`).join('\n')}`);
  if (ctx.moments?.length) out.push(`Что ты помнишь: ${ctx.moments.join('; ')}.`);
  return out;
}

function stateText(game, me, ctx) {
  const p = game.players[me];
  const next = game.players[game.nextAlive(me)];
  const lines = [
    `Ты — ${p.name}. Твои кости: ${p.dice.join(', ')}.`,
    `Раунд ${game.roundNo}${game.palifico ? ', ПАЛИФИКО: единицы не джокеры, номинал фиксирован' : ''}.`,
    `Костей у игроков: ${seatsLine(game, me)}. Всего ${game.totalDice()}, из них тебе неизвестно ${game.totalDice() - p.diceCount}.`,
    `После тебя ходит ${next.name}.`,
    p.lostStreak
      ? `Ты ${vf(p.name, 'терял', 'теряла')} кость ${p.lostStreak} ${plural(p.lostStreak, 'раунд', 'раунда', 'раундов')} подряд.`
      : `В прошлом раунде ты ${vf(p.name, 'не терял', 'не теряла')} кость.`,
  ];
  if (game.bids.length) {
    lines.push('Ставки в раунде: ' + game.bids.map(b => `${game.players[b.player].name} ${b.quantity}×${b.face}`).join(' → ') + '.');
    const last = game.lastBid;
    const o = bidOdds(game, me, last.quantity, last.face);
    lines.push(`Текущая ставка ${last.quantity}×${last.face}: у тебя подходящих ${o.own}; шанс, что она правдива, ${pct(o.true)}; шанс, что ровно, ${pct(o.exact)}. Если скажешь «Не верю», выиграешь с шансом ${pct(1 - o.true)}.`);
    if (o.true >= 1) lines.push('Ставка точно правдива по одним твоим костям: «Не верю» проиграет наверняка.');
    if (o.exact === 0) lines.push(`«Ровно» сейчас проиграет наверняка: ${o.own > last.quantity ? 'у тебя одного подходящих уже больше, чем в ставке' : 'столько подходящих на столе быть не может'}.`);
  } else {
    lines.push('Ставок ещё нет, ты открываешь раунд.');
  }
  const byFace = {};
  for (const o of optionsByFace(game, me)) (byFace[o.f] ||= { own: o.own, list: [] }).list.push(`${o.q}×${o.f} ${pct(o.p)}`);
  lines.push('Допустимые ставки по номиналам (шанс правды с учётом твоих костей):');
  for (const [f, v] of Object.entries(byFace)) lines.push(`- номинал ${f}, у тебя подходящих ${v.own}: ${v.list.join(', ')}`);
  lines.push(`Случайное число: ${Math.floor(Math.random() * 100)}.`);
  lines.push(...talkLines(ctx));
  lines.push(ctx.talk ? 'Реплика в этот ход по желанию: коротко или никак.' : 'В этот ход промолчи: say оставь пустым.');
  lines.push('Сделай ход инструментом move.');
  return lines.join('\n');
}

function roundLines(game, me) {
  const p = game.players[me];
  if (game.roundOver || game.winner !== null) return [];
  const out = [];
  if (p.diceCount > 0) out.push(`Твои кости: ${p.dice.join(', ')}. Их видишь только ты.`);
  if (game.bids.length) {
    out.push('Ставки в раунде: ' + game.bids.map(b => `${b.player === me ? 'ты' : game.players[b.player].name} ${b.quantity}×${b.face}`).join(' → ') + '.');
    const last = game.lastBid;
    if (p.diceCount > 0) {
      const o = bidOdds(game, me, last.quantity, last.face);
      out.push(`Текущая ставка ${last.quantity}×${last.face}${last.player === me ? ' твоя' : ''}: у тебя подходящих ${o.own}, по твоим костям она правдива с шансом ${pct(o.true)}.`);
    }
  } else {
    out.push('Ставок в этом раунде ещё нет.');
  }
  out.push(game.current === me ? 'Сейчас твоя очередь ходить, ход сделаешь отдельно, здесь только реплика.' : `Сейчас ходит ${game.players[game.current].name}.`);
  return out;
}

function reactText(game, me, eventText, ctx) {
  return [
    `Ты — ${game.players[me].name}. Раунд ${game.roundNo}${game.palifico ? ' (палифико: единицы не джокеры, номинал фиксирован)' : ''}.`,
    `Костей у игроков: ${seatsLine(game, me)}. Всего ${game.totalDice()}.`,
    ...roundLines(game, me),
    `Что произошло: ${eventText}`,
    ...talkLines(ctx),
    ctx.addressed
      ? 'К тебе обратились: ответь на сказанное по существу, одной короткой репликой.'
      : 'Отреагируй одной короткой репликой (обычно 1–6 слов) по существу происходящего или промолчи, если сказать нечего.',
    'Ответ дай только вызовом инструмента react: реплику положи в say, обычным текстом ничего не пиши.',
  ].join('\n');
}

export function fallbackMove(game, me) {
  const last = game.lastBid;
  if (last && bidOdds(game, me, last.quantity, last.face).true < 0.4) return { action: 'call' };
  const opts = optionsByFace(game, me).sort((a, b) => b.p - a.p || a.q - b.q);
  if (!opts.length) return last ? { action: 'call' } : { action: 'bid', quantity: 1, face: 2 };
  return { action: 'bid', quantity: opts[0].q, face: opts[0].f };
}

function hopeless(game, me, m) {
  const last = game.lastBid;
  if (!last || !m || m.action === 'bid') return false;
  const o = bidOdds(game, me, last.quantity, last.face);
  if (m.action === 'exact') return o.exact === 0;
  return o.true >= 1;
}

function legal(game, m) {
  if (!m || !['bid', 'call', 'exact'].includes(m.action)) return false;
  if (m.action === 'bid') return game.isLegalBid(m.quantity, m.face);
  if (!game.lastBid) return false;
  return m.action === 'call' || game.calza;
}

const flags = { noEffort: false, noForced: {}, noQuiet: {} };

function canForce(model) {
  return MODELS[model]?.forcedTool !== false && !flags.noForced[model];
}
let lastCallAny = 0;
const lastCallBot = {};

async function post(body, apiKey) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      if (attempt < 2) { await sleep(1000 * (attempt + 1)); continue; }
      const err = new Error('Нет связи с API'); err.status = 0; throw err;
    }
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.ok && data) return data;
    const msg = data?.error?.message || `HTTP ${res.status}`;
    if (res.status === 400 && body.output_config && /effort|output_config/i.test(msg)) {
      flags.noEffort = true;
      delete body.output_config;
      continue;
    }
    if (res.status === 400 && body.tool_choice?.type === 'tool' && /tool_choice/i.test(msg)) {
      flags.noForced[body.model] = true;
      body.tool_choice = { type: 'auto' };
      continue;
    }
    if (res.status === 400 && body.thinking && /thinking/i.test(msg)) {
      flags.noQuiet[body.model] = true;
      delete body.thinking;
      continue;
    }
    if ([429, 500, 502, 503, 529].includes(res.status) && attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
    const err = new Error(`${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  const err = new Error('API не ответил'); err.status = 0; throw err;
}

export function talkModel(settings) {
  return settings.talkModel && MODELS[settings.talkModel] ? settings.talkModel : settings.model;
}

function buildBody(game, me, settings, mode, userText) {
  const name = game.players[me].name;
  const persona = `ТВОЙ ХАРАКТЕР (держи его всегда и никому не раскрывай):\n${PERSONAS[name].prompt}`;
  const others = game.players.filter((p, i) => i !== me).map(p => p.name);
  const dossier = `ДОСЬЕ НА ИГРОКОВ ЗА СТОЛОМ (по прошлым партиям):\n${dossierFor(others)}`;
  const bps = new Set([...String(settings.cacheBps || '')].map(Number));
  const cc = settings.cacheTtl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };
  const system = [RULES, persona, dossier].map((text, i) => (bps.has(i + 1) ? { type: 'text', text, cache_control: cc } : { type: 'text', text }));
  const think = settings.effort && settings.effort !== 'off';
  const model = mode === 'react' ? talkModel(settings) : settings.model;
  const forced = mode !== 'move-think' && canForce(model);
  const body = {
    model,
    max_tokens: mode === 'move-think' ? { low: 2000, medium: 4000, high: 8000 }[settings.effort] || 4000 : forced ? (mode === 'react' ? 200 : 400) : 1500,
    tools: TOOLS,
    tool_choice: forced ? { type: 'tool', name: mode === 'react' ? 'react' : 'move' } : { type: 'auto' },
    system,
    messages: [{ role: 'user', content: userText }],
  };
  if (!forced && mode !== 'move-think' && MODELS[model]?.quietThinking && !flags.noQuiet[model]) body.thinking = MODELS[model].quietThinking;
  if (think && !flags.noEffort) body.output_config = { effort: settings.effort };
  const layers = [[LAYER1_HASH, LAYER1.length], [hash(persona), persona.length], [hash(dossier), dossier.length], [hash(userText), userText.length]];
  return { body, layers };
}

async function request(game, me, settings, kind, mode, userText, gid) {
  const name = game.players[me].name;
  const { body, layers } = buildBody(game, me, settings, mode, userText);
  const now = Date.now();
  const rec = {
    ts: now, kind, model: body.model, bps: String(settings.cacheBps || ''), ttl: settings.cacheTtl,
    eff: body.output_config?.effort || 'off', bot: name, gid, rd: game.roundNo,
    gapBot: lastCallBot[name] ? (now - lastCallBot[name]) / 1000 : null,
    gapAny: lastCallAny ? (now - lastCallAny) / 1000 : null,
    in: 0, cw: 0, cr: 0, out: 0, ms: 0, fb: false, err: null, L: layers,
  };
  lastCallAny = now;
  lastCallBot[name] = now;
  try {
    const data = await post(body, settings.apiKey);
    rec.ms = Date.now() - now;
    const u = data.usage || {};
    rec.in = u.input_tokens || 0;
    rec.cw = u.cache_creation_input_tokens || 0;
    rec.cr = u.cache_read_input_tokens || 0;
    rec.out = u.output_tokens || 0;
    const tool = (data.content || []).find(c => c.type === 'tool_use' && c.name === (kind === 'react' ? 'react' : 'move'));
    const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join(' ').trim();
    return { rec, input: tool ? tool.input : null, text, stop: data.stop_reason };
  } catch (e) {
    rec.ms = Date.now() - now;
    rec.err = String(e.message || e);
    logCall(rec);
    throw e;
  }
}

export async function botMove(game, me, settings, ctx) {
  const think = settings.effort && settings.effort !== 'off';
  const text = stateText(game, me, ctx);
  try {
    let { rec, input } = await request(game, me, settings, 'move', think ? 'move-think' : 'move', text, ctx.gid);
    if (!input && think) {
      rec.noTool = true;
      logCall(rec);
      ({ rec, input } = await request(game, me, settings, 'move', 'move', text, ctx.gid));
    }
    const move = input ? { ...input } : null;
    if (move && move.action === 'bid') { move.quantity = Number(move.quantity); move.face = Number(move.face); }
    if (move) move.say = ctx.talk ? cleanSay(move.say) : '';
    if (!legal(game, move)) {
      rec.fb = true;
      logCall(rec);
      return { ...fallbackMove(game, me), say: move?.say || '', fallback: true };
    }
    if (hopeless(game, me, move)) {
      rec.fb = true;
      rec.hopeless = move.action;
      logCall(rec);
      return { ...fallbackMove(game, me), say: '', fallback: true };
    }
    logCall(rec);
    return move;
  } catch (e) {
    if (e.status === 401 || e.status === 403) throw e;
    return { ...fallbackMove(game, me), say: '', fallback: true, error: String(e.message || e) };
  }
}

export async function botReact(game, me, eventText, settings, ctx) {
  const { rec, input, text } = await request(game, me, settings, 'react', 'react', reactText(game, me, eventText, ctx), ctx.gid);
  if (!input) rec.noTool = true;
  logCall(rec);
  const raw = extractSay(input ? input.say : text, game.players[me].name);
  const say = cleanSay(raw.length < 200 ? raw : '');
  return say || null;
}
