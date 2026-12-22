'use client';

// Öğretmen: öğrencinin yanlış ve boş sorularından kişisel tekrar denemesi oluşturur ve öğrenciye atar.

import React, { use, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, AlertTriangle, CheckCircle2, Trash2, Eye } from 'lucide-react';
import { confirmDialog } from '@/lib/confirmDialog';
import { chooseCandidates, hasContent, rankCandidates, type RetakeCandidate } from '@/lib/retake/retakeCore';

interface RetakeSummary {
  id: string; title: string; status: string; questionCount: number;
  correctCount: number | null; wrongCount: number | null; blankCount: number | null; netScore: number | null;
  createdAt: string | null; submittedAt: string | null;
}
interface Loaded { studentName: string | null; candidates: RetakeCandidate[]; retakes: RetakeSummary[] }

const STATUS_LABEL: Record<string, string> = { assigned: 'Atandı', in_progress: 'Açıldı', completed: 'Tamamlandı' };
const STATUS_STYLE: Record<string, string> = {
  assigned: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
  in_progress: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
  completed: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
};

const fmtDate = (s: string | null) => (s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z').toLocaleDateString('tr-TR') : '');

export default function TekrarDenemesiPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: studentId } = use(params);
  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);

  // Öneri ayarları; değişince elle yapılan seçim sıfırlanır (öneri yeniden uygulanır)
  const [max, setMax] = useState(15);
  const [includeBlank, setIncludeBlank] = useState(true);
  const [includeMastered, setIncludeMastered] = useState(false);
  const [pdfIds, setPdfIds] = useState<string[]>([]);
  const [manual, setManual] = useState<Set<string> | null>(null);
  const [title, setTitle] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/retake-exams/candidates?studentId=${encodeURIComponent(studentId)}`, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.success) throw new Error(d?.error || `Yüklenemedi (${res.status}).`);
      setData({ studentName: d.studentName, candidates: d.candidates, retakes: d.retakes });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => { void load(); }, [load]);

  const exams = useMemo(() => {
    const m = new Map<string, { pdfId: string; title: string; wrong: number; usable: number }>();
    for (const c of data?.candidates || []) {
      const e = m.get(c.pdfId) || { pdfId: c.pdfId, title: c.pdfTitle, wrong: 0, usable: 0 };
      e.wrong++;
      if (hasContent(c)) e.usable++;
      m.set(c.pdfId, e);
    }
    return [...m.values()];
  }, [data]);

  const opts = { includeBlank, includeMastered, pdfIds };
  const ranked = useMemo(() => rankCandidates(data?.candidates || [], opts), [data, includeBlank, includeMastered, pdfIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggested = useMemo(() => new Set(chooseCandidates(data?.candidates || [], { max, ...opts }).map(c => c.key)), [data, max, includeBlank, includeMastered, pdfIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = manual ?? suggested;
  const unusable = useMemo(() => (data?.candidates || []).filter(c => !hasContent(c)), [data]);
  const unusableByPdf = useMemo(() => {
    const m = new Map<string, { title: string; n: number }>();
    for (const c of unusable) { const e = m.get(c.pdfId) || { title: c.pdfTitle, n: 0 }; e.n++; m.set(c.pdfId, e); }
    return [...m.entries()];
  }, [unusable]);

  const defaultTitle = `Yanlışlarım${data?.studentName ? ` – ${data.studentName}` : ''} – ${new Date().toLocaleDateString('tr-TR')}`;

  const resetManual = () => setManual(null);
  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key); else next.add(key);
    setManual(next);
  };

  const create = async () => {
    if (!data || selected.size === 0) return;
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const picks = ranked.filter(c => selected.has(c.key)).map(c => ({ pdfId: c.pdfId, questionNo: c.questionNo }));
      const res = await fetch('/api/retake-exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId, title: title.trim() || defaultTitle, picks }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.success) throw new Error(d?.error || `Oluşturulamadı (${res.status}).`);
      setNotice(`${d.count} soruluk tekrar denemesi oluşturuldu ve öğrenciye atandı.${d.skipped?.length ? ` ${d.skipped.length} soru atlandı.` : ''}`);
      setTitle('');
      setManual(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  };

  const remove = async (r: RetakeSummary) => {
    if (!(await confirmDialog(`"${r.title}" tekrar denemesi silinecek. Öğrencinin bu denemedeki cevapları da silinir.`, { title: 'Tekrar denemesi silinsin mi?', confirmLabel: 'Evet, sil', danger: true }))) return;
    const res = await fetch(`/api/retake-exams/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d?.success) { setError(d?.error || `Silinemedi (${res.status}).`); return; }
    await load();
  };

  if (loading && !data) return <div className="p-12 text-center text-xs text-slate-400">Yükleniyor...</div>;
  if (!data) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm text-slate-700 dark:text-slate-300">{error || 'Öğrenci bulunamadı.'}</p>
        <Link href={`/ogretmen/ogrenciler/${studentId}`} className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600">
          <ArrowLeft className="w-3.5 h-3.5" /> Öğrenci profiline dön
        </Link>
      </div>
    );
  }

  const card = 'bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm';
  const selectedCount = ranked.filter(c => selected.has(c.key)).length;

  return (
    <div className="space-y-4">
      <div className={`${card} p-5`}>
        <Link href={`/ogretmen/ogrenciler/${studentId}`} className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-indigo-600">
          <ArrowLeft className="w-3.5 h-3.5" /> Öğrenci profili
        </Link>
        <h1 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">Yanlışlarından Tekrar Denemesi{data.studentName ? ` · ${data.studentName}` : ''}</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Öğrencinin teslim ettiği denemelerdeki yanlış ve boş sorulardan kişisel bir deneme hazırlanır. Öğrenci, Denemelerim sayfasında görür; bitirince doğru cevapları ve çözümleri görür.
          Farklı iki günde doğru yaptığı sorular "öğrenildi" sayılır ve bir sonraki öneriye girmez.
        </p>
      </div>

      {(error || notice) && (
        <div className={`p-3 rounded-2xl text-xs font-semibold flex items-center gap-2 ${error ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'}`}>
          {error ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          {error || notice}
        </div>
      )}

      {data.candidates.length === 0 ? (
        <div className={`${card} p-10 text-center`}>
          <div className="text-3xl">🎉</div>
          <h2 className="text-sm font-bold text-slate-700 dark:text-slate-200 mt-2">Tekrar edilecek yanlış yok</h2>
          <p className="text-xs text-slate-400 mt-1">Öğrenci henüz bir deneme teslim etmemiş ya da teslim ettiği denemelerde yanlışı/boşu yok.</p>
        </div>
      ) : (
        <>
          {/* Ayarlar */}
          <div className={`${card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">En çok soru</label>
                <input
                  type="number" min={1} max={40} value={max}
                  onChange={e => { setMax(Math.max(1, Math.min(40, Number(e.target.value) || 1))); resetManual(); }}
                  className="w-24 text-xs p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 pb-2">
                <input type="checkbox" checked={includeBlank} onChange={e => { setIncludeBlank(e.target.checked); resetManual(); }} />
                Boş bıraktıkları da girsin
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 pb-2">
                <input type="checkbox" checked={includeMastered} onChange={e => { setIncludeMastered(e.target.checked); resetManual(); }} />
                Öğrenilmiş sayılanlar da girsin
              </label>
            </div>
            {exams.length > 1 && (
              <div>
                <p className="text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1.5">Hangi denemelerden? <span className="font-normal text-slate-400">(hiçbiri seçili değilse hepsinden)</span></p>
                <div className="flex flex-wrap gap-1.5">
                  {exams.map(e => {
                    const on = pdfIds.includes(e.pdfId);
                    return (
                      <button
                        key={e.pdfId} type="button"
                        onClick={() => { setPdfIds(on ? pdfIds.filter(x => x !== e.pdfId) : [...pdfIds, e.pdfId]); resetManual(); }}
                        className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition ${on ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
                      >
                        {e.title.length > 38 ? e.title.slice(0, 38) + '…' : e.title} · {e.usable}/{e.wrong}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Görseli olmayan sorular */}
          {unusable.length > 0 && (
            <div className="p-3 rounded-2xl text-xs bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200 border border-amber-200 dark:border-amber-900">
              <p className="font-bold">{unusable.length} yanlış/boş soru tekrar denemesine eklenemiyor: soru görseli yok.</p>
              <ul className="mt-1 space-y-0.5">
                {unusableByPdf.map(([pdfId, u]) => (
                  <li key={pdfId}>
                    {u.title}: {u.n} soru —{' '}
                    <Link href={`/ogretmen/pdf-analiz?pdfId=${encodeURIComponent(pdfId)}`} className="underline font-semibold">soruları çıkar</Link>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-amber-700/80 dark:text-amber-300/80">PDF Analiz & Soru Çıkarıcı ile bu denemenin soruları görsel olarak ayrılınca burada görünür.</p>
            </div>
          )}

          {/* Aday sorular */}
          <div className={`${card} p-5 space-y-3`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100">Sorular · {selectedCount} / {ranked.length} seçili</h2>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setManual(new Set(ranked.map(c => c.key).slice(0, 40)))} className="text-[11px] font-bold text-slate-500 hover:text-indigo-600">Hepsini seç</button>
                <button type="button" onClick={() => setManual(new Set())} className="text-[11px] font-bold text-slate-500 hover:text-indigo-600">Hiçbiri</button>
                <button type="button" onClick={resetManual} className="text-[11px] font-bold text-indigo-600">Öneriyi uygula</button>
              </div>
            </div>
            {ranked.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">Bu ayarlarla eklenebilecek soru yok.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {ranked.map(c => {
                  const on = selected.has(c.key);
                  return (
                    <label key={c.key} className={`flex gap-3 p-3 rounded-2xl border cursor-pointer transition ${on ? 'border-indigo-400 bg-indigo-50/50 dark:bg-indigo-950/20 dark:border-indigo-700' : 'border-slate-200 dark:border-slate-800'}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(c.key)} className="mt-1 shrink-0" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-slate-800 dark:text-slate-100 truncate">Soru {c.questionNo} · {c.pdfTitle}</span>
                          {c.wrongTimes > 1 && <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 font-bold">{c.wrongTimes}× yanlış</span>}
                        </div>
                        {c.imageUrl ? (
                          <img src={c.imageUrl} alt={`Soru ${c.questionNo}`} loading="lazy" className="w-full max-h-40 object-cover object-top rounded-xl border border-slate-200 dark:border-slate-700 bg-white" />
                        ) : (
                          <p className="text-[11px] text-slate-500 line-clamp-3">{c.questionText}</p>
                        )}
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {c.status === 'wrong' ? <>İşaretlediği <b>{c.studentAnswer}</b></> : <b>Boş bıraktı</b>} · doğru <b className="text-emerald-700 dark:text-emerald-300">{c.correctAnswer}</b>
                          {c.topicName ? ` · ${c.topicName}` : ''}{c.mastered ? ' · öğrenildi ✓' : ''}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Oluştur */}
          <div className={`${card} p-5 flex flex-col sm:flex-row sm:items-end gap-3`}>
            <div className="flex-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Deneme adı</label>
              <input
                type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder={defaultTitle}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white"
              />
            </div>
            <button
              type="button" onClick={create} disabled={creating || selectedCount === 0}
              className="px-5 py-2.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm disabled:opacity-50"
            >
              {creating ? 'Oluşturuluyor…' : `${selectedCount} soruluk denemeyi oluştur ve ata`}
            </button>
          </div>
        </>
      )}

      {/* Önceki tekrar denemeleri */}
      {data.retakes.length > 0 && (
        <div className={`${card} p-5 space-y-2`}>
          <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100">Bu öğrencinin tekrar denemeleri</h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.retakes.map(r => (
              <div key={r.id} className="py-2.5 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{r.title}</p>
                  <p className="text-[11px] text-slate-400">{r.questionCount} soru · {fmtDate(r.createdAt)}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {r.status === 'completed' && (
                    <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">{r.correctCount} D · {r.wrongCount} Y · {r.blankCount} B · {r.netScore} net</span>
                  )}
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${STATUS_STYLE[r.status] || ''}`}>{STATUS_LABEL[r.status] || r.status}</span>
                  <Link href={`/ogrenci/denemeler/tekrar/${encodeURIComponent(r.id)}`} className="p-1.5 text-slate-400 hover:text-indigo-600" title="Önizle"><Eye className="w-4 h-4" /></Link>
                  <button type="button" onClick={() => remove(r)} className="p-1.5 text-slate-400 hover:text-red-600" title="Sil"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
