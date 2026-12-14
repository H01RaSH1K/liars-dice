import { Game, countMatching } from './engine.js?v=9';
import { NAMES } from './personas.js?v=9';
import { botMove, fallbackMove, MODELS, talkModel } from './bot.js?v=9';
import { Chatter } from './chatter.js?v=9';
import { getSettings, saveSettings, recordRound, computeStats, statRow, getData, setData, mergeData, resetData, uid, vf } from './store.js?v=9';
import { cacheReport, strategyLabel } from './report.js?v=9';
import { sync } from './sync.js?v=9';
import { bidOdds } from './probs.js?v=9';
import { esc, sleep, bidPhrase } from './util.js?v=9';
import { BUILD, BUILT } from './version.js?v=9';

const SKINS = {
  tavern: { label: 'Таверна', font: 'family=Alegreya+Sans:wght@400;700;800', theme: '#1f6b45' },
  neon: { label: 'Неон', font: 'family=Unbounded:wght@500;700;800&family=Manrope:wght@400;600;800', theme: '#07081a' },
  gazette: { label: 'Газета', font: 'family=PT+Serif:ital,wght@0,400;0,700;1,400&family=PT+Sans+Narrow:wght@400;700', theme: '#ffffff' },
  messenger: { label: 'Мессенджер', font: 'family=Nunito:wght@400;600;800', theme: '#2f80ed' },
  arcade: { label: 'Аркада', font: 'family=Press+Start+2P&family=Tiny5', theme: '#0a0a12' },
};
const COLORS = ['#e0533d', '#3d8be0', '#d9a21b', '#3fae5a', '#9a5be0', '#e05b9e', '#21b3b3', '#c4703d', '#6f7fe0', '#86b52f'];
const PIPS = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };

const $ = id => document.getElementById(id);
let settings = getSettings();
let game = null;
let gid = null;
let loopGame = null;
let thinking = null;
let paused = false;
let watching = false;
let renderedEvents = 0;
let roundsSinceSync = 0;
let sel = { q: 1, f: 2, key: '' };
let quitArmed = false;
let resetArmed = false;
const typing = new Set();
const bubbles = {};
const lastAct = {};
let lastBidKey = '';

const chatter = new Chatter({
  game: () => game,
  settings: () => settings,
  gid: () => gid,
  onTyping: (i, on) => { if (on) typing.add(i); else typing.delete(i); renderSeats(); },
  onSay: (i, text) => {
    if (!game) return;
    game.events.push({ kind: 'say', player: i, say: text, round: game.roundNo });
    bubble(i, text);
    renderLog();
  },
  onError: e => handleApiError(e),
});

function die(v, cls = '') {
  const cells = Array.from({ length: 9 }, (_, k) => (PIPS[v].includes(k + 1) ? '<i></i>' : '<u></u>')).join('');
  return `<span class="d f${v} ${cls}" role="img" aria-label="${v}">${cells}</span>`;
}
const col = i => COLORS[i % COLORS.length];
const nameOf = i => game.players[i].name;

function toast(text, ms = 3800) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('on'), ms);
}

function applySkin() {
  const k = SKINS[settings.skin] ? settings.skin : 'tavern';
  document.documentElement.dataset.skin = k;
  $('font').href = `https://fonts.googleapis.com/css2?${SKINS[k].font}&display=swap`;
  document.querySelector('meta[name=theme-color]').content = SKINS[k].theme;
  $('skin-next').textContent = SKINS[k].label;
}

function showTab(t) {
  for (const s of ['game', 'stats', 'settings']) $(`tab-${s}`).hidden = s !== t;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === t)));
  if (t === 'stats') renderStats();
  if (t === 'settings') fillSettings();
}


function renderPick() {
  $('pick').innerHTML = NAMES.map(n => {
    const k = settings.bots.indexOf(n);
    return `<button type="button" data-n="${esc(n)}" aria-pressed="${k >= 0}">${esc(n)}${k >= 0 ? ` <small>${k + 1}</small>` : ''}</button>`;
  }).join('');
}

function setupWarn(text) { $('setup-warn').textContent = text || ''; }

$('pick').addEventListener('click', e => {
  const b = e.target.closest('button[data-n]');
  if (!b) return;
  const n = b.dataset.n;
  if (settings.bots.includes(n)) settings.bots = settings.bots.filter(x => x !== n);
  else if (settings.bots.length >= 5) { setupWarn('За столом максимум 5 соперников.'); return; }
  else settings.bots = [...settings.bots, n];
  setupWarn('');
  saveSettings(settings);
  renderPick();
});

