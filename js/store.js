import { countMatching } from './engine.js?v=8';
import { faceProb, pAtLeast } from './probs.js?v=8';
import { bidWords } from './util.js?v=8';
import { PERSONAS } from './personas.js?v=8';

const KEY = 'ld-data';
const SETTINGS = 'ld-settings';
const LINES = 'ld-lines';
const MAX_CALLS = 2500;
const MAX_ROUNDS = 5000;

function load(k, def) {
  try { const v = JSON.parse(localStorage.getItem(k)); return v ?? def; } catch { return def; }
}
function save(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
}

let data = load(KEY, { rounds: [], calls: [] });
if (!Array.isArray(data.rounds)) data.rounds = [];
if (!Array.isArray(data.calls)) data.calls = [];
let statsMemo = null;
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const getData = () => data;
export function setData(d) {
  data = { rounds: (d.rounds || []).slice(-MAX_ROUNDS), calls: (d.calls || []).slice(-MAX_CALLS) };
  statsMemo = null;
  save(KEY, data);
}

export const DEFAULTS = {
  humanName: 'Данила', humanGender: 'm', apiKey: '', model: 'claude-haiku-5-5', talkModel: 'claude-sonnet-5-5',
  cacheBps: '123', cacheTtl: '5m', effort: 'medium',
  calza: true, chat: 'normal', hints: false, skin: 'tavern',
  bots: ['Рокко', 'Ингрид', 'Скарлетт'], randomEach: false, ghToken: '', gistId: '', speed: 700,
};

export function getSettings() {
  const s = { ...DEFAULTS, ...load(SETTINGS, {}) };
  const bots = (Array.isArray(s.bots) ? s.bots : []).filter(n => PERSONAS[n]).slice(0, 5);
  s.bots = bots.length ? bots : [...DEFAULTS.bots];
  return s;
}
export function saveSettings(s) { save(SETTINGS, s); }

export function genderOf(name) {
  if (PERSONAS[name]) return PERSONAS[name].gender;
  const s = getSettings();
  return name === s.humanName ? s.humanGender : 'm';
}

export function vf(name, male, female) {
  return genderOf(name) === 'f' ? female : male;
}

export function logCall(rec) {
  data.calls.push({ id: uid(), ...rec });
  if (data.calls.length > MAX_CALLS) data.calls = data.calls.slice(-MAX_CALLS);
  save(KEY, data);
}

export function recordRound(game, gameId) {
  const r = game.result;
  data.rounds.push({
    id: uid(), ts: Date.now(), game: gameId,
    names: game.players.map(p => p.name),
    dice: r.dice, bids: r.bids, wild: r.wild,
    caller: r.caller, exact: r.exact, success: r.success, loser: r.loser,
    total: r.diceCounts.reduce((a, b) => a + b, 0),
    winner: game.winner,
  });
  if (data.rounds.length > MAX_ROUNDS) data.rounds = data.rounds.slice(-MAX_ROUNDS);
  statsMemo = null;
  save(KEY, data);
}

function blank() {
  return { bids: 0, bidsFalse: 0, bluffs: 0, backing: 0, onesBase: 0, onesSwitch: 0, opens: 0, openRatio: 0,
    raises: 0, jump: 0, calls: 0, callsWon: 0, exacts: 0, exactsWon: 0, games: new Set(), wins: 0 };
}

function selfOdds(r, b) {
  const mine = r.dice[b.player] || [];
  const own = countMatching(mine, b.face, r.wild);
  return { own, p: pAtLeast(r.total - mine.length, b.quantity - own, faceProb(b.face, r.wild)) };
}

export function computeStats() {
  if (statsMemo) return statsMemo;
  const S = {};
  const get = n => (S[n] ||= blank());
  for (const r of data.rounds) {
    const all = r.dice.flat();
    r.names.forEach((n, i) => { if (r.dice[i]?.length) get(n).games.add(r.game); });
    r.bids.forEach((b, i) => {
      const s = get(r.names[b.player]);
      const { own, p } = selfOdds(r, b);
      s.bids++;
      s.backing += Math.min(1, own / b.quantity);
      if (p < 0.5) s.bluffs++;
      if (countMatching(all, b.face, r.wild) < b.quantity) s.bidsFalse++;
      const prev = r.bids[i - 1];
      if (!prev) { s.opens++; s.openRatio += b.quantity / (r.total * faceProb(b.face, r.wild)); return; }
      if (r.wild && prev.face !== 1) { s.onesBase++; if (b.face === 1) s.onesSwitch++; }
      if (prev.face !== 1 && b.face !== 1) { s.raises++; s.jump += b.quantity - prev.quantity; }
    });
    const c = get(r.names[r.caller]);
    if (r.exact) { c.exacts++; if (r.success) c.exactsWon++; }
    else { c.calls++; if (r.loser !== r.caller) c.callsWon++; }
    if (r.winner !== null && r.winner !== undefined) get(r.names[r.winner]).wins++;
  }
  statsMemo = S;
  return S;
}

