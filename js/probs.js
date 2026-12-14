import { countMatching } from './engine.js?v=7';

function comb(n, k) {
  let r = 1;
  for (let i = 1; i <= k; i++) r = r * (n - k + i) / i;
  return r;
}

export function pAtLeast(n, k, p) {
  if (k <= 0) return 1;
  if (k > n) return 0;
  let s = 0;
  for (let i = k; i <= n; i++) s += comb(n, i) * p ** i * (1 - p) ** (n - i);
  return Math.min(1, s);
}

export function pExactly(n, k, p) {
  if (k < 0 || k > n) return 0;
  return comb(n, k) * p ** k * (1 - p) ** (n - k);
}

export function faceProb(face, wild) {
  return face === 1 || !wild ? 1 / 6 : 1 / 3;
}

export function bidOdds(game, me, q, f) {
  const wild = game.wild();
  const own = countMatching(game.players[me].dice, f, wild);
  const unknown = game.totalDice() - game.players[me].diceCount;
  const p = faceProb(f, wild);
  return { own, true: pAtLeast(unknown, q - own, p), exact: pExactly(unknown, q - own, p) };
}

export function optionsByFace(game, me) {
  const faces = game.palifico && game.lastBid ? [game.lastBid.face] : [1, 2, 3, 4, 5, 6];
  const total = game.totalDice();
  const out = [];
  for (const f of faces) {
    const q0 = game.minLegal(f);
    if (q0 === null) continue;
    let q50 = null;
    for (let q = q0; q <= total; q++) {
      if (bidOdds(game, me, q, f).true >= 0.5) q50 = q; else break;
    }
    const qs = new Set([q0]);
    if (q50 !== null) qs.add(q50);
    const next = (q50 ?? q0) + 1;
    if (next <= total && game.isLegalBid(next, f)) qs.add(next);
    for (const q of [...qs].sort((a, b) => a - b)) {
      const o = bidOdds(game, me, q, f);
      out.push({ q, f, p: o.true, own: o.own });
    }
  }
  return out;
}
