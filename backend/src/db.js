import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { norm } from './services/sources.js';
import { createManager } from './groups.js';
import { syncReadPosts } from './services/posts.js';
import { shaveLogs } from './services/logshave.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '..', 'data');
export const DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(DATA_DIR, 'kutuphane.db');
export const COVERS_DIR = process.env.COVERS_DIR ? path.resolve(process.env.COVERS_DIR) : path.join(path.dirname(DB_PATH), 'covers');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  avatar TEXT NOT NULL DEFAULT '🙂',
  color TEXT NOT NULL DEFAULT '#6366f1',
  must_change INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('book','movie','series')),
  title TEXT NOT NULL,
  author_or_creator TEXT,
  year INTEGER,
  pages INTEGER,
  description TEXT,
  cover_url TEXT,
  external_id TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  seasons INTEGER,
  norm TEXT NOT NULL DEFAULT '',
  listed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_ext ON catalog(source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_catalog_type ON catalog(type);
CREATE TABLE IF NOT EXISTS search_cache (
  key TEXT PRIMARY KEY,
  fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('book','movie','series')),
  title TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'acik' CHECK (status IN ('acik','inceleniyor','tamamlandi','reddedildi')),
  admin_note TEXT,
  resolved_catalog_id INTEGER REFERENCES catalog(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  catalog_id INTEGER NOT NULL REFERENCES catalog(id),
  type TEXT NOT NULL CHECK (type IN ('book','movie','series')),
  status TEXT NOT NULL CHECK (status IN ('devam','bitti','birakildi','planlandi')),
  start_date TEXT,
  end_date TEXT,
  total_pages INTEGER,
  current_page INTEGER NOT NULL DEFAULT 0,
  base_page INTEGER NOT NULL DEFAULT 0,
  season INTEGER,
  episode INTEGER,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entries_user ON entries(user_id);
CREATE INDEX IF NOT EXISTS idx_entries_catalog ON entries(catalog_id);
CREATE TABLE IF NOT EXISTS reading_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  page_from INTEGER NOT NULL,
  page_to INTEGER NOT NULL,
  pages_read INTEGER NOT NULL,
  estimated INTEGER NOT NULL DEFAULT 0,
  UNIQUE (entry_id, date)
);
CREATE INDEX IF NOT EXISTS idx_logs_user_date ON reading_logs(user_id, date);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  asker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT,
  answered_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link_type TEXT,
  link_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);
