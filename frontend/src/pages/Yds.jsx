import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.js';
import { Avatar, Empty, ErrorBox, Modal, PageHead, Skeleton, useAsync } from '../ui.jsx';
import { DECKS, GRADES, OSYM_EXAMS, daysUntil, deckStats, fmtWait, newToday, project, recentPace, scan, sched, statusOf } from '../ydsSrs.js';

const TABS = [['', 'Çalış'], ['liste', 'Liste'], ['liderlik', 'Liderlik'], ['ayarlar', 'Ayarlar']];
const DEFAULT_CFG = { deck: '1', newPer: 20, dir: 'en', auto: '0' };
const MEDAL = ['🥇', '🥈', '🥉'];
const STATUS = { new: ['Yeni', ''], l: ['Öğreniliyor', 'yds-l'], r: ['Öğrenildi', 'yds-r'], k: ['Biliyorum', 'yds-r'] };

let wordsCache = null;
async function loadWords() {
  if (wordsCache) return wordsCache;
  const r = await fetch('/yds-words.json');
  if (!r.ok) throw new Error('Kelime listesi yüklenemedi.');
  const raw = await r.json();
  const W = raw.map(([t, rk, en, pos, tr, tot, ses, src]) => ({ id: `${t}-${rk}`, t, r: rk, en, pos, tr, tot, ses, src }));
  const DK = { all: [...W].sort((a, b) => b.tot - a.tot || b.ses - a.ses || a.t - b.t || a.r - b.r) };
  const BY = {};
  for (const w of W) { BY[w.id] = w; (DK[w.t] = DK[w.t] || []).push(w); }
  wordsCache = { W, DK, BY };
  return wordsCache;
}

function say(text) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* tarayici desteklemiyor */ }
}
const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

function SayBtn({ text }) {
  if (!canSpeak) return null;
  return (
    <button className="icon-btn yds-say" aria-label="Seslendir" title="Seslendir (S)" onClick={() => say(text)}>
      🔊
    </button>
  );
}

export default function Yds() {
  const { tab = '' } = useParams();
  const nav = useNavigate();
  const [words, setWords] = useState(wordsCache);
  const [S, setS] = useState(null);
  const [cfg, setCfg] = useState(DEFAULT_CFG);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const histRef = useRef([]); // geri donus gecmisi: sekme degisince de korunur

  const load = useCallback(() => {
    setError(null);
    Promise.all([loadWords(), api.ydsState()]).then(([w, st]) => {
      setWords(w);
      setS(st.cards || {});
      setCfg({ ...DEFAULT_CFG, ...(st.settings || {}) });
    }, setError);
  }, []);
  useEffect(load, [load]);

  const showToast = useCallback((text, undo) => {
    setToast({ text, undo, t: Date.now() });
  }, []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const saveErr = useCallback((e) => showToast(e?.message || 'Kaydedilemedi'), [showToast]);
  const putCard = useCallback((id, state, graded) => {
    setS((cur) => {
      const next = { ...cur };
      if (state) next[id] = state; else delete next[id];
      return next;
    });
    (state ? api.ydsSaveCard(id, state, graded) : api.ydsDeleteCard(id)).catch(saveErr);
  }, [saveErr]);
  const saveCfg = useCallback((patch) => {
    setCfg((c) => {
      const n = { ...c, ...patch };
      api.ydsSaveSettings(n).catch(saveErr);
      return n;
    });
  }, [saveErr]);

  const deck = words ? words.DK[cfg.deck] || words.DK['1'] : null;

  return (
    <div className="yds">
      <PageHead title="YDS kelime" sub="2020–2026 YDS sınavlarında en çok geçen kelimeler, aralıklı tekrar ile">
        <label className="yds-deck">
          <span className="small muted">Deste</span>
          <select value={cfg.deck} onChange={(e) => saveCfg({ deck: e.target.value })} aria-label="Deste">
            {DECKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </PageHead>
      <div className="tabs" role="tablist" aria-label="YDS bölümleri">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => nav(k ? `/yds/${k}` : '/yds')}>{l}</button>
        ))}
      </div>
      <ErrorBox error={error} onRetry={load} />
      {tab === 'liderlik' ? (
        <Board />
      ) : !S || !words ? (
        !error && <Skeleton h={260} />
      ) : tab === 'liste' ? (
        <WordList deck={deck} S={S} putCard={putCard} showToast={showToast} />
      ) : tab === 'ayarlar' ? (
        <Settings cfg={cfg} saveCfg={saveCfg} S={S} setS={setS} showToast={showToast} />
      ) : (
        <Study deck={deck} S={S} cfg={cfg} saveCfg={saveCfg} putCard={putCard} showToast={showToast} histRef={histRef} />
      )}
      {toast && (
        <div className="yds-toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={() => { toast.undo(); setToast(null); }}>Geri al</button>}
        </div>
      )}
    </div>
  );
}

