// YDS kelime tekrari: aralikli tekrar (SM-2 benzeri) zamanlamasi. Saf fonksiyonlar; durum sunucuda kart basina JSON olarak saklanir.
// Kart durumu: { s: 0 ogreniliyor | 1 tekrar, st: ogrenme adimi, i: aralik (gun), e: kolaylik, due: ms, n: tekrar sayisi, l: unutma, f: ilk calisildigi gun, u: guncelleme ms }
// Biliyorum: { k: 1, u } (bir daha sorulmaz)
export const MIN = 6e4;
export const DAY = 864e5;

export const DECKS = [
  ['1', 'Kelimeler (isim, sıfat, zarf)'],
  ['2', 'Fiiller'],
  ['3', 'Edatlı fiiller'],
  ['4', "Phrasal verb'ler"],
  ['5', 'Edat alan sıfat ve isimler'],
  ['6', 'Edatlar'],
  ['7', 'Bağlaçlar ve geçiş ifadeleri'],
  ['8', 'Eşdizimler'],
  ['9', 'Fiil tamamlama kalıpları'],
  ['all', 'Hepsi (sıklığa göre)'],
];
export const GRADES = [['Tekrar', 1], ['Zor', 2], ['İyi', 3], ['Kolay', 4]];

const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

function setI(c, d, now) { c.i = Math.max(1, Math.round(d)); c.due = dayStart(now) + c.i * DAY; }

export function sched(o, g, now) {
  const c = o && !o.k ? { ...o } : { s: 0, st: 0, i: 0, e: 2.5, n: 0, l: 0, f: dayKey(now) };
  c.n++; c.u = now;
  if (c.s === 0) {
    if (g === 1) { c.st = 0; c.due = now + MIN; }
    else if (g === 2) c.due = now + (c.st ? 10 : 6) * MIN;
    else if (g === 3) { if (c.st >= 1) { c.s = 1; c.st = 0; setI(c, c.i || 1, now); } else { c.st = 1; c.due = now + 10 * MIN; } }
    else { c.s = 1; c.st = 0; setI(c, c.i ? Math.max(2, c.i * 1.5) : 4, now); }
  } else {
    if (g === 1) { c.l++; c.e = Math.max(1.3, c.e - 0.2); c.i = Math.max(1, Math.round(c.i * 0.5)); c.s = 0; c.st = 1; c.due = now + 10 * MIN; }
    else if (g === 2) { c.e = Math.max(1.3, c.e - 0.15); setI(c, Math.max(c.i * 1.2, c.i + 1), now); }
    else if (g === 3) setI(c, Math.max(c.i * c.e, c.i + 1), now);
    else { c.e += 0.15; setI(c, Math.max(c.i * c.e * 1.3, c.i + 2), now); }
  }
  return c;
}

export function fmtWait(ms) {
  const m = Math.round(ms / MIN);
  if (m < 60) return Math.max(1, m) + ' dk';
  if (m < 1440) return Math.round(m / 60) + ' sa';
  const d = Math.round(ms / DAY);
  if (d < 31) return d + ' gün';
  if (d < 365) return Math.round(d / 30) + ' ay';
  return (d / 365).toFixed(1).replace('.', ',') + ' yıl';
}

export const newToday = (S, now = Date.now()) => { const k = dayKey(now); let n = 0; for (const id in S) if (S[id].f === k) n++; return n; };

// Sıradaki kart: önce vadesi gelen öğrenme kartları, sonra tekrarlar, sonra (günlük sınır içinde) sıklık sırasıyla yeni kelime
export function scan(deck, S, newPer, now = Date.now()) {
  let learn = null, rev = null, soon = null, nn = null, nl = 0, nr = 0, nNew = 0;
  for (const w of deck) {
    const c = S[w.id];
    if (!c) { nNew++; if (!nn) nn = w; continue; }
    if (c.k) continue;
    if (c.s === 0) {
      if (c.due <= now) { nl++; if (!learn || c.due < S[learn.id].due) learn = w; }
      else if (!soon || c.due < S[soon.id].due) soon = w;
    } else if (c.due <= now) { nr++; if (!rev || c.due < S[rev.id].due) rev = w; }
  }
  const left = Math.max(0, newPer - newToday(S, now));
  return { learn, rev, nn: left ? nn : null, nl, nr, nNew: Math.min(left, nNew), nAll: nNew, soon, left };
}

