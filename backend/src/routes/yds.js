// YDS kelime tekrari: kisinin kart durumlari + ayarlari, ve "bugun kac kelime calisti" liderligi.
// Kart durumu (aralikli tekrar zamanlamasi) istemcide hesaplanir; sunucu saklar ve gunluk sayimi tutar.
import { requireUser } from '../auth.js';
import { bad, todayStr, userToday, publicUser } from '../util.js';
import { scopeGroup, idList } from '../groups.js';

const CARD_ID = /^[1-9]-\d{1,4}$/; // <tablo>-<sira>, ornek 1-23
const MAX_STATE = 400; // bir kartin JSON durumu (karakter)
const MAX_IMPORT = 10000;

function cardState(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('Kart durumu gecersiz', { state: 'gecersiz' });
  const json = JSON.stringify(v);
  if (json.length > MAX_STATE) throw bad('Kart durumu cok buyuk', { state: 'cok buyuk' });
  return { json, learned: v.s === 1 && !v.k ? 1 : 0, known: v.k ? 1 : 0 };
}
const cardId = (v) => {
  if (typeof v !== 'string' || !CARD_ID.test(v)) throw bad('Kart kimligi gecersiz', { card: 'gecersiz' });
  return v;
};

export default async function routes(app) {
  const db = app.db;
  const upsert = db.prepare(`INSERT INTO yds_cards (user_id,card_id,state,learned,known,day,updated_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(user_id,card_id) DO UPDATE SET state=excluded.state, learned=excluded.learned, known=excluded.known,
    day=COALESCE(excluded.day, yds_cards.day), updated_at=excluded.updated_at`);

  app.get('/api/yds/state', async (req) => {
    const me = requireUser(req);
    const cards = {};
    for (const r of db.prepare('SELECT card_id,state FROM yds_cards WHERE user_id=?').all(me.id)) {
      try { cards[r.card_id] = JSON.parse(r.state); } catch { /* bozuk satir atlanir */ }
    }
    const s = db.prepare('SELECT data FROM yds_settings WHERE user_id=?').get(me.id);
    let settings = null;
    try { settings = s ? JSON.parse(s.data) : null; } catch { settings = null; }
    return { cards, settings, today: userToday(db, me.id) };
  });

  // graded=true: bugun puanlandi (liderlige sayilir). Biliyorum / geri alma graded=false gonderir, gun degismez
  app.put('/api/yds/cards/:id', async (req) => {
    const me = requireUser(req);
    const id = cardId(req.params.id);
    const b = req.body || {};
    const st = cardState(b.state);
    upsert.run(me.id, id, st.json, st.learned, st.known, b.graded === true ? userToday(db, me.id) : null, Date.now());
    return { ok: true };
  });

  app.delete('/api/yds/cards/:id', async (req) => {
    const me = requireUser(req);
    db.prepare('DELETE FROM yds_cards WHERE user_id=? AND card_id=?').run(me.id, cardId(req.params.id));
    return { ok: true };
  });

  // Toplu yukleme (yedekten): mevcut ilerlemenin yerine gecer
  app.put('/api/yds/cards', async (req) => {
    const me = requireUser(req);
    const cards = req.body?.cards;
    if (!cards || typeof cards !== 'object' || Array.isArray(cards)) throw bad('cards nesne olmali', { cards: 'gecersiz' });
    const ids = Object.keys(cards);
    if (ids.length > MAX_IMPORT) throw bad(`En fazla ${MAX_IMPORT} kart yuklenebilir`, { cards: 'cok fazla' });
    const rows = ids.map((id) => [cardId(id), cardState(cards[id])]);
    const now = Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM yds_cards WHERE user_id=?').run(me.id);
      for (const [id, st] of rows) upsert.run(me.id, id, st.json, st.learned, st.known, null, now);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { ok: true, count: rows.length };
  });

  app.delete('/api/yds/cards', async (req) => {
    const me = requireUser(req);
    db.prepare('DELETE FROM yds_cards WHERE user_id=?').run(me.id);
    return { ok: true };
  });

  app.put('/api/yds/settings', async (req) => {
    const me = requireUser(req);
    const s = req.body?.settings;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw bad('Ayarlar gecersiz', { settings: 'gecersiz' });
    const json = JSON.stringify(s);
    if (json.length > 1000) throw bad('Ayarlar cok buyuk', { settings: 'cok buyuk' });
    db.prepare('INSERT INTO yds_settings (user_id,data,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at').run(me.id, json, Date.now());
    return { ok: true };
  });

  // Liderlik: ?group= verilirse o grubun uyeleri, yoksa YDS calisan herkes. Bugun = her kisinin kendi gunu
  app.get('/api/yds/leaderboard', async (req) => {
    const me = requireUser(req);
    const groupId = scopeGroup(db, me, req.query.group);
    const users = groupId
      ? db.prepare(`SELECT u.* FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND u.active=1 AND u.kind<>'manager'`).all(groupId)
      : db.prepare(`SELECT u.* FROM users u WHERE u.active=1 AND u.kind<>'manager' AND (u.id=? OR EXISTS (SELECT 1 FROM yds_cards c WHERE c.user_id=u.id))`).all(me.id);
    if (!users.length) return { group_id: groupId, rows: [] };
    const agg = new Map();
    for (const r of db.prepare(`SELECT user_id, day, COUNT(*) n, SUM(learned) l, SUM(known) k FROM yds_cards WHERE user_id IN (${idList(users.map((u) => u.id))}) GROUP BY user_id, day`).all()) {
      const a = agg.get(r.user_id) || { days: {}, learned: 0, known: 0 };
      if (r.day) a.days[r.day] = r.n;
      a.learned += r.l; a.known += r.k;
      agg.set(r.user_id, a);
    }
    const now = new Date();
    const rows = users.map((u) => {
      const a = agg.get(u.id) || { days: {}, learned: 0, known: 0 };
      return { user: publicUser(u), me: u.id === me.id, today: a.days[todayStr(now, u.tz)] || 0, learned: a.learned, known: a.known };
    }).filter((r) => r.me || r.today > 0 || r.learned > 0 || r.known > 0);
    rows.sort((x, y) => y.today - x.today || y.learned - x.learned || x.user.display_name.localeCompare(y.user.display_name, 'tr'));
    return { group_id: groupId, rows: rows.map((r, i) => ({ rank: i + 1, ...r })) };
  });

}