function shuffleOpponents() {
  const count = settings.bots.length || 2 + Math.floor(Math.random() * 4);
  const pool = [...NAMES];
  for (let k = pool.length - 1; k > 0; k--) {
    const j = Math.floor(Math.random() * (k + 1));
    [pool[k], pool[j]] = [pool[j], pool[k]];
  }
  settings.bots = pool.slice(0, count);
  saveSettings(settings);
  renderPick();
}

$('shuffle').addEventListener('click', () => { setupWarn(''); shuffleOpponents(); });

$('random-each').addEventListener('change', e => {
  settings = { ...settings, randomEach: e.target.checked };
  saveSettings(settings);
});

$('start').addEventListener('click', () => {
  const human = settings.humanName.trim() || 'Игрок';
  if (!settings.apiKey) { setupWarn('Сначала впиши ключ Claude API в настройках.'); showTab('settings'); return; }
  if (settings.randomEach) shuffleOpponents();
  if (!settings.bots.length) { setupWarn('Выбери хотя бы одного соперника или нажми «Случайный состав».'); return; }
  if (settings.bots.includes(human)) { setupWarn('Твоё имя совпадает с именем соперника, поменяй его в настройках.'); return; }
  newGame();
});

function newGame() {
  chatter.reset();
  game = new Game([settings.humanName.trim() || 'Игрок', ...settings.bots], { calza: settings.calza });
  gid = uid();
  watching = false;
  paused = false;
  thinking = null;
  quitArmed = false;
  typing.clear();
  for (const k of Object.keys(bubbles)) delete bubbles[k];
  renderedEvents = 0;
  $('log').innerHTML = '';
  stick = true;
  unseen = 0;
  $('jump').hidden = true;
  $('setup').hidden = true;
  $('table').hidden = false;
  renderHeaderSub();
  render();
  chatter.onGameStart();
  runLoop();
}

function backToSetup() {
  chatter.reset();
  game = null;
  loopGame = null;
  $('table').hidden = true;
  $('setup').hidden = false;
  renderHeaderSub();
  renderPick();
}

function renderQuit() {
  const b = $('quit-top');
  b.hidden = !game;
  b.textContent = quitArmed ? 'Точно бросить?' : game && game.winner !== null ? 'К выбору соперников' : 'Бросить партию';
  b.classList.toggle('armed', quitArmed);
}

$('quit-top').addEventListener('click', () => {
  if (!game) return;
  if (game.winner !== null || quitArmed) { quitArmed = false; backToSetup(); showTab('game'); return; }
  quitArmed = true;
  renderQuit();
  setTimeout(() => { quitArmed = false; if (game) renderQuit(); }, 4000);
});

function renderHeaderSub() {
  renderQuit();
  const tm = talkModel(settings);
  const talk = tm !== settings.model ? `, реплики ${MODELS[tm].label}` : '';
  $('sub').textContent = game ? `${game.players.length} за столом · ${MODELS[settings.model]?.label || settings.model}${talk}` : '';
}


async function runLoop() {
  if (!game || loopGame === game) return;
  const g = game;
  loopGame = g;
  try {
    while (game === g && !paused && !g.roundOver && g.winner === null && !g.players[g.current].isHuman) {
      const i = g.current;
      thinking = i;
      renderSeats();
      renderControls();
      const t0 = Date.now();
      let mv;
      const ctx = chatter.moveCtx(i);
      const separateTalk = talkModel(settings) !== settings.model;
      try {
        mv = await botMove(g, i, settings, separateTalk ? { ...ctx, talk: false } : ctx);
      } catch (e) {
        if (game === g) handleApiError(e);
        return;
      }
      const wait = settings.speed - (Date.now() - t0);
      if (wait > 0) await sleep(wait);
      if (game !== g || paused) return;
      thinking = null;
      if (mv.error) toast(`Модель не ответила (${mv.error}). ${nameOf(i)} ходит по запасной логике.`);
      try {
        g.act(i, mv.action, mv.quantity, mv.face, mv.say || undefined);
      } catch {
        const fb = fallbackMove(g, i);
        g.act(i, fb.action, fb.quantity, fb.face);
      }
      if (mv.say) { bubble(i, mv.say); chatter.onMoveSaid(i, mv.say); }
      if (g.roundOver) onRoundOver();
      else if (mv.action === 'bid') {
        if (separateTalk && ctx.talk) chatter.afterBid(i);
        chatter.onBid(i);
      }
      render();
    }
  } finally {
    if (loopGame === g) loopGame = null;
    if (game === g) { thinking = null; render(); }
  }
}