export function deckStats(deck, S) {
  let tot = 0, got = 0, nr = 0, nl = 0, ne = 0, mature = 0, nk = 0;
  for (const w of deck) {
    tot += w.tot;
    const c = S[w.id];
    if (!c) { ne++; continue; }
    if (c.k) { nk++; got += w.tot; continue; }
    if (c.s === 1) { nr++; got += w.tot; if (c.i >= 21) mature++; } else nl++;
  }
  return { tot, got, pct: tot ? (got / tot) * 100 : 0, ne, nl, nr: nr - mature, mature, nk, n: deck.length };
}

export const statusOf = (c) => (!c ? 'new' : c.k ? 'k' : c.s === 0 ? 'l' : 'r');

// ---- Sinav tarihi tahmini ----
const parseKey = (k) => { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const todayStart = (now = Date.now()) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

// Sinava kalan gun (bugun dahil, sinav gunu haric). exam: 'YYYY-MM-DD'
export function daysUntil(exam, now = Date.now()) {
  if (!exam || !/^\d{4}-\d{2}-\d{2}$/.test(exam)) return null;
  return Math.round((parseKey(exam) - todayStart(now)) / DAY);
}

// Son 7 gunde (ya da calismaya baslayali beri, hangisi kisaysa) gunde ortalama yeni kelime; span = kac gunluk veri
export function recentPace(S, now = Date.now()) {
  const t0 = todayStart(now);
  let first = Infinity, n = 0;
  for (const id in S) {
    const f = S[id].f;
    if (!f) continue;
    const t = parseKey(f);
    if (t < first) first = t;
    if (t > t0 - 7 * DAY) n++;
  }
  if (first === Infinity) return { pace: 0, span: 0 };
  const span = Math.min(7, Math.round((t0 - first) / DAY) + 1);
  return { pace: n / span, span };
}

// Bugunden sinava kadar gunde perDay yeni kelime calisilirsa: kelimeler siklik sirasiyla gelir,
// siradaki perDay*gun yeni kelimenin sinav gecisleri bugunku kapsama eklenir
export function project(deck, S, perDay, days, now = Date.now()) {
  let tot = 0, got = 0, have = 0;
  const fresh = [];
  for (const w of deck) {
    tot += w.tot;
    if (S[w.id]) { have++; got += w.tot; } else fresh.push(w);
  }
  const todayLeft = Math.max(0, perDay - newToday(S, now));
  const add = Math.min(fresh.length, Math.max(0, Math.round(todayLeft + perDay * Math.max(0, days - 1))));
  let gain = 0;
  for (let i = 0; i < add; i++) gain += fresh[i].tot;
  return { words: have + add, add, pct: tot ? ((got + gain) / tot) * 100 : 0, all: add >= fresh.length, n: deck.length };
}

// ÖSYM İngilizce YDS / e-YDS sinav tarihleri (kaynak: osym.gov.tr/Sayfa/SinavTakvimi, 14.12.2026'da kontrol edildi).
// Yeni yilin takvimi aciklaninca buraya eklenir; gecmis tarihler arayuzde gosterilmez.
export const OSYM_EXAMS = [
  ['2026-12-19', 'e-YDS 2026/12 İngilizce'],
  ['2027-01-16', 'e-YDS 2027/1 İngilizce'],
  ['2027-02-06', 'e-YDS 2027/2 İngilizce'],
  ['2027-03-28', '2027-YDS/1'],
  ['2027-04-24', 'e-YDS 2027/4 İngilizce'],
  ['2027-06-26', 'e-YDS 2027/6 İngilizce'],
  ['2027-08-21', 'e-YDS 2027/9 İngilizce'],
  ['2027-09-25', 'e-YDS 2027/10 İngilizce'],
  ['2027-10-16', 'e-YDS 2027/11 Farsça/İngilizce'],
  ['2027-11-21', '2027-YDS/2'],
  ['2027-12-18', 'e-YDS 2027/12 İngilizce'],
];
