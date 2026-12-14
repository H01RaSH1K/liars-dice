import { PERSONAS } from './personas.js?v=9';
import { botReact } from './bot.js?v=9';
import { getLines, addLine, memorable, vf } from './store.js?v=9';
import { faceProb, pAtLeast } from './probs.js?v=9';
import { sleep, mentions, addressesEveryone, weightedPick, bidWords } from './util.js?v=9';

const MOVE_TALK = { off: () => 0, low: t => 0.35 * t, normal: t => 0.65 * t + 0.05, high: t => Math.min(0.95, 0.9 * t + 0.1) };
const REACT_MULT = { off: 0, low: 0.45, normal: 1, high: 1.5 };
const PICKS = { off: 0, low: 1, normal: 2, high: 3 };
const MAX_INFLIGHT = 3;
const BID_TALK = /\d|единиц|двой|двоек|трой|троек|четв[её]р|пят[её]р|шест[её]р|блеф|вр[её]шь|серь[её]зн|правд|увер/i;

function minBefore(prev, face, palifico) {
  if (!prev) return 1;
  if (palifico) return prev.quantity + 1;
  if (prev.face === 1) return face === 1 ? prev.quantity + 1 : 2 * prev.quantity + 1;
  if (face === 1) return Math.ceil(prev.quantity / 2);
  return face > prev.face ? prev.quantity : prev.quantity + 1;
}

export class Chatter {
  constructor(app) {
    this.app = app;
    this.gen = 0;
    this.inflight = 0;
    this.typing = new Set();
    this.pending = new Map();
    this.recentReacts = [];
  }

  reset() {
    this.gen++;
    this.inflight = 0;
    for (const i of this.typing) this.app.onTyping(i, false);
    this.typing.clear();
    this.pending = new Map();
    this.recentReacts = [];
  }

  get g() { return this.app.game(); }
  level() { return this.app.settings().chat || 'normal'; }
  mult() { return REACT_MULT[this.level()] ?? 1; }
  talkOf(i) { return PERSONAS[this.g.players[i].name]?.talk ?? 0.5; }
  name(i) { return this.g.players[i].name; }
  bots(filter = () => true) {
    return this.g.players.map((p, i) => i).filter(i => !this.g.players[i].isHuman && filter(i));
  }

  recentTalk() {
    const g = this.g;
    const act = e => (e.kind === 'bid' ? ` (ставит ${e.quantity}×${e.face})` : e.kind === 'call' ? (e.exact ? ' (говорит «Ровно»)' : ' (говорит «Не верю»)') : '');
    return g.events.filter(e => e.say).slice(-8).map(e => `- ${g.players[e.player].name}${act(e)}: ${e.say}`).join('\n');
  }

  ctx(i, momentsLimit) {
    const names = this.g.players.map(p => p.name);
    return {
      gid: this.app.gid(),
      recent: this.recentTalk(),
      mine: getLines(this.name(i)).slice(-4),
      moments: momentsLimit ? memorable(names, this.app.gid(), momentsLimit) : [],
    };
  }

  moveCtx(i) {
    const talk = Math.random() < (MOVE_TALK[this.level()] || MOVE_TALK.normal)(this.talkOf(i));
    return { ...this.ctx(i, talk ? 2 : 0), talk };
  }

  afterBid(i) {
    const g = this.g;
    if (!g || g.roundOver) return;
    const b = g.lastBid;
    const round = g.roundNo;
    const me = this.name(i);
    const text = `Ты только что ${vf(me, 'поставил', 'поставила')} ${b.quantity}×${b.face}${g.bids.length === 1 ? ` и ${vf(me, 'открыл', 'открыла')} раунд` : ''}. Можешь бросить к своей ставке короткую реплику или промолчать.`;
    this.react(i, text, { delay: 150, priority: true, stale: () => this.g !== g || g.roundNo !== round || g.roundOver });
  }

  busy(addressed) {
    const now = Date.now();
    this.recentReacts = this.recentReacts.filter(t => now - t < 20000);
    if (this.inflight >= (addressed ? MAX_INFLIGHT + 2 : MAX_INFLIGHT)) return true;
    return !addressed && this.recentReacts.length >= 4;
  }