let lastErrorToast = 0;

function handleApiError(e) {
  if (e && (e.status === 401 || e.status === 403)) {
    paused = true;
    thinking = null;
    toast('Ключ API не принят. Проверь его в настройках и нажми «Продолжить».', 6000);
    render();
    return;
  }
  if (Date.now() - lastErrorToast > 30000) {
    lastErrorToast = Date.now();
    toast(`Реплика не получилась: ${e?.message || e}`, 6000);
  }
}

function onRoundOver() {
  recordRound(game, gid);
  chatter.onReveal(game.result);
  roundsSinceSync++;
  if (game.winner !== null) autoSync();
  else if (roundsSinceSync >= 5) autoSync();
  if (watching && game.winner === null) scheduleNext();
}

function scheduleNext() {
  const g = game;
  setTimeout(() => { if (game === g && g.roundOver && watching && g.winner === null) nextRound(); }, 3800);
}

function nextRound() {
  if (!game || !game.roundOver || game.winner !== null) return;
  const pal = game.result.palificoNext ? game.result.loser : null;
  game.nextRound();
  render();
  chatter.onRoundStart(pal);
  runLoop();
}

function humanAct(action) {
  if (!game || game.roundOver || game.current !== 0) return;
  const input = $('chat-text');
  const say = input.value.trim().slice(0, 200);
  try {
    game.act(0, action, sel.q, sel.f, say || undefined);
  } catch (e) {
    toast(e.message);
    return;
  }
  if (say) {
    input.value = '';
    syncSayHint();
    bubble(0, say);
    stick = true;
  }
  if (game.roundOver) onRoundOver();
  else if (action === 'bid') {
    if (say) chatter.onHumanSay(say, game.lastBid);
    else chatter.onBid(0);
  }
  render();
  runLoop();
}

function syncSayHint() {
  $('controls').classList.toggle('with-say', !!$('chat-text').value.trim());
}

$('chat-text').addEventListener('input', syncSayHint);

function bubble(i, text) {
  bubbles[i] = { text, ts: Date.now() };
  renderSeats();
  setTimeout(renderSeats, 9200);
}


function render() {
  if (!game) return;
  renderQuit();
  renderSeats();
  renderBid();
  renderMine();
  renderControls();
  renderLog();
}

function seatPos(i, n) {
  const a = Math.PI / 2 + (2 * Math.PI * i) / n;
  return { x: 50 + 40 * Math.cos(a), y: 50 + 37 * Math.sin(a) };
}

function renderSeats() {
  if (!game) return;
  const n = game.players.length;
  $('seats').innerHTML = game.players.map((p, i) => {
    const { x, y } = seatPos(i, n);
    const turn = i === game.current && !game.roundOver && game.winner === null;
    const acted = lastAct[i] && Date.now() - lastAct[i] < 450;
    const cls = ['seat', p.isHuman && 'me', turn && 'turn', p.diceCount === 0 && 'out', typing.has(i) && 'typing', thinking === i && 'thinking', game.winner === i && 'winner', acted && 'acted'].filter(Boolean).join(' ');
    const pips = Array.from({ length: 5 }, (_, k) => `<i${k < p.diceCount ? '' : ' class="lost"'}></i>`).join('');
    let st = '';
    if (p.diceCount === 0) st = 'вне игры';
    else if (thinking === i) st = 'думает…';
    else if (typing.has(i)) st = 'печатает…';
    else if (turn) st = p.isHuman ? 'твой ход' : 'ходит';
    if (game.winner === i) st = vf(p.name, 'победитель', 'победительница');
    const age = bubbles[i] ? Date.now() - bubbles[i].ts : Infinity;
    const b = age < 9000 ? `<span class="bub${age < 300 ? ' new' : ''}">${esc(bubbles[i].text)}</span>` : '';
    const side = x < 35 ? 'l' : x > 65 ? 'r' : 'c';
    const pl = y < 25 ? 'below' : y > 75 || Math.abs(y - 50) < 12 ? 'above' : x < 50 ? 'right' : 'left';
    return `<div class="${cls}" style="--x:${x.toFixed(1)}%;--y:${y.toFixed(1)}%;--c:${col(i)}" data-i="${i}" data-side="${side}" data-pl="${pl}">` +
      `<span class="ava" aria-hidden="true">${esc(p.name[0])}</span><span class="nm">${esc(p.name)}</span>` +
      `<span class="cnt" aria-hidden="true">${p.diceCount}</span><span class="pips" role="img" aria-label="Костей: ${p.diceCount}">${pips}</span>` +
      `<span class="st">${st}</span>${b}</div>`;
  }).join('');
}

