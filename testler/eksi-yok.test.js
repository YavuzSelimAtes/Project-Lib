// Sayfa geri cekilince eksi satir olusmaz; sonraki giris istenen kadar ilerletir (20 yazinca 28 olmaz).
const B = 'http://localhost:4100';
const mk = () => { let ck = ''; return async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', cookie: ck }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) ck = sc.split(';')[0];
  return { s: r.status, j: await r.json().catch(() => null) };
}; };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return ymd(d); };
let fail = 0; const t = (n, ok, x) => { if (!ok) fail++; console.log(ok ? 'OK  ' : 'FAIL', n, ok ? '' : JSON.stringify(x)); };
(async () => {
  const adm = mk(), u = mk();
  await adm('POST', '/api/auth/login', { username: 'admin', password: 'test-admin-123' });
  await u('POST', '/api/auth/register', { username: 'ey' + (Date.now() % 100000), display_name: 'ey', password: 'secret1', avatar: '🦊' });
  const cat = (await adm('POST', '/api/admin/catalog', { type: 'book', title: 'Eksi ' + Date.now(), pages: 500 })).j.item.id;
  const id = (await u('POST', '/api/entries', { catalog_id: cat, status: 'devam', start_date: daysAgo(3), current_page: 0 })).j.entry.id;
  const day = async (n) => (await u('GET', `/api/entries/${id}/day-rows`)).j.days.find((d) => d.date === daysAgo(n))?.pages ?? 0;
  const page = async () => (await u('GET', `/api/entries/${id}`)).j.entry.current_page;
  for (const [n, ago] of [[30, 3], [20, 2], [25, 1]]) await u('PUT', `/api/entries/${id}/day-logs`, { days: [{ date: daysAgo(ago), pages: n }], add: true });
  t('75 sayfada', (await page()) === 75, await page());
  let r = await u('POST', `/api/entries/${id}/progress`, { current_page: 67, confirm: true }); t('8 geri cekildi', r.s === 200, r);
  t('en yeni gunden dustu (25->17), bugun eksi yok', (await day(1)) === 17 && (await day(0)) === 0, [await day(1), await day(0)]);
  const goals = (await u('GET', '/api/me/goals')).j.goals; t('aylik toplam eksi degil', goals.month_pages >= 0, goals);
  r = await u('PUT', `/api/entries/${id}/day-logs`, { days: [{ date: daysAgo(0), pages: 20 }] }); t('bugun 20 yaz', r.s === 200, r);
  t('sayfa tam 20 ilerledi (28 degil)', (await page()) === 87 && (await day(0)) === 20, [await page(), await day(0)]);
  console.log('fail=' + fail); process.exit(fail ? 1 : 0);
})();
