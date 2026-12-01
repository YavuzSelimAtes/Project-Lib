// Sayfa geri cekilince (duzeltme) EKSI satir yazilmaz: dusen sayfa en yeni pozitif gun kayitlarindan (verilen gunden geriye) alinir,
// kalan (kayit olmayan) kisim baslangic sayfasindan (base_page/pre_pages) dusulur. Hicbir gun/toplam 0'in altina inmez.
// baseFirst: once baslangic sayfasindan dus (eski eksi satirlarin tasinmasinda: gun kayitlari oldugu gibi kalir)
export function shaveLogs(db, e, amount, date, { baseFirst = false } = {}) {
  let rem = amount;
  if (!(rem > 0)) return 0;
  const fromBase = () => {
    const cur = db.prepare('SELECT base_page b FROM entries WHERE id=?').get(e.id);
    const dec = Math.min(rem, cur.b || 0);
    if (dec > 0) db.prepare('UPDATE entries SET base_page=base_page-?, pre_pages=MAX(0,pre_pages-?) WHERE id=?').run(dec, dec, e.id);
    rem -= dec;
  };
  if (baseFirst) fromBase();
  const rows = rem <= 0 ? [] : db.prepare('SELECT id,date,pages_read,page_to FROM reading_logs WHERE entry_id=? AND pages_read>0 ORDER BY (date<=?) DESC, date DESC, id DESC').all(e.id, date || '9999-12-31');
  for (const r of rows) {
    if (rem <= 0) break;
    const take = Math.min(rem, r.pages_read);
    db.prepare('UPDATE reading_logs SET pages_read=pages_read-?, page_to=MAX(0,page_to-?) WHERE id=?').run(take, take, r.id);
    rem -= take;
  }
  if (rem > 0 && !baseFirst) fromBase();
  return amount - rem;
}