function lastResultText() {
  for (let k = game.events.length - 1; k >= 0; k--) if (game.events[k].kind === 'result') return game.events[k].text;
  return '';
}

function renderBid() {
  const el = $('bid');
  const key = `${gid}|${game.roundNo}|${game.bids.length}|${game.roundOver}`;
  const changed = key !== lastBidKey;
  lastBidKey = key;
  renderBidInner(el);
  if (changed) el.querySelector('.big')?.classList.add('changed');
}

function renderBidInner(el) {
  if (game.roundOver) {
    const r = game.result;
    const bn = nameOf(r.bid.player);
    el.innerHTML = `<div class="label">Вскрытие · ${vf(bn, 'ставил', 'ставила')} ${esc(bn)}</div>` +
      `<div class="big"><span class="num">${r.actual}</span><span class="of">при ставке</span><span class="num">${r.bid.quantity}</span><span class="x">×</span>${die(r.bid.face, 'lg')}</div>` +
      `<div class="words">${esc(lastResultText())}</div>`;
    el.className = 'bid reveal-head';
    return;
  }
  const tag = game.palifico ? '<span class="tag">палифико</span>' : '';
  if (game.lastBid) {
    const b = game.lastBid;
    el.innerHTML = `<div class="label">Ставка · ${esc(nameOf(b.player))} ${tag}</div>` +
      `<div class="big"><span class="num">${b.quantity}</span><span class="x">×</span>${die(b.face, 'lg')}</div>` +
      `<div class="words">${esc(bidPhrase(b.quantity, b.face))}</div>`;
  } else {
    el.innerHTML = `<div class="label">Раунд ${game.roundNo} ${tag}</div><div class="big empty"><span class="num">—</span></div>` +
      `<div class="words">Открывает ${esc(nameOf(game.current))}</div>`;
  }
  el.className = 'bid';
}

function renderMine() {
  const me = game.players[0];
  if (me.diceCount === 0 && !(game.roundOver && game.result.dice[0].length)) {
    $('mine').innerHTML = '<div class="label">Ты вне игры</div>';
    return;
  }
  $('mine').innerHTML = `<div class="label">Твои кости</div><div class="row">${me.dice.map(d => die(d)).join('')}</div>`;
}

function defaultSelection() {
  const me = game.players[0];
  const last = game.lastBid;
  let f;
  if (last && game.minLegal(last.face) !== null) f = last.face;
  else {
    const counts = [2, 3, 4, 5, 6].map(x => [x, countMatching(me.dice, x, game.wild())]).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    f = counts[0][0];
    if (game.minLegal(f) === null) f = [1, 2, 3, 4, 5, 6].find(x => game.minLegal(x) !== null);
  }
  sel = { q: game.minLegal(f), f, key: `${gid}|${game.roundNo}|${game.bids.length}` };
}