function Study({ deck, S, cfg, saveCfg, putCard, showToast, histRef }) {
  const [histN, setHistN] = useState(histRef.current.length);
  const [cur, setCur] = useState(null); // { w, dir }
  const [shown, setShown] = useState(false);
  const [tick, setTick] = useState(0);
  const q = useMemo(() => scan(deck, S, cfg.newPer), [deck, S, cfg.newPer, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = useMemo(() => deckStats(deck, S), [deck, S]);

  // Kart secimi: cevap gorunmuyorsa siradakini al
  useEffect(() => {
    if (shown && cur) return;
    const w = q.learn || q.rev || q.nn;
    if (!w) { setCur(null); return; }
    if (cur && cur.w.id === w.id) return;
    const dir = cfg.dir === 'mix' ? (Math.random() < 0.5 ? 'en' : 'tr') : cfg.dir;
    setCur({ w, dir });
  }, [q, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ogrenme kartlari dakikalar icinde tekrar gelir: bekleme ekranini zamaninda yenile
  useEffect(() => {
    if (cur || !q.soon) return undefined;
    const ms = Math.min(S[q.soon.id].due - Date.now() + 500, 60000);
    const t = setTimeout(() => setTick((x) => x + 1), Math.max(1000, ms));
    return () => clearTimeout(t);
  }, [cur, q, S]);

  useEffect(() => {
    if (cfg.auto !== '1' || !cur) return;
    if (cur.dir === 'en' ? !shown : shown) say(cur.w.en);
  }, [cur, shown, cfg.auto]);

  // Son islemler yigini (en fazla 50): "Onceki kelime" en sondakini geri alir ve o karti tekrar gosterir
  const push = useCallback((e) => {
    histRef.current = [...histRef.current.slice(-49), e];
    setHistN(histRef.current.length);
  }, [histRef]);
  const back = useCallback(() => {
    const e = histRef.current[histRef.current.length - 1];
    if (!e) return;
    histRef.current = histRef.current.slice(0, -1);
    setHistN(histRef.current.length);
    putCard(e.w.id, e.prev || null, false);
    setCur({ w: e.w, dir: e.dir });
    setShown(e.shown);
  }, [histRef, putCard]);

  const grade = useCallback((g) => {
    if (!cur || !shown) return;
    const { w } = cur, prev = S[w.id], now = Date.now();
    const next = sched(prev, g, now);
    putCard(w.id, next, true);
    push({ w, dir: cur.dir, prev, shown: true });
    setShown(false);
    setCur(null);
    showToast(`${GRADES[g - 1][0]} · sonraki: ${fmtWait(next.due - now)}`, back);
  }, [cur, shown, S, putCard, showToast, push, back]);

  const known = useCallback(() => {
    if (!cur) return;
    const { w } = cur, prev = S[w.id];
    putCard(w.id, { k: 1, u: Date.now() }, false);
    push({ w, dir: cur.dir, prev, shown: false });
    setShown(false);
    setCur(null);
    showToast(`“${w.en}” bir daha sorulmayacak`, back);
  }, [cur, S, putCard, showToast, push, back]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input,select,textarea,[role=dialog]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.key === ' ' || e.key === 'Enter') && cur && !shown) { e.preventDefault(); setShown(true); }
      else if (shown && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); grade(Number(e.key)); }
      else if ((e.key === 'b' || e.key === 'B') && cur) known();
      else if ((e.key === 's' || e.key === 'S') && cur) say(cur.w.en);
      else if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') { e.preventDefault(); back(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cur, shown, grade, known, back]);

  const now = Date.now();
  const max = deck[0]?.tot || 1;
  const pct = st.pct < 10 ? st.pct.toFixed(1).replace('.', ',') : Math.round(st.pct);

  return (
    <div className="yds-stage">
      <div>
        <div className="yds-counts">
          <span><b className="c-new">{q.nNew}</b> yeni</span>
          <span><b className="c-lrn">{q.nl}</b> öğreniliyor</span>
          <span><b className="c-rev">{q.nr}</b> tekrar</span>
        </div>
        <div className="card yds-card">
          {cur ? (
            <CardFace cur={cur} c={S[cur.w.id]} shown={shown} max={max} deckKey={cfg.deck} now={now}
              onShow={() => setShown(true)} onGrade={grade} onKnown={known} onBack={histN ? back : null} />
          ) : (
            <>
            {histN > 0 && <div className="yds-row2 yds-row2-top"><button className="yds-back" onClick={back}>‹ Önceki kelime</button></div>}
            <Empty icon={q.soon ? '⏳' : '🎉'} title={q.soon ? 'Kısa bir mola' : q.nAll && !q.left ? 'Bugünlük bu kadar' : 'Deste bitti'}>
              {q.soon ? (
                <>
                  <p>Öğrenmekte olduğun kelimeler {fmtWait(S[q.soon.id].due - now)} içinde tekrar gelecek.</p>
                  <button className="btn" onClick={() => setCur({ w: q.soon, dir: cfg.dir === 'tr' ? 'tr' : 'en' })}>Şimdi göster</button>
                </>
              ) : q.nAll && !q.left ? (
                <>
                  <p>Bugünkü {cfg.newPer} yeni kelimeyi tamamladın ve vadesi gelen tekrar yok.</p>
                  <button className="btn" onClick={() => saveCfg({ newPer: cfg.newPer + 10 })}>+10 yeni kelime</button>
                </>
              ) : (
                <p>Bu destedeki tüm kartlar öğrenildi. Tekrarlar vakti gelince burada olacak.</p>
              )}
            </Empty>
            </>
          )}
        </div>
        <p className="small muted yds-keys">Klavye: Boşluk = cevabı göster · 1 Tekrar · 2 Zor · 3 İyi · 4 Kolay · B = biliyorum · Z = önceki kelime · S = seslendir</p>
      </div>
      <aside className="yds-side">
        <ExamPlan deck={deck} S={S} cfg={cfg} saveCfg={saveCfg} nowPct={st.pct} />
        <div className="card">
          <h3>Bu destede öğrenilen</h3>
          <div className="yds-big">%{pct}</div>
          <p className="small muted">Öğrendiğin ve bildiğin {st.nr + st.mature + st.nk} kart, bu destenin sınavlardaki toplam {st.tot.toLocaleString('tr')} geçişinin bu kadarını karşılıyor.</p>
          <div className="yds-track"><i style={{ width: st.pct + '%' }} /></div>
        </div>
        <div className="card">
          <h3>İlerleme</h3>
          {[['Yeni', st.ne, 'var(--line)'], ['Öğreniliyor', st.nl, 'var(--accent)'], ['Öğrenildi', st.nr, '#4a78a8'], ['Kalıcı (21g+)', st.mature, 'var(--ok)'], ['Biliyorum', st.nk, '#7fbf8f']].map(([l, v, c]) => (
            <div className="yds-prow" key={l}>
              <span>{l}</span>
              <div className="yds-track"><i style={{ width: (v / st.n) * 100 + '%', background: c }} /></div>
              <span>{v}</span>
            </div>
          ))}
          <p className="small muted">Bugün çalışılan yeni kelime: {newToday(S)} / {cfg.newPer}</p>
        </div>
        <div className="card small muted">
          Kelimeler sınavlarda en çok geçenden en aza doğru gelir. Bilmediğin kelime birkaç dakika içinde tekrar sorulur; bildiklerinin aralığı her doğru cevapta uzar (1 gün, 3 gün, 1 hafta, 3 hafta…). Zaten bildiğin kelimeye “Biliyorum” de, bir daha sorulmaz.
        </div>
      </aside>
    </div>
  );
}

const fmtPct = (p) => (p < 10 ? p.toFixed(1).replace('.', ',') : String(Math.round(p)));
const fmtExam = (d) => new Date(d + 'T12:00:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Sinav secimi: ÖSYM'nin YDS / e-YDS tarihlerinden biri ya da elle girilen tarih
function ExamPick({ cfg, saveCfg, onDone }) {
  const today = localToday();
  const list = OSYM_EXAMS.filter(([d]) => d >= today);
  const inList = list.some(([d, n]) => d === cfg.exam && n === cfg.examName);
  const [custom, setCustom] = useState(!!cfg.exam && !inList);
  const pick = (v) => {
    if (v === 'custom') { setCustom(true); return; }
    if (!v) { saveCfg({ exam: null, examName: null }); setCustom(false); return; }
    const [d, n] = list[Number(v)];
    setCustom(false);
    saveCfg({ exam: d, examName: n });
    onDone?.();
  };
  const sel = custom ? 'custom' : inList ? String(list.findIndex(([d, n]) => d === cfg.exam && n === cfg.examName)) : '';
  return (
    <div className="yds-exam-pick">
      <select value={sel} onChange={(e) => pick(e.target.value)} aria-label="ÖSYM sınavı">
        <option value="">Sınav seç…</option>
        {list.map(([d, n], i) => <option key={d + n} value={i}>{n} · {fmtExam(d)} ({daysUntil(d)} gün)</option>)}
        <option value="custom">Başka bir tarih gir</option>
      </select>
      {custom && (
        <input type="date" min={today} value={cfg.exam || ''} aria-label="Sınav tarihi"
          onChange={(e) => { saveCfg({ exam: e.target.value || null, examName: null }); if (e.target.value) onDone?.(); }} />
      )}
      <span className="small muted">Tarihler ÖSYM sınav takviminden alındı. Başvurudan önce <a href="https://www.osym.gov.tr/Sayfa/SinavTakvimi" target="_blank" rel="noreferrer">osym.gov.tr</a>'den kontrol et.</span>
    </div>
  );
}

// Sinav tarihi + "bu hizla sinava kadar" tahmini (kelimeler siklik sirasiyla geldigi icin kapsam hizla artar)
function ExamPlan({ deck, S, cfg, saveCfg, nowPct }) {
  const [edit, setEdit] = useState(false);
  const days = daysUntil(cfg.exam);
  const input = <ExamPick cfg={cfg} saveCfg={saveCfg} onDone={() => setEdit(false)} />;
  if (!cfg.exam || edit) {
    return (
      <div className="card yds-exam">
        <h3>Sınav tarihin ne zaman?</h3>
        <p className="small muted">Tarihi girersen, bu hızla sınava kadar kaç kelime öğreneceğini ve sınavdaki kelimelerin ne kadarını tanıyacağını gösteririm.</p>
        {input}
      </div>
    );
  }
  if (days <= 0) {
    return (
      <div className="card yds-exam">
        <h3>{days === 0 ? 'Sınav bugün, başarılar!' : 'Sınav tarihi geçti'}</h3>
        <p className="small muted">{fmtExam(cfg.exam)} · Şu an bu destenin %{fmtPct(nowPct)}'ini biliyorsun.</p>
        <button className="btn small ghost" onClick={() => setEdit(true)}>Yeni tarih gir</button>
      </div>
    );
  }
  const plan = project(deck, S, cfg.newPer, days);
  const { pace, span } = recentPace(S);
  // tek-iki gunluk veriyle hiz yaniltici olur: en az 3 gunluk calisma gerekir
  const paced = span >= 3 && pace > 0 && Math.abs(pace - cfg.newPer) >= 1 ? project(deck, S, pace, days) : null;
  const Row = ({ label, p }) => (
    <div className="yds-proj">
      <div className="yds-proj-h"><span>{label}</span><b>%{fmtPct(p.pct)}</b></div>
      <div className="yds-track yds-track2">
        <i style={{ width: p.pct + '%' }} />
        <i className="now" style={{ width: nowPct + '%' }} />
      </div>
      <div className="small muted">{p.all ? `Sınava kadar destenin tamamı (${p.n} kelime) biter` : `Sınavda ${p.words.toLocaleString('tr')} kelime bilirsin (+${p.add.toLocaleString('tr')})`}</div>
    </div>
  );
  return (
    <div className="card yds-exam">
      <div className="yds-exam-top">
        <div className="yds-big">{days}</div>
        <div>
          <b>gün kaldı</b>
          <div className="small muted">{cfg.examName ? `${cfg.examName} · ` : ''}{fmtExam(cfg.exam)} · <button className="link-btn" onClick={() => setEdit(true)}>değiştir</button></div>
        </div>
      </div>
      <p className="small">Şu an bu destenin <b>%{fmtPct(nowPct)}</b>'ini biliyorsun. Sınava kadar böyle devam edersen:</p>
      <Row label={`Günde ${cfg.newPer} yeni kelimeyle`} p={plan} />
      {paced && <Row label={`Son ${span} gündeki hızınla (günde ~${Math.round(pace)})`} p={paced} />}
      <p className="small muted" style={{ margin: 0 }}>Yüzde, sınavlardaki kelime geçişlerinden kaçını tanıyacağını gösterir. Kelimeler en sık geçenden başladığı için ilk günler daha çok kazandırır.</p>
    </div>
  );
}

function CardFace({ cur, c, shown, max, deckKey, now, onShow, onGrade, onKnown, onBack }) {
  const { w, dir } = cur;
  const s = statusOf(c);
  const stLabel = s === 'new' ? 'Yeni' : s === 'l' ? 'Öğreniliyor' : 'Tekrar';
  const tname = DECKS.find((d) => d[0] === String(w.t))[1];
  const tag = deckKey === 'all' ? tname : w.pos || tname;
  const word = (
    <div className="yds-word">
      <span>{w.en}</span>
      <SayBtn text={w.en} />
    </div>
  );
  return (
    <>
      <div className="yds-meta">
        <b>#{w.r}</b>
        <span className="chip">{tag}</span>
        {deckKey === 'all' && w.pos && <span className="chip">{w.pos}</span>}
        <span className={`yds-st yds-st-${s}`}>{stLabel}</span>
      </div>
      <div className="yds-face">
        {dir === 'en' ? word : <div className="yds-word"><span>{w.tr}</span></div>}
        <div className="yds-freq small muted">
          YDS'de {w.tot} kez geçti · {w.ses}/12 sınavda
          <div className="yds-track"><i style={{ width: Math.max(2, Math.sqrt(w.tot / max) * 100) + '%' }} /></div>
        </div>
        {shown && (
          <div className="yds-ans">
            {dir === 'en' ? <div className="yds-tr">{w.tr}</div> : <div className="yds-word yds-word-sm"><span>{w.en}</span><SayBtn text={w.en} /></div>}
            {w.src && <div className="small muted">Örnek kaynak: {w.src}</div>}
          </div>
        )}
      </div>
      <div className="yds-acts">
        {!shown ? (
          <button className="btn yds-show" onClick={onShow}>Cevabı göster</button>
        ) : (
          GRADES.map(([l, g]) => (
            <button key={g} className={`yds-g yds-g${g}`} onClick={() => onGrade(g)}>
              {l}
              <small>{fmtWait(sched(c, g, now).due - now)}</small>
            </button>
          ))
        )}
        <div className="yds-row2">
          <button className="yds-back" onClick={onBack || undefined} disabled={!onBack} title="Son işlemi geri al ve önceki kelimeye dön (Z)">‹ Önceki kelime</button>
          <button className="yds-know" onClick={onKnown}>Biliyorum, bir daha sorma</button>
        </div>
      </div>
    </>
  );
}

function WordList({ deck, S, putCard, showToast }) {
  const [q, setQ] = useState('');
  const [f, setF] = useState('');
  const [lim, setLim] = useState(200);
  const res = useMemo(() => {
    const s = q.trim().toLocaleLowerCase('tr');
    return deck.filter((w) => (!f || statusOf(S[w.id]) === f) && (!s || w.en.toLowerCase().includes(s) || w.tr.toLocaleLowerCase('tr').includes(s)));
  }, [deck, S, q, f]);
  const now = Date.now();
  return (
    <>
      <div className="toolbar">
        <input type="search" className="grow" placeholder="Kelime veya anlam ara" value={q} onChange={(e) => { setQ(e.target.value); setLim(200); }} aria-label="Ara" />
        <select value={f} onChange={(e) => { setF(e.target.value); setLim(200); }} aria-label="Durum">
          <option value="">Hepsi</option>
          <option value="new">Yeni</option>
          <option value="l">Öğreniliyor</option>
          <option value="r">Öğrenildi</option>
          <option value="k">Biliyorum</option>
        </select>
        <span className="small muted">{res.length} kart</span>
      </div>
      <div className="card yds-list">
        {res.slice(0, lim).map((w) => {
          const c = S[w.id], s = statusOf(c);
          return (
            <div className="lrow" key={w.id}>
              <span className="rank">{w.r}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{w.en}</b> {w.pos && <span className="small muted">{w.pos}</span>}
                <div className="small">{w.tr}</div>
              </div>
              <span className="small muted" title="Sınavlarda geçiş sayısı">{w.tot}×</span>
              <span className={`chip ${STATUS[s][1]}`}>
                {s === 'r' ? (c.due <= now ? 'Tekrar zamanı' : fmtWait(c.due - now) + ' sonra') : STATUS[s][0]}
              </span>
              {s === 'k' && (
                <button className="btn small ghost" onClick={() => { putCard(w.id, null, false); showToast(`“${w.en}” tekrar çalışılacaklara eklendi`); }}>
                  Tekrar sor
                </button>
              )}
            </div>
          );
        })}
        {!res.length && <p className="hint">Bu aramaya uyan kart yok.</p>}
      </div>
      {res.length > lim && <p><button className="btn ghost" onClick={() => setLim(lim + 200)}>Daha fazla göster</button></p>}
    </>
  );
}

function Board() {
  const { user } = useAuth();
  const groups = user.groups || [];
  const [gid, setGid] = useState('');
  const { data, error, loading, reload } = useAsync(() => api.ydsLeaderboard(gid || undefined), [gid]);
  const rows = data?.rows || [];
  return (
    <>
      <div className="toolbar">
        <p className="small muted grow" style={{ margin: 0 }}>Bugün kim kaç kelime çalıştı? Her kart günde bir kez sayılır; “Biliyorum” sayılmaz.</p>
        {groups.length > 0 && (
          <select value={gid} onChange={(e) => setGid(e.target.value)} aria-label="Kapsam">
            <option value="">YDS çalışan herkes</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name || 'Grup'}</option>)}
          </select>
        )}
      </div>
      {loading && <Skeleton h={56} n={3} />}
      <ErrorBox error={error} onRetry={reload} />
      {!loading && !error && (
        rows.length === 0 ? (
          <Empty icon="🏁" title="Henüz kimse listede değil">Kelime çalıştıkça burası dolacak.</Empty>
        ) : (
          <div className="card">
            {rows.map((r) => (
              <div className={`lrow${r.me ? ' yds-me' : ''}`} key={r.user.id}>
                <span className="rank">{r.today > 0 ? MEDAL[r.rank - 1] || r.rank : r.rank}</span>
                <Avatar user={r.user} size="sm" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{r.user.display_name}</b>{r.me && <span className="small muted"> (sen)</span>}
                  <div className="small muted">Toplam öğrenilen {r.learned}{r.known ? ` · biliyor ${r.known}` : ''}</div>
                </div>
                <span className="val">{r.today} <span className="small muted">kelime</span></span>
              </div>
            ))}
          </div>
        )
      )}
    </>
  );
}