  async react(i, text, opts = {}) {
    const { delay = 300 + Math.random() * 900, stale = null, depth = 0, addressed = false, priority = false, retry = 0 } = opts;
    const prio = addressed || priority;
    const g = this.g;
    if (!g) return;
    if (this.typing.has(i) || (this.pending.get(i) && !prio)) {
      if (prio && retry < 3) setTimeout(() => this.react(i, text, { ...opts, delay: 300, retry: retry + 1 }), 2500);
      return;
    }
    if (this.busy(prio)) return;
    const gen = this.gen;
    this.inflight++;
    this.pending.set(i, (this.pending.get(i) || 0) + 1);
    this.recentReacts.push(Date.now());
    let started = false;
    try {
      await sleep(delay);
      if (gen !== this.gen || (stale && stale())) return;
      started = true;
      this.typing.add(i);
      this.app.onTyping(i, true);
      const say = await botReact(g, i, text, this.app.settings(), { ...this.ctx(i, 3), addressed });
      if (!say || gen !== this.gen || (stale && stale())) return;
      await sleep(Math.min(2400, 350 + say.length * 28));
      if (gen !== this.gen) return;
      this.typing.delete(i);
      this.app.onTyping(i, false);
      this.say(i, say, depth);
    } catch (e) {
      this.app.onError(e);
    } finally {
      if (gen === this.gen) {
        this.inflight = Math.max(0, this.inflight - 1);
        this.pending.set(i, Math.max(0, (this.pending.get(i) || 1) - 1));
        if (started && this.typing.has(i)) {
          this.typing.delete(i);
          this.app.onTyping(i, false);
        }
      }
    }
  }

  say(i, text, depth = 0) {
    addLine(this.name(i), text);
    this.app.onSay(i, text);
    this.followUp(i, text, depth);
  }

  onMoveSaid(i, text) {
    addLine(this.name(i), text);
    this.followUp(i, text, 0);
  }

  followUp(i, text, depth) {
    if (depth >= 2 || this.level() === 'off') return;
    const speaker = this.name(i);
    const others = this.bots(j => j !== i);
    const named = mentions(text, others.map(j => this.name(j)));
    const target = others.find(j => named.includes(this.name(j)));
    const g = this.g;
    if (target !== undefined) {
      const p = Math.min(0.9, 0.55 * this.mult() * (this.talkOf(target) + 0.3));
      if (Math.random() < p) {
        this.react(target, `${speaker} ${vf(speaker, 'сказал', 'сказала')} тебе: ${text}`, {
          delay: 900 + Math.random() * 1500, depth: depth + 1, stale: () => this.g !== g,
        });
      }
      return;
    }
    if (depth === 0 && Math.random() < 0.1 * this.mult()) {
      const j = weightedPick(others, x => this.talkOf(x));
      if (j !== null) {
        this.react(j, `${speaker} ${vf(speaker, 'сказал', 'сказала')}: ${text}`, {
          delay: 1200 + Math.random() * 1800, depth: depth + 1, stale: () => this.g !== g,
        });
      }
    }
  }

  onGameStart() {
    const m = this.mult();
    if (!m) return;
    const g = this.g;
    const text = `Начинается новая партия. За столом: ${g.players.map(p => p.name).join(', ')}. Можно поздороваться, подколоть кого-то, вспомнить прошлые игры или промолчать.`;
    const pool = this.bots();
    const k = this.level() === 'high' ? 2 : 1;
    for (let n = 0; n < k && pool.length; n++) {
      const i = weightedPick(pool, x => this.talkOf(x));
      if (i === null) break;
      pool.splice(pool.indexOf(i), 1);
      if (Math.random() < 0.85 * Math.min(1, m)) this.react(i, text, { delay: 600 + n * 1800 + Math.random() * 800, stale: () => this.g !== g });
    }
  }

  onRoundStart(palificoPlayer) {
    const m = this.mult();
    const g = this.g;
    if (!m || !g.palifico || palificoPlayer === null || palificoPlayer === undefined) return;
    const pn = this.name(palificoPlayer);
    if (!g.players[palificoPlayer].isHuman && Math.random() < 0.5 * m) {
      this.react(palificoPlayer, 'У тебя осталась последняя кость. Начинается палифико, и открываешь раунд ты.', { stale: () => this.g !== g });
      return;
    }
    const pool = this.bots(j => j !== palificoPlayer);
    if (pool.length && Math.random() < 0.35 * m) {
      const j = weightedPick(pool, x => this.talkOf(x));
      if (j !== null) this.react(j, `${pn} ${vf(pn, 'остался', 'осталась')} с последней костью, начинается раунд палифико.`, { stale: () => this.g !== g });
    }
  }