function renderControls() {
  const c = $('controls');
  if (!game) return;
  $('chat-text').placeholder = 'Сказать что-нибудь за столом…';
  syncSayHint();
  if (game.winner !== null) {
    c.innerHTML = revealHtml() +
      `<div class="row-btns"><button type="button" class="main" data-act="again">Ещё партию</button><button type="button" data-act="setup">Другие соперники</button></div>`;
    return;
  }
  if (game.roundOver) {
    const out = game.players[0].diceCount === 0;
    c.innerHTML = revealHtml() + `<div class="row-btns"><button type="button" class="main" data-act="next">Следующий раунд</button>` +
      (out ? `<button type="button" data-act="watch" aria-pressed="${watching}">${watching ? 'Смотрю до конца' : 'Досмотреть без остановок'}</button>` : '') +
      `</div>`;
    return;
  }
  if (paused) {
    c.innerHTML = `<p class="wait-text">Игра на паузе: ключ API не принят.</p><div class="row-btns"><button type="button" class="main" data-act="resume">Продолжить</button><button type="button" data-act="settings">Настройки</button></div>`;
    return;
  }
  if (game.current !== 0) {
    const who = nameOf(game.current);
    c.innerHTML = `<div class="wait"><span class="wait-text">${thinking === game.current ? `${esc(who)} думает…` : `Ходит ${esc(who)}`}</span></div>`;
    return;
  }
  const key = `${gid}|${game.roundNo}|${game.bids.length}`;
  if (sel.key !== key) defaultSelection();
  const total = game.totalDice();
  const mins = [1, 2, 3, 4, 5, 6].map(f => game.minLegal(f)).filter(q => q !== null);
  if (!mins.length) {
    c.innerHTML = `<div class="your-turn">Твой ход</div><p class="wait-text">Повышать дальше некуда: остаётся вскрываться.</p>` +
      `<div class="acts"><button type="button" class="main" data-act="call">Не верю</button>` +
      (game.calza ? `<button type="button" data-act="exact">Ровно</button>` : '') + `</div>`;
    return;
  }
  const minAny = Math.min(...mins);
  const qs = [];
  for (let q = minAny; q <= total; q++) qs.push(`<button type="button" data-q="${q}" aria-pressed="${q === sel.q}">${q}</button>`);
  const fs = [1, 2, 3, 4, 5, 6].map(f => `<button type="button" data-f="${f}" aria-pressed="${f === sel.f}" ${game.minLegal(f) === null ? 'disabled' : ''} aria-label="Номинал ${f}">${die(f, 'sm')}</button>`).join('');
  const legal = game.isLegalBid(sel.q, sel.f);
  const has = !!game.lastBid;
  let hint = '';
  if (settings.hints) {
    const parts = [];
    if (has) parts.push(`текущая ставка правдива с шансом ${Math.round(bidOdds(game, 0, game.lastBid.quantity, game.lastBid.face).true * 100)}%`);
    if (legal) parts.push(`твоя ${sel.q}×${sel.f} — ${Math.round(bidOdds(game, 0, sel.q, sel.f).true * 100)}%`);
    if (parts.length) hint = `<p class="hint">Подсказка: ${parts.join(', ')}.</p>`;
  }
  hint += '<p class="say-hint">Текст из поля «Сказать» уйдёт вместе с ходом.</p>';
  $('chat-text').placeholder = 'Реплика к ходу или просто сказать…';
  c.innerHTML = `<div class="your-turn">Твой ход${game.palifico ? ' · палифико' : ''}</div>` +
    `<div class="qs" role="group" aria-label="Количество">${qs.join('')}</div>` +
    `<div class="fs" role="group" aria-label="Номинал">${fs}</div>` +
    `<div class="acts"><button type="button" class="main" data-act="bid" ${legal ? '' : 'disabled'}>Ставлю ${sel.q}×${die(sel.f, 'xs')}</button>` +
    `<button type="button" data-act="call" ${has ? '' : 'disabled'}>Не верю</button>` +
    (game.calza ? `<button type="button" data-act="exact" ${has ? '' : 'disabled'}>Ровно</button>` : '') + `</div>` + hint;
  const row = c.querySelector('.qs');
  const pressed = row && row.querySelector('[aria-pressed=true]');
  if (pressed) row.scrollLeft = pressed.offsetLeft - row.offsetLeft - row.clientWidth / 2 + pressed.offsetWidth / 2;
}

function revealHtml() {
  const r = game.result;
  const f = r.bid.face;
  const rows = game.players.map((p, i) => {
    const d = r.dice[i];
    if (!d.length) return '';
    const hits = d.filter(x => x === f || (r.wild && f !== 1 && x === 1)).length;
    const cls = ['rv-row', i === r.loser && 'lost', i === r.caller && 'caller', i === r.bid.player && 'bidder'].filter(Boolean).join(' ');
    return `<div class="${cls}" style="--c:${col(i)}"><b>${esc(p.name)}</b><span class="rv-dice">${d.map(x => die(x, (x === f || (r.wild && f !== 1 && x === 1)) ? 'sm hit' : 'sm dim')).join('')}</span><span class="rv-n">${hits}</span></div>`;
  }).join('');
  return `<div class="reveal"><div class="rv-title">На столе ${r.actual} при ставке ${r.bid.quantity}×${die(f, 'xs')}</div>${rows}<p class="outcome">${esc(lastResultText())}</p></div>`;
}