function Settings({ cfg, saveCfg, S, setS, showToast }) {
  const [text, setText] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);

  const doImport = () => {
    let cards;
    try {
      const x = JSON.parse(text);
      cards = x.S || x.cards;
      if (!cards || typeof cards !== 'object') throw new Error();
    } catch {
      showToast('Yedek okunamadı');
      return;
    }
    setConfirm({
      title: 'Mevcut ilerlemenin yerine bu yedek yüklensin mi?',
      run: async () => {
        setBusy(true);
        try {
          const r = await api.ydsImport(cards);
          setS(cards);
          showToast(`${r.count} kart yüklendi`);
          setText('');
        } catch (e) { showToast(e.message); } finally { setBusy(false); }
      },
    });
  };
  const doReset = () => setConfirm({
    title: 'Tüm YDS ilerlemen silinsin mi? Bu geri alınamaz.',
    run: async () => {
      setBusy(true);
      try { await api.ydsReset(); setS({}); showToast('İlerleme silindi'); } catch (e) { showToast(e.message); } finally { setBusy(false); }
    },
  });
  const copy = async () => {
    const t = JSON.stringify({ S, cfg });
    setText(t);
    try { await navigator.clipboard.writeText(t); showToast('Yedek kopyalandı'); } catch { showToast('Kutudaki metni kopyala'); }
  };

  return (
    <div className="card yds-set">
      <label>
        <b>Günlük yeni kelime</b>
        <input type="number" min="0" max="500" step="5" value={cfg.newPer}
          onChange={(e) => saveCfg({ newPer: Math.max(0, Math.min(500, Number(e.target.value) || 0)) })} />
        <span className="small muted">Her gün en fazla bu kadar yeni kelime gelir. Tekrarlar sınırsızdır.</span>
      </label>
      <div className="yds-exam-pick">
        <b>Sınav tarihi</b>
        <span className="small muted">Çalış ekranında sınava kaç gün kaldığını ve bu hızla neyi bileceğini gösterir.</span>
        <ExamPick cfg={cfg} saveCfg={saveCfg} />
      </div>
      <label>
        <b>Kart yönü</b>
        <select value={cfg.dir} onChange={(e) => saveCfg({ dir: e.target.value })}>
          <option value="en">İngilizce → Türkçe</option>
          <option value="tr">Türkçe → İngilizce</option>
          <option value="mix">Karışık</option>
        </select>
      </label>
      {canSpeak && (
        <label>
          <b>Otomatik seslendirme</b>
          <select value={cfg.auto} onChange={(e) => saveCfg({ auto: e.target.value })}>
            <option value="1">Açık: İngilizce kelime görününce okunur</option>
            <option value="0">Kapalı</option>
          </select>
        </label>
      )}
      <div className="card-sec">
        <b>Yedek</b>
        <p className="small muted">İlerlemen hesabına kaydedilir. Başka bir yerden (örneğin önceki YDS sayfasından) aldığın yedeği buraya yapıştırıp yükleyebilirsin.</p>
        <div className="row">
          <button className="btn ghost" onClick={copy}>Yedeği kopyala</button>
          <button className="btn ghost" onClick={doImport} disabled={busy || !text.trim()}>Yedeği yükle</button>
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Yedeği buraya yapıştır" aria-label="Yedek metni" style={{ marginTop: 8 }} />
      </div>
      <div className="card-sec">
        <button className="btn danger" onClick={doReset} disabled={busy}>Tüm ilerlemeyi sil</button>
      </div>
      <p className="small muted">Veri: “YDS İngilizce 2020–2026 Kelime ve Kalıp Tabloları” (Enes Özdemir), 12 oturum, 960 soru. Kaynak kısaltmaları: DC doğru cevap · Ç çeldirici · DÖ doğrudan ölçülen · TK doğru cevapla tamamlanan kalıp.</p>
      {confirm && (
        <Modal title="Emin misin?" onClose={() => setConfirm(null)}>
          <p>{confirm.title}</p>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn ghost" onClick={() => setConfirm(null)}>Vazgeç</button>
            <button className="btn" onClick={() => { const r = confirm.run; setConfirm(null); r(); }}>Evet</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