  onBid(bidder) {
    const m = this.mult();
    const g = this.g;
    if (!m || g.roundOver) return;
    const b = g.lastBid;
    const prev = g.bids[g.bids.length - 2] || null;
    const wild = g.wild();
    const jump = b.quantity - minBefore(prev, b.face, g.palifico);
    const toOnes = wild && prev && prev.face !== 1 && b.face === 1;
    const fromOnes = prev && prev.face === 1 && b.face !== 1;
    const neutral = pAtLeast(g.totalDice(), b.quantity, faceProb(b.face, wild));
    const isHuman = g.players[bidder].isHuman;
    const score = (jump >= 2 ? 1 : 0) + (toOnes ? 0.8 : 0) + (fromOnes ? 0.6 : 0) + (neutral < 0.2 ? 0.8 : 0) + (isHuman ? 0.3 : 0);
    const p = Math.min(0.85, (0.08 + 0.32 * score) * m);
    if (Math.random() >= p) return;
    const pool = this.bots(j => j !== bidder && j !== g.current && g.players[j].diceCount > 0);
    if (!pool.length) return;
    const j = weightedPick(pool, x => this.talkOf(x));
    const bn = this.name(bidder);
    const parts = [`${bn} ${vf(bn, 'поставил', 'поставила')} ${bidWords(b.quantity, b.face)} (${b.quantity}×${b.face}).`];
    if (jump >= 2) parts.push(`Это на ${jump} выше минимально допустимого.`);
    if (toOnes) parts.push(`${vf(bn, 'Ушёл', 'Ушла')} в единицы.`);
    if (fromOnes) parts.push(`${vf(bn, 'Вышел', 'Вышла')} из единиц.`);
    if (neutral < 0.2) parts.push(`Если не знать ничьих костей, шанс такой ставки около ${Math.round(neutral * 100)}%.`);
    const round = g.roundNo;
    this.react(j, parts.join(' '), { stale: () => this.g !== g || g.roundNo !== round || g.roundOver });
  }

