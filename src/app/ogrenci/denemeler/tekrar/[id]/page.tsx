'use client';

// Öğrenci: yanlışlarından hazırlanan tekrar denemesini çözer; bitirince doğru cevapları ve çözümleri görür.

import React, { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, AlertTriangle, CheckCircle2, XCircle, MinusCircle } from 'lucide-react';
import { confirmDialog } from '@/lib/confirmDialog';

interface Item {
  position: number; imageUrl: string | null; questionText: string | null; options: Record<string, string> | null;
  letters: string[]; topicName: string | null; sourceTitle: string | null; sourceQuestionNo: number;
  correct?: string; studentAnswer?: string | null; isCorrect?: boolean | null; solutionText?: string | null; originalAnswer?: string | null;
}
interface Retake {
  id: string; title: string; status: string; questionCount: number;
  correctCount: number | null; wrongCount: number | null; blankCount: number | null; netScore: number | null;
}

const safeStorage = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* özel pencere vb. */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* yok say */ } },
};

export default function TekrarDenemesiCozPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [retake, setRetake] = useState<Retake | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [onlyWrong, setOnlyWrong] = useState(false);
  const startedAt = useRef<number>(0);

  const draftKey = `retake_draft_${id}`;
  const startKey = `retake_start_${id}`;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/retake-exams/${encodeURIComponent(id)}`, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.success) throw new Error(d?.error || `Yüklenemedi (${res.status}).`);
      setRetake(d.retake);
      setItems(d.items);
      if (d.retake.status !== 'completed') {
        const saved = safeStorage.get(draftKey);
        if (saved) { try { setAnswers(JSON.parse(saved)); } catch { /* bozuk taslak */ } }
        const st = Number(safeStorage.get(startKey));
        startedAt.current = Number.isFinite(st) && st > 0 ? st : Date.now();
        safeStorage.set(startKey, String(startedAt.current));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [id, draftKey, startKey]);

  useEffect(() => { void load(); }, [load]);

  const choose = (position: number, letter: string) => {
    setAnswers(prev => {
      const next = { ...prev };
      if (next[String(position)] === letter) delete next[String(position)]; // aynı şıka tekrar basınca boşa al
      else next[String(position)] = letter;
      safeStorage.set(draftKey, JSON.stringify(next));
      return next;
    });
  };

  const submit = async () => {
    if (!retake) return;
    const blanks = items.filter(i => !answers[String(i.position)]).length;
    const msg = blanks > 0
      ? `${blanks} soruyu boş bıraktın. Bitirdikten sonra cevapları değiştiremezsin.`
      : 'Bitirdikten sonra cevapları değiştiremezsin.';
    if (!(await confirmDialog(msg, { title: 'Denemeyi bitirmek istiyor musun?', confirmLabel: 'Evet, bitir' }))) return;
    setSubmitting(true);
    setError('');
    try {
      const durationSeconds = Math.max(1, Math.round((Date.now() - (startedAt.current || Date.now())) / 1000));
      const res = await fetch(`/api/retake-exams/${encodeURIComponent(id)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers, durationSeconds }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.success) throw new Error(d?.error || `Gönderilemedi (${res.status}). Cevapların cihazda saklı, tekrar dene.`);
      safeStorage.del(draftKey);
      safeStorage.del(startKey);
      setRetake(d.retake);
      setItems(d.items);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const card = 'bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm';

  if (loading) return <div className="p-12 text-center text-xs text-slate-400">Yükleniyor...</div>;
  if (!retake) {
    return (
      <div className={`${card} p-8 text-center space-y-3`}>
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm text-slate-700 dark:text-slate-300">{error || 'Tekrar denemesi bulunamadı.'}</p>
        <Link href="/ogrenci/denemeler" className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600"><ArrowLeft className="w-3.5 h-3.5" /> Denemelerime dön</Link>
      </div>
    );
  }

  // ---------- Sonuç ----------
  if (retake.status === 'completed') {
    const shown = onlyWrong ? items.filter(i => i.isCorrect !== true) : items;
    return (
      <div className="space-y-4 max-w-3xl mx-auto">
        <div className={`${card} p-5`}>
          <Link href="/ogrenci/denemeler" className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-indigo-600"><ArrowLeft className="w-3.5 h-3.5" /> Denemelerim</Link>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{retake.title}</h1>
          <div className="mt-3 grid grid-cols-4 gap-2 text-center">
            {[['Doğru', retake.correctCount, 'text-emerald-600'], ['Yanlış', retake.wrongCount, 'text-rose-600'], ['Boş', retake.blankCount, 'text-amber-600'], ['Net', retake.netScore, 'text-indigo-600']].map(([l, v, c]) => (
              <div key={String(l)} className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 py-2.5">
                <div className={`text-xl font-black ${c}`}>{v}</div>
                <div className="text-[11px] font-semibold text-slate-500">{l}</div>
              </div>
            ))}
          </div>
          <label className="mt-3 flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={onlyWrong} onChange={e => setOnlyWrong(e.target.checked)} /> Sadece yanlış ve boşları göster
          </label>
        </div>

        {shown.map(it => {
          const ok = it.isCorrect === true;
          const blank = it.isCorrect === null || it.isCorrect === undefined;
          return (
            <div key={it.position} className={`${card} p-4 space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-white">
                  {ok ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : blank ? <MinusCircle className="w-5 h-5 text-amber-500" /> : <XCircle className="w-5 h-5 text-rose-600" />}
                  Soru {it.position}
                  {it.topicName && <span className="text-[11px] font-semibold text-slate-400">· {it.topicName}</span>}
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  Senin cevabın: <b>{it.studentAnswer || 'boş'}</b> · Doğru: <b className="text-emerald-700 dark:text-emerald-300">{it.correct}</b>
                </span>
              </div>
              {it.imageUrl ? (
                <img src={it.imageUrl} alt={`Soru ${it.position}`} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white" />
              ) : it.questionText ? (
                <p className="text-xs whitespace-pre-line text-slate-700 dark:text-slate-200 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">{it.questionText}</p>
              ) : null}
              {it.solutionText ? (
                <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900">
                  <div className="text-xs font-bold text-indigo-700 dark:text-indigo-300 mb-1.5">Adım adım çözüm</div>
                  <div className="text-[13px] whitespace-pre-line leading-relaxed text-slate-800 dark:text-slate-100">{it.solutionText}</div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">Bu soru için henüz yazılı çözüm yok; öğretmenine sorabilirsin.</p>
              )}
              {it.sourceTitle && <p className="text-[11px] text-slate-400">Kaynak: {it.sourceTitle}, soru {it.sourceQuestionNo}{it.originalAnswer ? ` · denemede işaretlediğin: ${it.originalAnswer}` : ' · denemede boş bırakmıştın'}</p>}
            </div>
          );
        })}
      </div>
    );
  }

  // ---------- Çözme ----------
  const it = items[idx];
  const answered = items.filter(i => answers[String(i.position)]).length;
  return (
    <div className="space-y-4 max-w-3xl mx-auto">
      <div className={`${card} p-4 flex items-center justify-between gap-3`}>
        <div className="min-w-0">
          <Link href="/ogrenci/denemeler" className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-indigo-600"><ArrowLeft className="w-3.5 h-3.5" /> Denemelerim</Link>
          <h1 className="text-base font-bold text-slate-900 dark:text-white truncate">{retake.title}</h1>
        </div>
        <span className="shrink-0 text-xs font-bold text-slate-600 dark:text-slate-300">{answered}/{items.length} işaretlendi</span>
      </div>

      {error && <div className="p-3 rounded-2xl text-xs font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 flex items-center gap-2"><AlertTriangle className="w-4 h-4" />{error}</div>}

      {it && (
        <div className={`${card} p-4 space-y-4`}>
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Soru {idx + 1} / {items.length}</span>
            {it.topicName && <span className="text-slate-400">{it.topicName}</span>}
          </div>
          {it.imageUrl ? (
            <img src={it.imageUrl} alt={`Soru ${idx + 1}`} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white" />
          ) : (
            <p className="text-sm whitespace-pre-line text-slate-800 dark:text-slate-100 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">{it.questionText}</p>
          )}
          {it.options && !it.imageUrl && (
            <ul className="text-sm text-slate-700 dark:text-slate-200 space-y-1">
              {Object.entries(it.options).map(([k, v]) => <li key={k}><b>{k})</b> {v}</li>)}
            </ul>
          )}
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${it.letters.length}, minmax(0, 1fr))` }}>
            {it.letters.map(l => {
              const on = answers[String(it.position)] === l;
              return (
                <button
                  key={l} type="button" onClick={() => choose(it.position, l)} aria-pressed={on}
                  className={`py-3 rounded-2xl text-base font-black border-2 transition ${on ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400'}`}
                >
                  {l}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0} className="px-4 py-2 text-xs font-bold rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40">← Önceki</button>
            {idx < items.length - 1 ? (
              <button type="button" onClick={() => setIdx(idx + 1)} className="px-4 py-2 text-xs font-bold rounded-xl bg-indigo-600 text-white">Sonraki →</button>
            ) : (
              <button type="button" onClick={submit} disabled={submitting} className="px-5 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60">{submitting ? 'Gönderiliyor…' : 'Denemeyi bitir'}</button>
            )}
          </div>
        </div>
      )}

      <div className={`${card} p-4`}>
        <div className="flex flex-wrap gap-1.5">
          {items.map((i, k) => {
            const done = Boolean(answers[String(i.position)]);
            return (
              <button
                key={i.position} type="button" onClick={() => setIdx(k)} aria-label={`Soru ${k + 1}`}
                className={`w-9 h-9 rounded-xl text-xs font-bold border transition ${k === idx ? 'ring-2 ring-indigo-500' : ''} ${done ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'}`}
              >
                {k + 1}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={submit} disabled={submitting} className="mt-3 w-full py-2.5 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60">
          {submitting ? 'Gönderiliyor…' : 'Denemeyi bitir'}
        </button>
      </div>
    </div>
  );
}