const pc = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');

export function statRow(name, s) {
  return {
    name, games: s.games.size, wins: s.wins, bids: s.bids,
    bluff: pc(s.bluffs, s.bids), lie: pc(s.bidsFalse, s.bids),
    backing: s.bids ? Math.round((s.backing / s.bids) * 100) + '%' : '—',
    ones: pc(s.onesSwitch, s.onesBase), open: s.opens ? (s.openRatio / s.opens).toFixed(2) : '—',
    jump: s.raises ? (s.jump / s.raises).toFixed(2) : '—',
    calls: s.calls, callsWon: pc(s.callsWon, s.calls), exacts: s.exacts, exactsWon: pc(s.exactsWon, s.exacts),
  };
}

export function dossierFor(names) {
  const S = computeStats();
  return names.map(n => {
    const s = S[n];
    if (!s || s.bids < 3) return `- ${n}: данных почти нет.`;
    const r = statRow(n, s);
    return `- ${n} (ставок ${r.bids}, партий ${r.games}, побед ${r.wins}): блефует (ставит то, во что по своим костям сам не верит) в ${r.bluff} ставок; ` +
      `ставка в среднем на ${r.backing} закрыта своими костями; не подтвердилось при вскрытии ${r.lie}; ` +
      `уходит в единицы в ${r.ones} случаев, когда может; открывает в среднем на ${r.open} от ожидания; средний шаг повышения ${r.jump}; ` +
      `«не верю» ${r.calls} раз, успешно ${r.callsWon}; «ровно» ${r.exacts} раз, в точку ${r.exactsWon}.`;
  }).join('\n');
}

function when(r, gameId, now) {
  if (r.game === gameId) return 'в этой партии';
  const days = (now - r.ts) / 864e5;
  if (days < 0.5) return 'сегодня';
  if (days < 7) return 'на днях';
  return 'давно';
}

export function memorable(names, gameId, limit = 3) {
  const set = new Set(names);
  const now = Date.now();
  const found = [];
  const rounds = data.rounds.slice(-400);
  for (let i = rounds.length - 1; i >= 0 && found.length < 24; i--) {
    const r = rounds[i];
    const bid = r.bids[r.bids.length - 1];
    if (!bid) continue;
    const caller = r.names[r.caller];
    const bidder = r.names[bid.player];
    const t = when(r, gameId, now);
    const bw = `«${bidWords(bid.quantity, bid.face)}»`;
    let text = null;
    if (r.exact && r.success) text = `${t}: ${caller} ${vf(caller, 'угадал', 'угадала')} «ровно» на ставке ${bw}`;
    else if (!r.exact && r.success && selfOdds(r, bid).own === 0) text = `${t}: ${bidder} ${vf(bidder, 'попался', 'попалась')} на ставке ${bw} без единой подходящей кости, ${vf(caller, 'вскрыл', 'вскрыла')} ${caller}`;
    else if (!r.exact && !r.success && selfOdds(r, bid).p < 0.35) text = `${t}: ${bidder} ${vf(bidder, 'рискнул', 'рискнула')} ставкой ${bw}, ${caller} не ${vf(caller, 'поверил', 'поверила')} и ${vf(caller, 'сам потерял', 'сама потеряла')} кость`;
    else if (r.loser !== null && r.loser !== undefined && r.dice[r.loser]?.length === 1) text = `${t}: ${r.names[r.loser]} ${vf(r.names[r.loser], 'вылетел', 'вылетела')} из партии`;
    if (r.winner !== null && r.winner !== undefined) {
      const w = `${t}: ${r.names[r.winner]} ${vf(r.names[r.winner], 'выиграл', 'выиграла')} партию`;
      if (set.has(r.names[r.winner])) found.push(w);
    }
    if (text && (set.has(caller) || set.has(bidder))) found.push(text);
  }
  const uniq = [...new Set(found)];
  const pick = [];
  while (uniq.length && pick.length < limit) {
    const k = Math.floor(Math.random() * Math.min(uniq.length, 8));
    pick.push(uniq.splice(k, 1)[0]);
  }
  return pick;
}

export function getLines(name) {
  return load(LINES, {})[name] || [];
}
export function addLine(name, text) {
  const all = load(LINES, {});
  all[name] = [...(all[name] || []), text].slice(-8);
  save(LINES, all);
}

export function mergeData(a, b) {
  const byId = (x, y) => {
    const m = new Map();
    for (const it of [...(x || []), ...(y || [])]) if (it && it.id) m.set(it.id, it);
    return [...m.values()].sort((p, q) => p.ts - q.ts);
  };
  return { rounds: byId(a.rounds, b.rounds).slice(-MAX_ROUNDS), calls: byId(a.calls, b.calls).slice(-MAX_CALLS) };
}

export function resetData() { setData({ rounds: [], calls: [] }); }
