'use client';

// PDF denemesinin soru çözümleri: öğretmen her soru için konu, (isteğe bağlı) soru metni ve adım adım çözüm yazar.
// Öğrenci denemeyi teslim edince sonuç ekranında bu çözümleri görür.

import React, { use, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Save, FileText, CheckCircle2, AlertTriangle, Eye, EyeOff, Sparkles } from 'lucide-react';
import { renderPdfPagesAsJpeg } from '@/lib/pdfTools';

interface SolutionDraft { questionText: string; solutionText: string; topicName: string }
interface AiDraft { no: number; topic: string; questionText: string; solution: string }
interface LoadedData {
  title: string;
  questionCount: number;
  letters: string[];
  key: Record<number, string>;
  keySource: string;
  solutions: Record<number, { questionText: string | null; solutionText: string | null; topicName: string | null }>;
  extracted: Record<number, { text: string; topicName: string | null }>;
  topicNames: string[];
  aiAvailable: boolean;
}

const emptyDraft = (): SolutionDraft => ({ questionText: '', solutionText: '', topicName: '' });

export default function PdfCozumlerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<LoadedData | null>(null);
  const [drafts, setDrafts] = useState<Record<number, SolutionDraft>>({});
  const [saved, setSaved] = useState<Record<number, SolutionDraft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showPdf, setShowPdf] = useState(true);
  const [openQ, setOpenQ] = useState<number | null>(1);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState('');
  const [aiFilled, setAiFilled] = useState<number[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/pdf-documents/${encodeURIComponent(id)}/solutions`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.success) throw new Error(d?.error || `Yüklenemedi (${res.status}).`);
      setData(d);
      const init: Record<number, SolutionDraft> = {};
      for (let n = 1; n <= d.questionCount; n++) {
        const s = d.solutions?.[n];
        init[n] = { questionText: s?.questionText || '', solutionText: s?.solutionText || '', topicName: s?.topicName || '' };
      }
      setDrafts(init);
      setSaved(JSON.parse(JSON.stringify(init)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const dirtyNos = useMemo(() => {
    const out: number[] = [];
    for (const k of Object.keys(drafts)) {
      const n = Number(k);
      const a = drafts[n], b = saved[n];
      if (!b || a.questionText !== b.questionText || a.solutionText !== b.solutionText || a.topicName !== b.topicName) out.push(n);
    }
    return out;
  }, [drafts, saved]);

  // Kaydedilmemiş değişiklik varken sayfadan ayrılma uyarısı
  useEffect(() => {
    if (dirtyNos.length === 0) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirtyNos.length]);

  const writtenCount = useMemo(() => Object.values(drafts).filter(d => d.solutionText.trim()).length, [drafts]);

  const setField = (n: number, field: keyof SolutionDraft, value: string) => {
    setDrafts(prev => ({ ...prev, [n]: { ...(prev[n] || emptyDraft()), [field]: value } }));
  };

  // PDF'ten çıkarılmış soru metni varsa tek tıkla alana kopyalanır
  const fillFromExtracted = (n: number) => {
    const ex = data?.extracted?.[n];
    if (!ex) return;
    setDrafts(prev => ({
      ...prev,
      [n]: { ...(prev[n] || emptyDraft()), questionText: prev[n]?.questionText || ex.text, topicName: prev[n]?.topicName || ex.topicName || '' },
    }));
  };

  // PDF'in her sayfasını görsel olarak yapay zekâya gönderir; yalnızca BOŞ alanlar doldurulur, kaydetmek öğretmene kalır.
  const draftWithAi = async () => {
    if (!data || aiBusy) return;
    setAiBusy(true);
    setError('');
    setNotice('');
    setAiFilled([]);
    setAiStatus('PDF okunuyor…');
    const filled = new Set<number>();
    const warnings: string[] = [];
    let consecutiveFails = 0;
    let latest = drafts;
    try {
      const res = await fetch(`/api/pdf-documents/${encodeURIComponent(id)}/file`);
      if (!res.ok) throw new Error(`PDF alınamadı (${res.status}).`);
      const bytes = await res.arrayBuffer();
      await renderPdfPagesAsJpeg(bytes, async (pageNo, total, jpeg) => {
        setAiStatus(`Sayfa ${pageNo}/${total} yapay zekâya gönderiliyor… (${filled.size} soru taslaklandı)`);
        const r = await fetch(`/api/pdf-documents/${encodeURIComponent(id)}/solutions/ai`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: jpeg, pageNo }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d?.success) {
          const msg = String(d?.error || `yanıt alınamadı (${r.status})`).replace(/\s+/g, ' ').slice(0, 160);
          if (r.status === 400 || r.status === 403) throw new Error(msg);
          warnings.push(`Sayfa ${pageNo}: ${msg}`);
          consecutiveFails++;
          // Aynı hata art arda geliyorsa (geçersiz anahtar, kota) kalan sayfaları boşuna gönderme
          if (consecutiveFails >= 2) throw new Error(`Yapay zekâ art arda yanıt veremedi, işlem durduruldu. ${msg}`);
          return;
        }
        consecutiveFails = 0;
        const drafts = (d.drafts || []) as AiDraft[];
        setDrafts(prev => {
          const next = { ...prev };
          for (const a of drafts) {
            const cur = next[a.no] || emptyDraft();
            const upd: SolutionDraft = {
              questionText: cur.questionText || a.questionText,
              solutionText: cur.solutionText || a.solution,
              topicName: cur.topicName || a.topic,
            };
            if (upd.solutionText !== cur.solutionText || upd.questionText !== cur.questionText || upd.topicName !== cur.topicName) {
              next[a.no] = upd;
              filled.add(a.no);
            }
          }
          latest = next;
          return next;
        });
      });
      setAiFilled([...filled].sort((a, b) => a - b));
      const missing = Array.from({ length: data.questionCount }, (_, i) => i + 1).filter(n => !filled.has(n) && !(latest[n]?.solutionText || '').trim());
      setNotice(
        `${filled.size} soru için taslak hazırlandı. Kontrol edip "Kaydet" ile onaylayın.` +
        (missing.length ? ` Taslak gelmeyen sorular: ${missing.join(', ')}.` : '') +
        (warnings.length ? ` ${warnings.join(' · ')}` : '')
      );
      if (filled.size) setOpenQ([...filled].sort((a, b) => a - b)[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
      setAiStatus('');
    }
  };

  const saveAll = async () => {
    if (!data || dirtyNos.length === 0) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const rows = dirtyNos.map(n => ({ questionNo: n, ...drafts[n] }));
      const res = await fetch(`/api/pdf-documents/${encodeURIComponent(id)}/solutions`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.success) throw new Error(d?.error || `Kaydedilemedi (${res.status}).`);
      setSaved(JSON.parse(JSON.stringify(drafts)));
      setNotice(`${rows.length} soru kaydedildi.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-12 text-center text-xs text-slate-400">Yükleniyor...</div>;
  if (!data) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm text-slate-700 dark:text-slate-300">{error || 'PDF bulunamadı.'}</p>
        <Link href="/ogretmen/pdf-arsivi" className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600">
          <ArrowLeft className="w-3.5 h-3.5" /> PDF arşivine dön
        </Link>
      </div>
    );
  }

  const nos = Array.from({ length: data.questionCount }, (_, i) => i + 1);
  const hasKey = data.keySource !== 'none';

  return (
    <div className="space-y-4">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="min-w-0 flex-1">
          <Link href="/ogretmen/pdf-arsivi" className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-indigo-600">
            <ArrowLeft className="w-3.5 h-3.5" /> PDF Arşivi
          </Link>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white truncate mt-0.5">Soru Çözümleri · {data.title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {data.questionCount} soru · {writtenCount} çözüm yazılı
            {hasKey ? '' : ' · Cevap anahtarı yok (doğru şıklar görünmüyor)'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={draftWithAi}
            disabled={aiBusy || !data.aiAvailable}
            title={data.aiAvailable ? 'Her sayfayı yapay zekâya gönderir; yalnızca boş alanları doldurur, kaydetmez' : 'Sunucuda GEMINI_API_KEY tanımlı olmadığı için kapalı'}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {aiBusy ? 'Taslak hazırlanıyor…' : 'AI ile taslak oluştur'}
          </button>
          <button
            type="button"
            onClick={() => setShowPdf(v => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            {showPdf ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPdf ? 'PDF\'i gizle' : 'PDF\'i göster'}
          </button>
          <button
            type="button"
            onClick={saveAll}
            disabled={saving || dirtyNos.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Kaydediliyor…' : dirtyNos.length ? `Kaydet (${dirtyNos.length})` : 'Kaydedildi'}
          </button>
        </div>
      </div>

      {!data.aiAvailable && (
        <p className="text-[11px] text-slate-400 px-1">
          Yapay zekâ taslağı için sunucuda <code>GEMINI_API_KEY</code> tanımlanmalı (.env.local ya da barındırma ayarları).
        </p>
      )}
      {aiBusy && (
        <div className="p-3 rounded-2xl text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 flex items-center gap-2">
          <Sparkles className="w-4 h-4 animate-pulse" /> {aiStatus}
        </div>
      )}
      {(error || notice) && (
        <div className={`p-3 rounded-2xl text-xs font-semibold flex items-center gap-2 ${error ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'}`}>
          {error ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          {error || notice}
        </div>
      )}

      <div className={`grid gap-4 ${showPdf ? 'lg:grid-cols-2' : 'grid-cols-1'}`}>
        {showPdf && (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden lg:sticky lg:top-4 h-[70vh] lg:h-[calc(100vh-8rem)] flex flex-col">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300">
              <FileText className="w-4 h-4 text-rose-500" /> Deneme PDF'i
            </div>
            <iframe
              src={`/api/pdf-documents/${encodeURIComponent(id)}/file#toolbar=1&navpanes=0`}
              className="flex-1 w-full bg-slate-100"
              title="Deneme PDF'i"
            />
          </div>
        )}

        <div className="space-y-2">
          <datalist id="konu-listesi">
            {data.topicNames.map(t => <option key={t} value={t} />)}
          </datalist>
          {nos.map(n => {
            const d = drafts[n] || emptyDraft();
            const open = openQ === n;
            const dirty = dirtyNos.includes(n);
            const done = Boolean(d.solutionText.trim());
            const ex = data.extracted?.[n];
            return (
              <div key={n} className={`bg-white dark:bg-slate-900 rounded-2xl border shadow-sm ${dirty ? 'border-amber-300 dark:border-amber-700' : 'border-slate-200 dark:border-slate-800'}`}>
                <button
                  type="button"
                  onClick={() => setOpenQ(open ? null : n)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <span className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-white">
                    {done ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <span className="w-4 h-4 rounded-full border-2 border-slate-300 dark:border-slate-600 inline-block" />}
                    Soru {n}
                    {d.topicName && <span className="text-[11px] font-semibold text-slate-400">· {d.topicName}</span>}
                  </span>
                  <span className="flex items-center gap-2 text-xs">
                    {aiFilled.includes(n) && <span className="text-violet-600 dark:text-violet-300 font-semibold">AI taslağı</span>}
                    {dirty && <span className="text-amber-600 dark:text-amber-300 font-semibold">kaydedilmedi</span>}
                    {data.key[n] ? (
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-black">{data.key[n]}</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400 font-bold">–</span>
                    )}
                  </span>
                </button>
                {open && (
                  <div className="px-4 pb-4 space-y-3 border-t border-slate-100 dark:border-slate-800 pt-3">
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Konu</label>
                        <input
                          type="text"
                          list="konu-listesi"
                          value={d.topicName}
                          onChange={e => setField(n, 'topicName', e.target.value)}
                          placeholder="Örn: Kareköklü İfadeler"
                          className="w-full text-xs p-2 rounded-xl border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                      </div>
                      <div className="flex items-end">
                        {ex?.text && !d.questionText && (
                          <button type="button" onClick={() => fillFromExtracted(n)} className="text-[11px] font-bold text-indigo-600 hover:underline">
                            PDF'ten çıkarılan soru metnini al
                          </button>
                        )}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Soru metni (isteğe bağlı; öğrenci çözümle birlikte görür)</label>
                      <textarea
                        rows={3}
                        value={d.questionText}
                        onChange={e => setField(n, 'questionText', e.target.value)}
                        placeholder="Sorunun kısa özeti ya da tam metni…"
                        className="w-full text-xs p-2 rounded-xl border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white leading-relaxed"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Adım adım çözüm</label>
                      <textarea
                        rows={7}
                        value={d.solutionText}
                        onChange={e => setField(n, 'solutionText', e.target.value)}
                        placeholder={'1) …\n2) …\nCevap: ' + (data.key[n] || '')}
                        className="w-full text-xs p-2 rounded-xl border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white leading-relaxed font-mono"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setOpenQ(n < data.questionCount ? n + 1 : null)}
                        className="text-[11px] font-bold text-slate-500 hover:text-indigo-600"
                      >
                        {n < data.questionCount ? `Sonraki soru (${n + 1}) →` : 'Kapat'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
