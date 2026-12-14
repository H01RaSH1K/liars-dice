export const MAX_DICE = 5;

function rand6() {
  const a = new Uint32Array(1);
  do { crypto.getRandomValues(a); } while (a[0] >= 4294967292);
  return (a[0] % 6) + 1;
}

export function roll(n) {
  return Array.from({ length: n }, rand6).sort((x, y) => x - y);
}

export function countMatching(dice, face, wild) {
  if (face === 1 || !wild) return dice.filter(d => d === face).length;
  return dice.filter(d => d === face || d === 1).length;
}

export class IllegalMove extends Error {}

export class Game {
  constructor(names, { calza = true } = {}) {
    this.players = names.map((name, i) => ({
      name, isHuman: i === 0, diceCount: MAX_DICE, dice: [], hadPalifico: false, lostStreak: 0,
    }));
    this.calza = calza;
    this.roundNo = 0;
    this.events = [];
    this.winner = null;
    this.startRound(Math.floor(Math.random() * names.length), false);
  }

  alive() { return this.players.map((p, i) => i).filter(i => this.players[i].diceCount > 0); }

  nextAlive(i) {
    const n = this.players.length;
    for (let s = 1; s <= n; s++) {
      const j = (i + s) % n;
      if (this.players[j].diceCount > 0) return j;
    }
    return i;
  }

  totalDice() { return this.players.reduce((s, p) => s + p.diceCount, 0); }
  get lastBid() { return this.bids[this.bids.length - 1] || null; }
  wild() { return !this.palifico; }

  log(kind, text, extra = {}) { this.events.push({ kind, text, round: this.roundNo, ...extra }); }

  startRound(starter, palifico) {
    this.roundNo++;
    for (const p of this.players) p.dice = p.diceCount > 0 ? roll(p.diceCount) : [];
    this.bids = [];
    this.palifico = palifico;
    this.roundOver = false;
    this.result = null;
    this.current = this.players[starter].diceCount > 0 ? starter : this.nextAlive(starter);
    this.log('round', `Раунд ${this.roundNo}. Начинает ${this.players[this.current].name}.` +
      (palifico ? ' Палифико: единицы не джокеры, номинал менять нельзя.' : ''));
  }

  isLegalBid(q, f) {
    if (!Number.isInteger(q) || !Number.isInteger(f) || f < 1 || f > 6 || q < 1 || q > this.totalDice()) return false;
    const last = this.lastBid;
    if (this.palifico) return !last || (f === last.face && q > last.quantity);
    if (!last) return f !== 1;
    if (last.face === 1) return f === 1 ? q > last.quantity : q >= 2 * last.quantity + 1;
    if (f === 1) return q >= Math.ceil(last.quantity / 2);
    return q > last.quantity || (q === last.quantity && f > last.face);
  }

  minLegal(f) {
    for (let q = 1; q <= this.totalDice(); q++) if (this.isLegalBid(q, f)) return q;
    return null;
  }

  countOnTable(face) {
    return this.players.reduce((s, p) => s + countMatching(p.dice, face, this.wild()), 0);
  }

  act(pi, action, quantity, face, say) {
    if (this.roundOver || this.winner !== null) throw new IllegalMove('Раунд уже закончен');
    if (pi !== this.current) throw new IllegalMove('Сейчас не твой ход');
    const p = this.players[pi];
    if (action === 'bid') {
      if (!this.isLegalBid(quantity, face)) throw new IllegalMove(`Нельзя поставить ${quantity}×${face}`);
      this.bids.push({ player: pi, quantity, face });
      this.log('bid', `${p.name}: ${quantity}×${face}`, { player: pi, quantity, face, say });
      this.current = this.nextAlive(pi);
      return null;
    }
    if (!this.lastBid) throw new IllegalMove('Ставок ещё нет');
    if (action === 'call') return this.resolve(pi, false, say);
    if (action === 'exact') {
      if (!this.calza) throw new IllegalMove('«Ровно» выключено');
      return this.resolve(pi, true, say);
    }
    throw new IllegalMove('Неизвестное действие');
  }

  resolve(ci, exact, say) {
    const bid = this.lastBid;
    const actual = this.countOnTable(bid.face);
    const caller = this.players[ci];
    const bidder = this.players[bid.player];
    this.log('call', `${caller.name}: ${exact ? 'Ровно' : 'Не верю'}!`, { player: ci, exact, say });
    let success, loser, starter, outcome;
    if (exact) {
      success = actual === bid.quantity;
      if (success) {
        const gained = caller.diceCount < MAX_DICE;
        if (gained) caller.diceCount++;
        loser = null; starter = ci;
        outcome = `Ровно ${actual}, в точку! ` + (gained ? `${caller.name} возвращает кость.` : `${caller.name} и так при полном наборе костей.`);
      } else {
        loser = ci; starter = ci;
        outcome = `На столе ${actual}, мимо. ${caller.name} теряет кость.`;
      }
    } else {
      success = actual < bid.quantity;
      loser = success ? bid.player : ci;
      starter = loser;
      outcome = `На столе ${actual}. ` + (success ? `${bidder.name} теряет кость.` : `Ставка честная, ${caller.name} теряет кость.`);
    }
    let palificoNext = false;
    if (loser !== null) {
      const lp = this.players[loser];
      lp.diceCount--;
      lp.lostStreak++;
      if (lp.diceCount === 1 && !lp.hadPalifico && this.alive().length >= 2) { lp.hadPalifico = true; palificoNext = true; }
      if (lp.diceCount === 0) outcome += ` ${lp.name} выбывает.`;
    }
    this.players.forEach((p, i) => { if (i !== loser) p.lostStreak = 0; });
    this.result = {
      caller: ci, exact, bid: { ...bid }, actual, success, loser, starter, palificoNext,
      palifico: this.palifico, wild: this.wild(),
      dice: this.players.map(p => [...p.dice]),
      bids: this.bids.map(b => ({ ...b })),
      diceCounts: this.players.map(p => p.dice.length),
    };
    this.log('result', outcome, { result: this.result });
    this.roundOver = true;
    const alive = this.alive();
    if (alive.length === 1) {
      this.winner = alive[0];
      this.log('win', `${this.players[alive[0]].name} выигрывает партию!`);
    }
    return this.result;
  }

  nextRound() {
    if (!this.roundOver || this.winner !== null) return;
    this.startRound(this.result.starter, this.result.palificoNext);
  }
}