CREATE TABLE IF NOT EXISTS editions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catalog_id INTEGER NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
  language TEXT,
  publisher TEXT,
  pub_norm TEXT NOT NULL DEFAULT '',
  pages INTEGER,
  year INTEGER,
  isbn TEXT,
  cover_url TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT,
  language_guessed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_editions_catalog ON editions(catalog_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_editions_ext ON editions(source, external_id) WHERE external_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS edition_fetches (
  catalog_id INTEGER NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
  src TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (catalog_id, src)
);
CREATE TABLE IF NOT EXISTS series_seasons (
  catalog_id INTEGER NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
  season INTEGER NOT NULL,
  episodes INTEGER NOT NULL,
  total_episodes INTEGER NOT NULL,
  runtime INTEGER,
  UNIQUE (catalog_id, season)
);
CREATE TABLE IF NOT EXISTS series_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  episodes INTEGER NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_series_progress_user ON series_progress(user_id, date);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_push_sub_user ON push_subscriptions(user_id);
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_token TEXT NOT NULL UNIQUE,
  name TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (user_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_group_members_group ON group_members(group_id);
CREATE TABLE IF NOT EXISTS entry_groups (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (entry_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_entry_groups_group ON entry_groups(group_id);
CREATE TABLE IF NOT EXISTS comment_groups (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (comment_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_comment_groups_group ON comment_groups(group_id);
CREATE TABLE IF NOT EXISTS question_groups (
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_question_groups_group ON question_groups(group_id);
CREATE TABLE IF NOT EXISTS rating_groups (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  catalog_id INTEGER NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, catalog_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_rating_groups_group ON rating_groups(group_id);
CREATE TABLE IF NOT EXISTS account_links (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_account_links_group ON account_links(group_id);
CREATE TABLE IF NOT EXISTS push_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  own_events INTEGER NOT NULL DEFAULT 1,
  family_updates INTEGER NOT NULL DEFAULT 1,
  reminders INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS push_log (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, day)
);
CREATE TABLE IF NOT EXISTS book_ratings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  catalog_id INTEGER NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, catalog_id, metric)
);
CREATE INDEX IF NOT EXISTS idx_book_ratings_cat ON book_ratings(catalog_id);
CREATE TABLE IF NOT EXISTS comment_reactions (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);
CREATE TABLE IF NOT EXISTS comment_reaction_notified (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (comment_id, user_id)
);
CREATE TABLE IF NOT EXISTS congrats (
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (sender_id, entry_id)
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  catalog_id INTEGER NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, id);
CREATE TABLE IF NOT EXISTS user_goals (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  monthly_pages INTEGER NOT NULL DEFAULT 0,
  yearly_books INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  page TEXT,
  emailed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback(user_id, created_at);
-- Hikayeler: yazar bolum bolum yayinlar; secili gruplar okur, okuma yeri kisiye ozel
CREATE TABLE IF NOT EXISTS stories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT,
  color TEXT NOT NULL DEFAULT '#8a3a1f',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS story_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_story_chapters ON story_chapters(story_id, n);
CREATE TABLE IF NOT EXISTS story_groups (
  story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (story_id, group_id)
);
CREATE TABLE IF NOT EXISTS story_progress (
  story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (story_id, user_id)
);
CREATE TABLE IF NOT EXISTS story_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES story_comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_story_comments ON story_comments(story_id, id);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- read | watch | started | finished | comment | rating
  entry_id INTEGER REFERENCES entries(id) ON DELETE CASCADE,
  catalog_id INTEGER REFERENCES catalog(id) ON DELETE CASCADE,
  ref_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  day TEXT,
  data TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_updated ON posts(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_lookup ON posts(user_id, entry_id, kind, day);
CREATE TABLE IF NOT EXISTS post_likes (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS post_like_notified (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS post_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_comments ON post_comments(post_id, id);
CREATE TABLE IF NOT EXISTS story_chapter_reads (
  chapter_id INTEGER NOT NULL REFERENCES story_chapters(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (chapter_id, user_id)
);
CREATE TABLE IF NOT EXISTS story_chapter_ratings (
  chapter_id INTEGER NOT NULL REFERENCES story_chapters(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chapter_id, user_id)
);
CREATE TABLE IF NOT EXISTS group_mutes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, group_id)
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
-- YDS kelime tekrari: kart basina aralikli tekrar durumu (state JSON istemcinin). day = kisinin kendi gunune gore son puanladigi gun (liderlik)
CREATE TABLE IF NOT EXISTS yds_cards (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  state TEXT NOT NULL,
  learned INTEGER NOT NULL DEFAULT 0,
  known INTEGER NOT NULL DEFAULT 0,
  day TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, card_id)
);
CREATE INDEX IF NOT EXISTS idx_yds_day ON yds_cards(day);
CREATE TABLE IF NOT EXISTS yds_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

// Eski veritabanlarina sonradan eklenen kolonlar
const COLUMNS = [
  ['users', 'must_change', 'INTEGER NOT NULL DEFAULT 0'],
  ['entries', 'base_page', 'INTEGER NOT NULL DEFAULT 0'],
  ['entries', 'pre_pages', 'INTEGER NOT NULL DEFAULT 0'], // kitap eklenirken zaten okunmus baslangic sayfasi: donemin 'toplam okunan'ina eklenir (gunluk ortalama/rekor/seriye girmez). base_page ise duzeltmelerle de artar
  ['users', 'active', 'INTEGER NOT NULL DEFAULT 1'],
  ['catalog', 'listed', 'INTEGER NOT NULL DEFAULT 1'],
  ['catalog', 'norm', "TEXT NOT NULL DEFAULT ''"],
  ['catalog', 'wrong', 'INTEGER NOT NULL DEFAULT 0'], // admin 'yanlis kitap' isareti: aramada/ekleme cakismasinda yok sayilir
  ['reading_logs', 'estimated', 'INTEGER NOT NULL DEFAULT 0'],
  // v5 (YENI_ISTEKLER)
  ['users', 'name_changed', 'INTEGER NOT NULL DEFAULT 0'],
  ['entries', 'edition_id', 'INTEGER REFERENCES editions(id) ON DELETE SET NULL'],
  ['catalog', 'runtime', 'INTEGER'],
  ['catalog', 'show_status', 'TEXT'],
  ['catalog', 'seasons_fetched_at', 'INTEGER'],
  ['catalog', 'languages', 'TEXT'],
  ['catalog', 'edition_count', 'INTEGER'],
  ['catalog', 'runtime_checked', 'INTEGER'],
  // v5.1
  ['entries', 'finished_pages', 'INTEGER'], // bitti kitapta bitis aninda sabitlenen okunan toplam (baski degisince gecmis istatistik oynamaz)
  ['entries', 'finished_episodes', 'INTEGER'], // bitti dizide bitis aninda sabitlenen bolum / dakika
  ['entries', 'finished_minutes', 'INTEGER'],
  // v9
  ['catalog', 'genre', 'TEXT'], // kitap turu: 'kurgu' | 'felsefe' (puanlama metrikleri bu ture gore)
  ['reading_logs', 'no_streak', 'INTEGER NOT NULL DEFAULT 0'], // gecmise dolgu satiri: ortalamaya girer, seri/rekora girmez
  ['reading_logs', 'touched', 'INTEGER NOT NULL DEFAULT 0'], // kullanici o gun sayfa guncelledi (satir tahmini olsa bile seriye sayilir)
  ['reading_logs', 'note', 'TEXT'], // otomatik 0 gibi satirlara dusulen not
  ['groups', 'invite_name', 'TEXT'], // katilim sayfasinda 'X seni davet etti' adi (bos = yonetici hesap adi)
  ['groups', 'name', 'TEXT'], // grubun gorunen adi (bos = Aile Kutuphanesi)
  ['catalog', 'created_by', 'INTEGER'], // kataloga ekleyen grup sahibi (bos = eski/sistem kaydi; sadece platform yoneticisi siler)
  ['users', 'group_id', 'INTEGER'], // kullanicinin kutuphane grubu (groups.id)
  ['users', 'email', 'TEXT'], // opsiyonel, benzersiz, kucuk harf (sifre sifirlama henuz yok)
  ['users', 'kind', "TEXT NOT NULL DEFAULT 'user'"], // 'manager' = grup yonetici hesabi (sifreyle girilmez, okumaz; yalniz gecisle)
  ['book_ratings', 'comment', 'TEXT'], // her puanlama basligi icin istege bagli yorum
  ['notifications', 'group_id', 'INTEGER'], // bildirimin ait oldugu grup (susturma/filtre)
  ['notifications', 'archived', 'INTEGER NOT NULL DEFAULT 0'], // 5 gunden eskiler arsive
  ['users', 'shelf', 'TEXT'], // raf duzeni JSON: {frame, order:[entryId], books:{entryId:{color,style}}}
  ['users', 'tz', 'TEXT'], // kisinin IANA saat dilimi (bos = sunucu saat dilimi)
  ['users', 'story_author', 'INTEGER NOT NULL DEFAULT 0'], // 1 = hikaye yazip yayinlayabilir (simdilik sadece ysates)
];
function migrate(db) {
  for (const [table, col, def] of COLUMNS) {
    const have = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
    if (!have) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL');
  if (!db.prepare("SELECT 1 FROM meta WHERE key='story_author_v1'").get()) {
    db.exec("UPDATE users SET story_author=1 WHERE username='ysates'");
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('story_author_v1', ?)").run(new Date().toISOString());
  }
  // Film sureleri bir kez sifirlanir ve Wikidata'dan yeniden hesaplanir (hatali/supheli degerler duzelsin; arka planda lazy-fill)
  if (!db.prepare("SELECT 1 FROM meta WHERE key='runtime_v2'").get()) {
    db.exec("UPDATE catalog SET runtime=NULL, runtime_checked=NULL WHERE type='movie' AND source='wikipedia'");
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('runtime_v2', ?)").run(new Date().toISOString());
  }
  // Gec girilen gunler artik seriye sayilir: eski 'gec' isaretleri bir kez kaldirilir (kayit acilisindaki 'kalan sayfa' satirlari, kayit tarihinden +-1 gun icinde olanlar, korunur)
  if (!db.prepare("SELECT 1 FROM meta WHERE key='late_streak_v1'").get()) {
    db.exec("UPDATE reading_logs SET no_streak=0 WHERE no_streak=1 AND estimated=0 AND entry_id IN (SELECT id FROM entries WHERE ABS(julianday(reading_logs.date) - julianday(substr(entries.created_at,1,10))) > 1)");
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('late_streak_v1', ?)").run(new Date().toISOString());
  }
  // Veri duzeltmeleri (bir kez): (1) 'Sayfa guncelle' ile geri gidilince bugune yazilan negatif duzeltme satiri, geri kalan kayitlar zaten sayfa numarasina esitse silinir
  // (yanlis girilen gun duzeltilince okunan toplam sayfa sayisi bozulmasin). (2) Tek basina duran tahmini gunler (kullanicinin kendi guncelledigi gun) seriye sayilir.
  if (!db.prepare("SELECT 1 FROM meta WHERE key='fix_neg_touched_v1'").get()) {
    db.exec("DELETE FROM reading_logs WHERE pages_read<0 AND (SELECT COALESCE(SUM(r2.pages_read),0) FROM reading_logs r2 WHERE r2.entry_id=reading_logs.entry_id AND r2.id<>reading_logs.id) = (SELECT e.current_page-e.base_page FROM entries e WHERE e.id=reading_logs.entry_id AND e.status='devam')");
    db.exec("UPDATE reading_logs SET touched=1 WHERE estimated=1 AND touched=0 AND no_streak=0 AND pages_read>0 AND NOT EXISTS (SELECT 1 FROM reading_logs r2 WHERE r2.entry_id=reading_logs.entry_id AND r2.estimated=1 AND r2.id<>reading_logs.id AND ABS(julianday(r2.date)-julianday(reading_logs.date))=1)");
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('fix_neg_touched_v1', ?)").run(new Date().toISOString());
  }
  // Gruplar (bir kez): her yoneticiye bir grup + katilim linki; mevcut tum uyeler ilk yoneticinin grubuna alinir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='groups_v1'").get()) {
    const ins = db.prepare('INSERT INTO groups (owner_id,invite_token,created_at) VALUES (?,?,?)');
    for (const a of db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id").all()) {
      const g = ins.run(a.id, crypto.randomBytes(18).toString('base64url'), new Date().toISOString());
      db.prepare('UPDATE users SET group_id=? WHERE id=?').run(g.lastInsertRowid, a.id);
    }
    db.exec('UPDATE users SET group_id=(SELECT MIN(id) FROM groups) WHERE group_id IS NULL');
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('groups_v1', ?)").run(new Date().toISOString());
  }
  // Uyelik tablosu (bir kez): users.group_id -> group_members (grup sahibi 'owner'); mevcut tum kayitlar kendi sahibinin gruplarinda gorunur. users.group_id artik kullanilmaz (kolon geciste duruyor)
  if (!db.prepare("SELECT 1 FROM meta WHERE key='group_members_v1'").get()) {
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("INSERT OR IGNORE INTO group_members (user_id,group_id,role,joined_at) SELECT u.id,u.group_id,CASE WHEN g.owner_id=u.id THEN 'owner' ELSE 'member' END,? FROM users u JOIN groups g ON g.id=u.group_id").run(now);
      db.prepare("INSERT OR IGNORE INTO group_members (user_id,group_id,role,joined_at) SELECT owner_id,id,'owner',? FROM groups").run(now);
      db.exec('INSERT OR IGNORE INTO entry_groups (entry_id,group_id) SELECT e.id,m.group_id FROM entries e JOIN group_members m ON m.user_id=e.user_id');
      db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('group_members_v1', ?)").run(now);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  // Yorum / puan gorunurlugu (bir kez): mevcutlar kaydin o anki gruplarinda gorunur kalir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='review_groups_v1'").get()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('INSERT OR IGNORE INTO comment_groups (comment_id,group_id) SELECT c.id,eg.group_id FROM comments c JOIN entry_groups eg ON eg.entry_id=c.entry_id JOIN group_members m ON m.group_id=eg.group_id AND m.user_id=c.user_id');
      db.exec('INSERT OR IGNORE INTO rating_groups (user_id,catalog_id,group_id) SELECT DISTINCT r.user_id,r.catalog_id,eg.group_id FROM book_ratings r JOIN entries e ON e.user_id=r.user_id AND e.catalog_id=r.catalog_id JOIN entry_groups eg ON eg.entry_id=e.id JOIN group_members m ON m.group_id=eg.group_id AND m.user_id=r.user_id');
      db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('review_groups_v1', ?)").run(new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  // Soru gorunurlugu (bir kez): mevcut sorular, kaydin gruplari ∩ soran kisinin uyelikleri kadar gorunur kalir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='question_groups_v1'").get()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('INSERT OR IGNORE INTO question_groups (question_id,group_id) SELECT q.id,eg.group_id FROM questions q JOIN entry_groups eg ON eg.entry_id=q.entry_id JOIN group_members m ON m.group_id=eg.group_id AND m.user_id=q.asker_id');
      db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('question_groups_v1', ?)").run(new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  // Her mevcut gruba (platform yoneticisinin gruplari haric) bir kez yonetici hesabi: sahiplik ona gecer, eski sahip uye kalir, ikisi baglanir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='group_managers_v1'").get()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const g of db.prepare("SELECT g.* FROM groups g JOIN users u ON u.id=g.owner_id WHERE u.kind<>'manager' AND u.role<>'admin' AND u.active=1 ORDER BY g.id").all()) createManager(db, g, g.owner_id);
      db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('group_managers_v1', ?)").run(new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  // pre_pages (bir kez): eklemedeki baslangic sayfasi. Gun duzeltmesi (d742b8e, 2026-10-29T21:54:54Z) base_page'i de artirabildiginden, o tarihten SONRA acilmis kayitlar
  // belirsizdir (duzeltme mi ekleme mi ayirt edilemez) -> pre_pages=0 kalir; oncesindekilerde base_page yalniz eklemedeki sayfadir -> kopyalanir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='pre_pages_v1'").get()) {
    db.exec("UPDATE entries SET pre_pages=base_page WHERE type='book' AND base_page>0 AND status<>'planlandi' AND created_at<'2026-10-29T21:54:54Z'");
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('pre_pages_v1', ?)").run(new Date().toISOString());
  }
  // Gundem kartlari takvimden fazla sayfa gosteriyorsa (geri alma/duzeltme sonrasi kalan artik) bir kez takvime esitlenir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='posts_sync_v1'").get()) {
    for (const e of db.prepare("SELECT * FROM entries WHERE type='book'").all()) syncReadPosts(db, e);
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('posts_sync_v1', ?)").run(new Date().toISOString());
  }
  // Eski eksi (duzeltme) satirlari bir kez kaldirilir: dusen sayfa onceki gunlerden alinir (min 0); sonra gundem takvime esitlenir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='no_negative_logs_v1'").get()) {
    for (const r of db.prepare('SELECT * FROM reading_logs WHERE pages_read<0 ORDER BY id').all()) {
      const e = db.prepare('SELECT * FROM entries WHERE id=?').get(r.entry_id);
      db.prepare('DELETE FROM reading_logs WHERE id=?').run(r.id);
      if (e) shaveLogs(db, e, -r.pages_read, r.date, { baseFirst: true });
    }
    for (const e of db.prepare("SELECT * FROM entries WHERE type='book'").all()) syncReadPosts(db, e);
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('no_negative_logs_v1', ?)").run(new Date().toISOString());
  }
  // Kiril basliklar da aranabilsin diye arama alani (norm) bir kez yeniden hesaplanir
  if (!db.prepare("SELECT 1 FROM meta WHERE key='norm_v2'").get()) {
    const upd = db.prepare('UPDATE catalog SET norm=? WHERE id=?');
    for (const r of db.prepare('SELECT id,title,author_or_creator FROM catalog').all()) upd.run(norm(`${r.title} ${r.author_or_creator || ''}`), r.id);
    db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('norm_v2', ?)").run(new Date().toISOString());
  }
}

export function openDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.mkdirSync(COVERS_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

export const tx = (db, fn) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
};
