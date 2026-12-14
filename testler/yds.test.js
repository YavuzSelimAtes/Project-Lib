// YDS kelime tekrari: kart durumu kaydi, ayarlar, toplu yukleme ve "bugun kac kelime" liderligi.
// Calisan test backend'i gerekir (node testler/start-backend.js --fresh).
const B = 'http://localhost:4100';
const mk = () => { let ck = ''; return async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', cookie: ck }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) ck = sc.split(';')[0];
  return { s: r.status, j: await r.json().catch(() => null) };
}; };
let fail = 0;
const t = (n, ok, x) => { if (!ok) fail++; console.log(ok ? 'OK  ' : 'FAIL', n, ok ? '' : JSON.stringify(x)); };
const acc = (u) => ({ username: u, display_name: u, password: 'secret1', avatar: '🦊' });
const st = (s = 0) => ({ s, st: 0, i: s ? 3 : 0, e: 2.5, due: Date.now(), n: 1, l: 0, f: 'x', u: Date.now() });
(async () => {
  const a = mk(), b = mk(), c = mk(), anon = mk();
  const sfx = Date.now() % 100000;
  await a('POST', '/api/auth/register', acc('ydsa' + sfx));
  await b('POST', '/api/auth/register', acc('ydsb' + sfx));
  await c('POST', '/api/auth/register', acc('ydsc' + sfx));

  let r = await anon('GET', '/api/yds/state'); t('girissiz 401', r.s === 401, r);
  r = await a('GET', '/api/yds/state'); t('bos durum', r.s === 200 && Object.keys(r.j.cards).length === 0 && r.j.settings === null && /^\d{4}-\d{2}-\d{2}$/.test(r.j.today), r);
  r = await a('PUT', '/api/yds/cards/x-1', { state: st() }); t('gecersiz kart kimligi 400', r.s === 400, r);
  r = await a('PUT', '/api/yds/cards/1-1', { state: 'abc' }); t('gecersiz durum 400', r.s === 400, r);
  r = await a('PUT', '/api/yds/cards/1-1', { state: { x: 'a'.repeat(500) } }); t('cok buyuk durum 400', r.s === 400, r);

  for (const id of ['1-1', '1-2', '1-3']) await a('PUT', `/api/yds/cards/${id}`, { state: st(id === '1-3' ? 1 : 0), graded: true });
  await a('PUT', '/api/yds/cards/1-4', { state: { k: 1, u: 1 }, graded: false }); // biliyorum: bugune sayilmaz
  await a('PUT', '/api/yds/cards/1-1', { state: st(1), graded: true }); // ayni kart ikinci kez: tek sayilir
  await b('PUT', '/api/yds/cards/2-5', { state: st(), graded: true });
  r = await a('GET', '/api/yds/state'); t('durumlar okunur', Object.keys(r.j.cards).length === 4 && r.j.cards['1-4'].k === 1 && r.j.cards['1-1'].s === 1, r);

  r = await a('GET', '/api/yds/leaderboard');
  const ra = r.j.rows.find((x) => x.user.display_name === 'ydsa' + sfx), rb = r.j.rows.find((x) => x.user.display_name === 'ydsb' + sfx);
  t('liderlik: a bugun 3, ogrenilen 2, biliyor 1', ra && ra.today === 3 && ra.learned === 2 && ra.known === 1 && ra.me === true, r.j);
  t('liderlik: b bugun 1, a b nin onunde', rb && rb.today === 1 && ra.rank < rb.rank, r.j);
  t('liderlik: hic calismayan c listede yok', !r.j.rows.some((x) => x.user.display_name === 'ydsc' + sfx), r.j);
  r = await c('GET', '/api/yds/leaderboard'); t('c kendini gorur (0)', r.j.rows.some((x) => x.me && x.today === 0), r.j);

  // geri alma (graded=false) gunu degistirmez; silme sayimi dusurur
  await a('DELETE', '/api/yds/cards/1-2');
  r = await a('GET', '/api/yds/leaderboard'); t('silinen kart sayimdan duser', r.j.rows.find((x) => x.me).today === 2, r.j);

  // grup kapsami
  const g = await a('POST', '/api/groups', { name: 'YDS grup' });
  r = await a('GET', `/api/yds/leaderboard?group=${g.j.id ?? g.j.group?.id}`); t('grup kapsami: yalniz uyeler', r.s === 200 && r.j.rows.length === 1 && r.j.rows[0].me, r);
  r = await b('GET', `/api/yds/leaderboard?group=${g.j.id ?? g.j.group?.id}`); t('uye olmayan grup 403', r.s === 403, r);

  // ayarlar
  r = await a('PUT', '/api/yds/settings', { settings: { deck: '2', newPer: 30 } }); t('ayar kaydi', r.s === 200, r);
  r = await a('GET', '/api/yds/state'); t('ayar okunur', r.j.settings.deck === '2' && r.j.settings.newPer === 30, r.j.settings);

  // toplu yukleme + sifirlama
  r = await b('PUT', '/api/yds/cards', { cards: { '1-10': st(1), '3-2': { k: 1, u: 1 } } }); t('yedek yukleme', r.s === 200 && r.j.count === 2, r);
  r = await b('GET', '/api/yds/state'); t('yedek eskiyi degistirir', Object.keys(r.j.cards).sort().join() === '1-10,3-2', r.j);
  r = await b('PUT', '/api/yds/cards', { cards: { bad: st() } }); t('yedekte gecersiz kimlik 400', r.s === 400, r);
  r = await b('DELETE', '/api/yds/cards'); t('sifirlama', r.s === 200, r);
  r = await b('GET', '/api/yds/state'); t('sifirlama sonrasi bos', Object.keys(r.j.cards).length === 0, r.j);
  r = await a('GET', '/api/yds/state'); t('baskasinin sifirlamasi etkilemez', Object.keys(r.j.cards).length === 3, r.j);

  console.log(fail ? `\n${fail} test BASARISIZ` : '\nTum testler gecti');
  process.exit(fail ? 1 : 0);
})();