$('controls').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled || !game) return;
  if (b.dataset.q) {
    sel.q = Number(b.dataset.q);
    if (!game.isLegalBid(sel.q, sel.f)) {
      const f = [2, 3, 4, 5, 6, 1].find(x => game.isLegalBid(sel.q, x));
      if (f) sel.f = f;
    }
    renderControls();
    return;
  }
  if (b.dataset.f) {
    sel.f = Number(b.dataset.f);
    if (!game.isLegalBid(sel.q, sel.f)) sel.q = game.minLegal(sel.f);
    renderControls();
    return;
  }
  const act = b.dataset.act;
  if (act === 'bid' || act === 'call' || act === 'exact') humanAct(act);
  else if (act === 'next') nextRound();
  else if (act === 'watch') { watching = !watching; renderControls(); if (watching) scheduleNext(); }
  else if (act === 'again') { if (settings.randomEach) shuffleOpponents(); newGame(); }
  else if (act === 'setup') backToSetup();
  else if (act === 'resume') { paused = false; render(); runLoop(); }
  else if (act === 'settings') showTab('settings');

});

function eventHtml(e, delay = null) {
  const me = e.player === 0 ? ' data-me="1"' : '';
  const who = e.player !== undefined ? `<span class="who">${esc(nameOf(e.player))}</span>` : '';
  const say = e.say ? `<q class="say">${esc(e.say)}</q>` : '';
  const vars = [e.player !== undefined ? `--c:${col(e.player)}` : '', delay !== null ? `--d:${delay}ms` : ''].filter(Boolean).join(';');
  const style = vars ? ` style="${vars}"` : '';
  const f = delay !== null ? ' fresh' : '';
  switch (e.kind) {
    case 'round': return `<li class="ev ev-round${f}"${style}><span class="txt">${esc(e.text)}</span></li>`;
    case 'bid': return `<li class="ev ev-bid${f}"${me}${style}>${who}<span class="txt">ставит <b>${e.quantity}×${die(e.face, 'xs')}</b></span>${say}</li>`;
    case 'call': return `<li class="ev ev-call${f}"${me}${style}>${who}<span class="txt">${e.exact ? 'Ровно!' : 'Не верю!'}</span>${say}</li>`;
    case 'result': return `<li class="ev ev-result${f}"${style}><span class="txt">${esc(e.text)}</span></li>`;
    case 'win': return `<li class="ev ev-win${f}"${style}><span class="txt">${esc(e.text)}</span></li>`;
    case 'say': return `<li class="ev ev-say${f}"${me}${style}>${who}${say}</li>`;
    default: return `<li class="ev ev-sys${f}"${style}><span class="txt">${esc(e.text || '')}</span></li>`;
  }
}

let stick = true;
let programmaticScroll = 0;
let unseen = 0;

function toBottom() {
  const feed = $('feed');
  programmaticScroll = Date.now();
  feed.scrollTop = feed.scrollHeight;
  unseen = 0;
  $('jump').hidden = true;
}

$('feed').addEventListener('scroll', () => {
  if (Date.now() - programmaticScroll < 150) return;
  const feed = $('feed');
  stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
  if (stick) { unseen = 0; $('jump').hidden = true; }
}, { passive: true });

$('jump').addEventListener('click', () => { stick = true; toBottom(); });

new ResizeObserver(() => { if (stick) toBottom(); }).observe($('log'));

function renderLog() {
  if (!game) return;
  const fresh = renderedEvents > 0 || game.events.length < 3;
  let html = '';
  let k = 0;
  const now = Date.now();
  for (; renderedEvents < game.events.length; renderedEvents++) {
    const e = game.events[renderedEvents];
    if (e.player !== undefined) lastAct[e.player] = now;
    html += eventHtml(e, fresh ? Math.min(k++ * 160, 960) : null);
  }
  if (!html) return;
  $('log').insertAdjacentHTML('beforeend', html);
  if (stick) toBottom();
  else {
    unseen += k || 1;
    $('jump').textContent = `Новые сообщения (${unseen}) ↓`;
    $('jump').hidden = false;
  }
  renderSeats();
}

$('chat').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('chat-text');
  const text = input.value.trim();
  if (!text || !game) return;
  input.value = '';
  syncSayHint();
  game.events.push({ kind: 'say', player: 0, say: text, round: game.roundNo });
  bubble(0, text);
  stick = true;
  renderLog();
  chatter.onHumanSay(text);
});


const money = x => (x >= 0.1 ? `$${x.toFixed(2)}` : x >= 0.001 ? `$${x.toFixed(4)}` : `$${x.toFixed(6)}`);
const pct = x => `${Math.round(x * 100)}%`;