  onReveal(r) {
    const m = this.mult();
    const g = this.g;
    const callEv = [...g.events].reverse().find(e => e.kind === 'call');
    const pool = this.bots();
    const heard = g.players[r.caller].isHuman && callEv?.say ? mentions(callEv.say, pool.map(i => this.name(i))) : [];
    const addressed = pool.filter(i => heard.includes(this.name(i))).slice(0, 2);
    if (!m && !addressed.length) return;
    const names = g.players.map(p => p.name);
    const bid = r.bid;
    const bidder = names[bid.player];
    const caller = names[r.caller];
    const loser = r.loser === null ? null : names[r.loser];
    const parts = [`Вскрытие. Последняя ставка: ${bidder} — ${bidWords(bid.quantity, bid.face)}.`];
    parts.push(r.exact ? `${caller} ${vf(caller, 'сказал', 'сказала')} «Ровно».` : `${caller} не ${vf(caller, 'поверил', 'поверила')}.`);
    if (callEv?.say) parts.push(`При этом ${caller} ${vf(caller, 'сказал', 'сказала')}: ${callEv.say}`);
    parts.push(`На столе оказалось ${r.actual}.`);
    if (r.exact) parts.push(r.success ? `${caller} попадает в точку и возвращает кость.` : `${caller} промахивается и теряет кость.`);
    else parts.push(r.success ? `${bidder} ${vf(bidder, 'блефовал', 'блефовала')} и теряет кость.` : `Ставка была честной, кость теряет ${caller}.`);
    const fits = d => d === bid.face || (r.wild && bid.face !== 1 && d === 1);
    parts.push('Подходящих костей у каждого: ' + names.map((n, i) => (r.dice[i].length ? `${n} ${r.dice[i].filter(fits).length}` : null)).filter(Boolean).join(', ') + '.');
    parts.push('Кости всех: ' + names.map((n, i) => (r.dice[i].length ? `${n} ${r.dice[i].join(',')}` : null)).filter(Boolean).join('; ') + '.');
    if (loser !== null) {
      const lp = g.players[r.loser];
      if (lp.diceCount === 0) parts.push(`${loser} ${vf(loser, 'выбыл', 'выбыла')} из партии.`);
      else if (lp.lostStreak >= 2) parts.push(`${loser}: ${lp.lostStreak}-я потеря кости подряд.`);
      if (r.palificoNext) parts.push(`${loser} ${vf(loser, 'остался', 'осталась')} с последней костью, следующий раунд палифико.`);
    }
    if (g.winner !== null) parts.push(`Партия окончена, ${vf(names[g.winner], 'победил', 'победила')} ${names[g.winner]}.`);
    const text = parts.join(' ');

    const weight = i => {
      let w = 0.3;
      if (i === r.caller) w = 1 + (r.success ? 0.4 : 0);
      if (i === bid.player) w = Math.max(w, 1 + (r.success ? 0.3 : 0));
      if (i === r.loser) w += 0.5;
      if (i === r.loser && g.players[i].diceCount === 0) w += 1.2;
      if (i === g.winner) w += 1;
      return w * this.talkOf(i);
    };
    const gen = this.gen;
    let delay = 500 + Math.random() * 700;
    for (const i of addressed) {
      pool.splice(pool.indexOf(i), 1);
      this.react(i, `${text}\n${caller} ${vf(caller, 'обращался', 'обращалась')} к тебе.`, { delay, addressed: true, priority: true, stale: () => this.gen !== gen });
      delay += 1400 + Math.random() * 1600;
    }
    const k = m ? Math.max(0, (PICKS[this.level()] ?? 2) - addressed.length) : 0;
    for (let n = 0; n < k && pool.length; n++) {
      const i = weightedPick(pool, weight);
      if (i === null) break;
      pool.splice(pool.indexOf(i), 1);
      const force = n === 0 && m >= 1 && !addressed.length;
      if (force || Math.random() < Math.min(0.95, weight(i) * m * 0.9)) {
        this.react(i, text, { delay, stale: () => this.gen !== gen });
        delay += 1400 + Math.random() * 1600;
      }
    }
  }

  onHumanSay(text, bid = null) {
    const g = this.g;
    const human = g.players.find(p => p.isHuman).name;
    const pool = this.bots();
    if (!pool.length) return;
    const named = mentions(text, pool.map(i => this.name(i)));
    const targets = pool.filter(i => named.includes(this.name(i))).slice(0, 2);
    const question = text.includes('?');
    const lb = g.lastBid;
    const bidder = !bid && lb && !g.roundOver && !g.players[lb.player].isHuman ? lb.player : null;
    if (!targets.length) {
      if (this.level() === 'off') return;
      const all = addressesEveryone(text);
      const left = pool.filter(i => !bid || i !== g.current || pool.length === 1);
      if (bidder !== null && !all && left.includes(bidder) && (question || BID_TALK.test(text))) {
        targets.push(bidder);
        left.splice(left.indexOf(bidder), 1);
      }
      while (targets.length < (all ? 2 : 1) && left.length) {
        const i = weightedPick(left, x => this.talkOf(x) + 0.3);
        if (i === null) break;
        left.splice(left.indexOf(i), 1);
        targets.push(i);
      }
    }
    let delay = 500 + Math.random() * 800;
    for (const i of targets) {
      const toYou = named.includes(this.name(i));
      const lines = [bid
        ? `${human} ${vf(human, 'поставил', 'поставила')} ${bid.quantity}×${bid.face} и ${vf(human, 'сказал', 'сказала')}: ${text}`
        : `${human} ${vf(human, 'написал', 'написала')} за столом: ${text}`];
      if (toYou) lines.push('Это обращено к тебе.');
      else if (i === bidder) lines.push('Последняя ставка твоя, так что это, скорее всего, к тебе.');
      if (question && (toYou || i === bidder)) lines.push('Это вопрос: ответь на него.');
      this.react(i, lines.join('\n'), { delay, addressed: toYou || i === bidder, priority: true, stale: () => this.g !== g });
      delay += 1500 + Math.random() * 1500;
    }
  }

}
