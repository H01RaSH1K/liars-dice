export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function weightedPick(items, weight) {
  const total = items.reduce((s, it) => s + Math.max(0, weight(it)), 0);
  if (total <= 0) return null;
  let r = Math.random() * total;
  for (const it of items) {
    r -= Math.max(0, weight(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}

const ENDINGS_VOWEL = ['а', 'я', 'ы', 'и', 'е', 'у', 'ю', 'ой', 'ей', 'ёй'];
const ENDINGS_CONS = ['', 'а', 'у', 'ом', 'е', 'ы'];

const norm = s => String(s).toLowerCase().replace(/ё/g, 'е');
const reCache = new Map();

function nameRegex(name) {
  if (reCache.has(name)) return reCache.get(name);
  const n = norm(name);
  const last = n.slice(-1);
  const stem = 'ая'.includes(last) ? n.slice(0, -1) : n;
  const ends = ('ая'.includes(last) ? ENDINGS_VOWEL : ENDINGS_CONS).map(norm);
  const alts = [...new Set(ends.map(e => stem + e))].sort((a, b) => b.length - a.length).join('|');
  const re = new RegExp(`(?<![\\p{L}])(?:${alts})(?![\\p{L}])`, 'u');
  reCache.set(name, re);
  return re;
}

export function mentions(text, names) {
  const t = norm(text);
  return names.filter(n => nameRegex(n).test(t));
}

const EVERYONE = /(?<![\p{L}])(?:все|всем|всех|ребят|ребята|народ|господа|дамы|коллеги)(?![\p{L}])/u;

export function addressesEveryone(text) {
  return EVERYONE.test(norm(text));
}

export function plural(n, one, few, many) {
  const t = n % 100, u = n % 10;
  if (t > 10 && t < 15) return many;
  if (u === 1) return one;
  if (u > 1 && u < 5) return few;
  return many;
}

const FACES = {
  1: ['единица', 'единицы', 'единиц'],
  2: ['двойка', 'двойки', 'двоек'],
  3: ['тройка', 'тройки', 'троек'],
  4: ['четвёрка', 'четвёрки', 'четвёрок'],
  5: ['пятёрка', 'пятёрки', 'пятёрок'],
  6: ['шестёрка', 'шестёрки', 'шестёрок'],
};

export function bidWords(q, f) {
  return `${q} ${plural(q, ...FACES[f])}`;
}

const UNITS = ['ноль', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const TENS = ['', '', 'двадцать', 'тридцать', 'сорок'];

export function numFem(n) {
  if (n < 10) return UNITS[n];
  if (n < 20) return TEENS[n - 10];
  const t = Math.floor(n / 10), u = n % 10;
  return TENS[t] + (u ? ' ' + UNITS[u] : '');
}

export function bidPhrase(q, f) {
  const s = `${numFem(q)} ${plural(q, ...FACES[f])}`;
  return s[0].toUpperCase() + s.slice(1);
}