function table(id, head, rows) {
  $(id).classList.add('stack');
  $(id).innerHTML = `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, k) => `<td data-l="${esc(head[k])}">${c}</td>`).join('')}</tr>`).join('')}</tbody>`;
}

function renderStats() {
  const S = computeStats();
  const rows = Object.entries(S).map(([n, s]) => statRow(n, s)).sort((a, b) => b.bids - a.bids);
  table('players', ['Игрок', 'Партий', 'Побед', 'Ставок', 'Блеф', 'Ложные', 'Опора', 'В единицы', 'Открытие', 'Шаг', '«Не верю»', 'Успешно', '«Ровно»', 'В точку'],
    rows.length ? rows.map(r => [esc(r.name), r.games, r.wins, r.bids, r.bluff, r.lie, r.backing, r.ones, r.open, r.jump, r.calls, r.callsWon, r.exacts, r.exactsWon])
      : [['Пока пусто', '', '', '', '', '', '', '', '', '', '', '', '', '']]);

  const rep = cacheReport();
  $('cache-advice').innerHTML = rep.advice.map(a => `<li>${esc(a)}</li>`).join('');
  if (rep.empty) {
    $('cache-summary').innerHTML = '';
    for (const id of ['cache-sims', 'cache-layers', 'cache-checks']) $(id).innerHTML = '';
    return;
  }
  const kinds = Object.entries(rep.kinds).map(([k, v]) => `${k === 'react' ? 'реплики' : 'ходы'}: ${v.n}`).join(', ');
  $('cache-summary').innerHTML = `<div class="kpis">` +
    `<div><b>${money(rep.totalCost)}</b><span>потрачено всего</span></div>` +
    `<div><b>${money(rep.perMove)}</b><span>в среднем за запрос</span></div>` +
    `<div><b>${rep.used}</b><span>запросов (${esc(kinds)})</span></div>` +
    `<div><b>${pct(rep.actualOut / (rep.totalCost || 1))}</b><span>расходов на выход</span></div></div>`;
  table('cache-sims', ['Стратегия', 'Вход за 100 запросов', 'Экономия', 'Из кэша', ''],
    rep.sims.map(s => {
      const cur = s === rep.current;
      return [esc(s.label) + (s === rep.best ? ' <span class="badge">лучшая</span>' : ''), money(s.per100), pct(s.saving), pct(s.hit),
        cur ? '<span class="badge on">сейчас</span>' : `<button type="button" class="apply" data-bps="${s.bps}" data-ttl="${s.ttl}">Применить</button>`];
    }));
  table('cache-layers', ['Слой', 'Версий', 'Запросов на версию', 'Медианная пауза между повторами', '≈ токенов'],
    rep.layers.map(l => [esc(l.label), l.versions, l.reuse.toFixed(1), l.gap === null ? '—' : l.gap < 90 ? `${Math.round(l.gap)} с` : `${(l.gap / 60).toFixed(1)} мин`, Math.round(l.tokens)]));
  table('cache-checks', ['Стратегия', 'Запросов', 'Факт', 'Расчёт', 'Расхождение', 'Из кэша', 'Записей на 100'],
    rep.checks.map(c => [esc(c.label), c.n, money(c.actual), money(c.simulated), `${c.error >= 0 ? '+' : ''}${Math.round(c.error * 100)}%`, pct(c.hit), Math.round(c.writesPer100)]));
}

$('cache-sims').addEventListener('click', e => {
  const b = e.target.closest('button.apply');
  if (!b) return;
  settings = { ...settings, cacheBps: b.dataset.bps, cacheTtl: b.dataset.ttl };
  saveSettings(settings);
  toast(`Стратегия кэша: ${strategyLabel(b.dataset.bps, b.dataset.ttl)}`);
  renderStats();
});


function fillSettings() {
  const f = $('settings');
  f.skin.innerHTML = Object.entries(SKINS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  f.model.innerHTML = Object.entries(MODELS).map(([k, v]) => `<option value="${k}">${v.label} · $${v.input}/$${v.output} за 1M</option>`).join('');
  f.talkModel.innerHTML = '<option value="">Та же, что для ходов</option>' + Object.entries(MODELS).map(([k, v]) => `<option value="${k}">${v.label} · $${v.input}/$${v.output} за 1M</option>`).join('');
  for (const k of ['humanName', 'humanGender', 'skin', 'chat', 'speed', 'apiKey', 'model', 'talkModel', 'effort', 'cacheTtl', 'ghToken', 'gistId']) f[k].value = settings[k] ?? '';
  f.calza.checked = !!settings.calza;
  f.hints.checked = !!settings.hints;
  for (const d of [1, 2, 3]) f[`bp${d}`].checked = String(settings.cacheBps).includes(String(d));
}

function readSettings() {
  const f = $('settings');
  const next = { ...settings };
  for (const k of ['humanName', 'humanGender', 'skin', 'chat', 'apiKey', 'model', 'talkModel', 'effort', 'cacheTtl', 'ghToken', 'gistId']) next[k] = f[k].value.trim();
  next.humanName = next.humanName || 'Игрок';
  next.speed = Math.max(0, Math.min(5000, Number(f.speed.value) || 0));
  next.calza = f.calza.checked;
  next.hints = f.hints.checked;
  next.cacheBps = [1, 2, 3].filter(d => f[`bp${d}`].checked).join('');
  return next;
}

$('settings').addEventListener('submit', e => {
  e.preventDefault();
  settings = readSettings();
  saveSettings(settings);
  applySkin();
  renderPick();
  renderHeaderSub();
  toast('Сохранено');
  if (game && paused) { paused = false; render(); runLoop(); }
  if (game) render();
});

$('settings').skin.addEventListener('change', e => {
  settings = { ...settings, skin: e.target.value };
  saveSettings(settings);
  applySkin();
});

$('skin-next').addEventListener('click', () => {
  const keys = Object.keys(SKINS);
  settings = { ...settings, skin: keys[(keys.indexOf(settings.skin) + 1) % keys.length] };
  saveSettings(settings);
  applySkin();
  if (!$('tab-settings').hidden) $('settings').skin.value = settings.skin;
  toast(`Оформление: ${SKINS[settings.skin].label}`, 1800);
});

async function autoSync() {
  if (!settings.ghToken) return;
  roundsSinceSync = 0;
  try {
    const r = await sync();
    settings = getSettings();
    $('sync-status').textContent = `Синхронизировано: раундов ${r.rounds}, запросов ${r.calls}.`;
  } catch (e) {
    $('sync-status').textContent = `Синхронизация не удалась: ${e.message}.`;
  }
}

$('sync').addEventListener('click', async () => {
  settings = readSettings();
  saveSettings(settings);
  if (!settings.ghToken) { $('sync-status').textContent = 'Сначала впиши GitHub-токен.'; return; }
  $('sync-status').textContent = 'Синхронизирую…';
  try {
    const r = await sync();
    settings = getSettings();
    $('settings').gistId.value = settings.gistId;
    $('sync-status').textContent = `${r.created ? 'Gist создан. ' : ''}Синхронизировано: раундов ${r.rounds}, запросов ${r.calls}.`;
  } catch (e) {
    $('sync-status').textContent = `Не получилось: ${e.message}.`;
  }
});

$('export').addEventListener('click', async () => {
  const text = JSON.stringify(getData());
  $('io').value = text;
  try { await navigator.clipboard.writeText(text); toast('Данные скопированы'); } catch { toast('Данные в поле ниже, скопируй их вручную'); }
});

$('import').addEventListener('click', () => {
  try {
    const d = JSON.parse($('io').value);
    if (!d || !Array.isArray(d.rounds)) throw new Error();
    setData(mergeData(getData(), d));
    toast(`Добавлено. Теперь раундов: ${getData().rounds.length}`);
  } catch {
    toast('Это не похоже на данные игры');
  }
});

$('reset').addEventListener('click', () => {
  if (!resetArmed) {
    resetArmed = true;
    $('reset').textContent = 'Точно стереть? Нажми ещё раз';
    setTimeout(() => { resetArmed = false; $('reset').textContent = 'Стереть статистику'; }, 4000);
    return;
  }
  resetArmed = false;
  resetData();
  $('reset').textContent = 'Стереть статистику';
  toast('Статистика стёрта на этом устройстве. В gist она останется, пока не синхронизируешь заново.', 5000);
});

document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

function renderBuild() {
  $('build').textContent = `сборка ${BUILD}`;
  $('build').title = `Сборка ${BUILD} от ${BUILT}`;
  $('build-info').textContent = `Сборка ${BUILD} от ${BUILT}.`;
}

applySkin();
renderBuild();
renderPick();
$('random-each').checked = !!settings.randomEach;
if (settings.ghToken) autoSync();
