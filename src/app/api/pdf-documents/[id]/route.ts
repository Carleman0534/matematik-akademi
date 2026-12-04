import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { updatePdfAnswerKey, updatePdfDocument, getPdfDocument } from '@/lib/pdfDocs';
import { parseAnswerKey } from '@/lib/pdfExtraction/answerKey';
import { getDb } from '@/lib/db/database';
import { gradePendingSubmissions } from '@/lib/pdfExamSubmit';
import { getPdfBuffer, saveUploadedPdf } from '@/lib/pdfStorage';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// PATCH: PDF denemesinin bilgilerini sonradan düzenler. Gövde alanları (hepsi isteğe bağlı):
//   answerKey  "ABCD…" ya da "1-A 2-C …"; boş metin anahtarı siler, soru sayısı anahtardaki en büyük numaraya ayarlanır
//   title, description
//   pageFrom, pageTo  yalnızca bu sayfa aralığı tutulur; dosya sunucuda kesilir, eski sayfalar geri getirilemez
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || (session.role !== 'teacher')) {
    return NextResponse.json({ success: false, error: 'Bu işlem için öğretmen girişi gerekli.' }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const result: Record<string, unknown> = { success: true };

  // --- Başlık / açıklama ---
  const meta: { title?: string; description?: string } = {};
  if (typeof body?.title === 'string') {
    const t = body.title.trim();
    if (!t) return NextResponse.json({ success: false, error: 'Başlık boş olamaz.' }, { status: 400 });
    if (t.length > 200) return NextResponse.json({ success: false, error: 'Başlık en çok 200 karakter olabilir.' }, { status: 400 });
    meta.title = t;
  }
  if (typeof body?.description === 'string') {
    meta.description = body.description.trim().slice(0, 1000);
  }
  if (Object.keys(meta).length) {
    const ok = await updatePdfDocument(id, meta);
    if (!ok) return NextResponse.json({ success: false, error: 'PDF sunucuda bulunamadı.' }, { status: 404 });
    Object.assign(result, meta);
  }

  // --- Sayfa aralığı (dosyayı keser) ---
  if (body?.pageFrom !== undefined || body?.pageTo !== undefined) {
    const doc = await getPdfDocument(id);
    if (!doc) return NextResponse.json({ success: false, error: 'PDF sunucuda bulunamadı.' }, { status: 404 });
    const { buffer, isFallback } = await getPdfBuffer(doc);
    if (isFallback) return NextResponse.json({ success: false, error: 'PDF dosyası sunucuda bulunamadı; sayfalar kesilemez.' }, { status: 409 });

    const { PDFDocument } = await import('pdf-lib');
    const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const total = src.getPageCount();
    const from = Math.trunc(Number(body.pageFrom ?? 1));
    const to = Math.trunc(Number(body.pageTo ?? total));
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to > total || from > to) {
      return NextResponse.json({ success: false, error: `Geçersiz sayfa aralığı (dosya ${total} sayfa).` }, { status: 400 });
    }
    if (from === 1 && to === total) {
      result.pageCount = total;
    } else {
      const out = await PDFDocument.create();
      const pages = await out.copyPages(src, Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i));
      for (const p of pages) out.addPage(p);
      const bytes = await out.save({ useObjectStreams: true });
      const file = new File([Buffer.from(bytes)], doc.file_name || 'dokuman.pdf', { type: 'application/pdf' });
      const saved = await saveUploadedPdf(file, id);
      const pageCount = to - from + 1;
      await updatePdfDocument(id, {
        file_size_mb: saved.fileSizeMb,
        page_count: pageCount,
        file_data: saved.base64Data ?? null,
        blob_path: saved.blobPath ?? null,
        description: typeof meta.description === 'string'
          ? meta.description
          : `${doc.description || ''}${doc.description ? ' ' : ''}(${from}–${to}. sayfalar alındı)`.trim(),
      });
      Object.assign(result, { pageCount, fileSizeMb: saved.fileSizeMb, trimmed: true, originalPageCount: total });
    }
  }

  // --- Cevap anahtarı ---
  if (typeof body?.answerKey === 'string') {
    const raw = body.answerKey.trim();
    if (raw.length > 2000) {
      return NextResponse.json({ success: false, error: 'Cevap anahtarı çok uzun.' }, { status: 400 });
    }
    const parsed = parseAnswerKey(raw);
    const nos = Object.keys(parsed).map(Number);
    if (raw && nos.length === 0) {
      return NextResponse.json({ success: false, error: 'Cevap anahtarında A–E harfi bulunamadı.' }, { status: 400 });
    }
    const questionCount = nos.length ? Math.max(...nos) : null;
    const found = await updatePdfAnswerKey(id, raw, questionCount);
    if (!found) {
      return NextResponse.json({ success: false, error: 'PDF sunucuda bulunamadı.' }, { status: 404 });
    }
    // Anahtarsız teslim edilmiş denemeler varsa şimdi puanla
    let gradedPending = 0;
    if (nos.length) {
      try { gradedPending = await gradePendingSubmissions(req, await getDb(), id); } catch (e) { console.error('Bekleyen denemeler puanlanamadı:', e); }
    }
    Object.assign(result, { answerKey: raw, questionCount, answeredCount: nos.length, gradedPending });
  }

  return NextResponse.json(result);
}
