'use client';
// Yükleme ekranı için tarayıcıda çalışan PDF yardımcıları: sayfa sayısı, sayfa metni, cevap anahtarı sayfasını bulma
// ve seçilen sayfa aralığından yeni bir PDF üretme. Sunucuya yalnızca sonuç gider.

import { extractAnswerKeyBlocks, looksLikeAnswerKeyPage, type AnswerKeyBlock, type KeyTextItem } from './pdfExtraction/answerKeyPage';

async function openPdf(file: File) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  return { pdfjs, doc };
}

type PdfDoc = Awaited<ReturnType<typeof openPdf>>['doc'];
type PdfJs = Awaited<ReturnType<typeof openPdf>>['pdfjs'];

async function pageItems(pdfjs: PdfJs, doc: PdfDoc, pageNo: number): Promise<KeyTextItem[]> {
  const page = await doc.getPage(pageNo);
  const viewport = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items: KeyTextItem[] = [];
  for (const raw of tc.items as Array<{ str?: string; transform?: number[]; width?: number }>) {
    if (!raw.str || !raw.transform) continue;
    const t = pdfjs.Util.transform(viewport.transform, raw.transform);
    const h = Math.hypot(t[2], t[3]);
    items.push({ str: raw.str, x: t[4], y: t[5] - h, h, w: raw.width || undefined });
  }
  page.cleanup();
  return items;
}

export interface PdfInspection {
  pageCount: number;
  answerKeyPage: number | null;     // "Cevap Anahtarı" başlığı bulunan ilk sayfa
  blocks: AnswerKeyBlock[];         // o sayfadan çıkarılan anahtar blokları (ders başlığıyla)
}

// Dosyayı açar, sayfa sayısını alır ve cevap anahtarı sayfasını arar (son sayfalardan başa doğru).
export async function inspectPdf(file: File): Promise<PdfInspection> {
  const { pdfjs, doc } = await openPdf(file);
  try {
    const pageCount = doc.numPages;
    let answerKeyPage: number | null = null;
    let blocks: AnswerKeyBlock[] = [];
    // Anahtar genelde sonda olur; en çok 6 sayfa geriye bakılır
    for (let p = pageCount; p >= Math.max(1, pageCount - 5); p--) {
      let items: KeyTextItem[] = [];
      try { items = await pageItems(pdfjs, doc, p); } catch { continue; }
      if (!looksLikeAnswerKeyPage(items.map(i => i.str).join(' '))) continue;
      const found = extractAnswerKeyBlocks(items);
      if (found.length) { answerKeyPage = p; blocks = found; break; }
    }
    return { pageCount, answerKeyPage, blocks };
  } finally {
    await doc.loadingTask.destroy();
  }
}

// Yalnızca sayfa sayısı (arşivdeki dosyayı düzenlerken gerçek değeri göstermek için)
export async function countPdfPages(bytes: ArrayBuffer): Promise<number> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
  try { return doc.numPages; } finally { await doc.loadingTask.destroy(); }
}

// Belirli bir sayfadaki anahtar bloklarını çıkarır (öğretmen sayfayı elle seçtiğinde).
export async function readAnswerKeyPage(file: File, pageNo: number): Promise<AnswerKeyBlock[]> {
  const { pdfjs, doc } = await openPdf(file);
  try {
    if (pageNo < 1 || pageNo > doc.numPages) return [];
    return extractAnswerKeyBlocks(await pageItems(pdfjs, doc, pageNo));
  } finally {
    await doc.loadingTask.destroy();
  }
}

// PDF baytlarını sayfa sayfa JPEG (base64, data: öneki olmadan) olarak verir; yapay zekâya göndermek için.
export async function renderPdfPagesAsJpeg(
  bytes: ArrayBuffer,
  onPage: (pageNo: number, total: number, jpegBase64: string) => Promise<void>,
  targetWidth = 1400,
): Promise<void> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, targetWidth / base.width) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Tarayıcı sayfayı çizemedi.');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      page.cleanup();
      await onPage(p, doc.numPages, canvas.toDataURL('image/jpeg', 0.85).split(',')[1]);
    }
  } finally {
    await doc.loadingTask.destroy();
  }
}

// Yalnızca [from, to] aralığındaki sayfaları içeren yeni bir PDF dosyası üretir. Tüm sayfalar seçiliyse dosya aynen döner.
export async function trimPdfPages(file: File, from: number, to: number, pageCount: number): Promise<File> {
  const a = Math.max(1, Math.min(from, to));
  const b = Math.min(pageCount, Math.max(from, to));
  if (a === 1 && b === pageCount) return file;
  const { PDFDocument } = await import('pdf-lib');
  const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const indices = Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i);
  const pages = await out.copyPages(src, indices);
  for (const p of pages) out.addPage(p);
  const bytes = await out.save({ useObjectStreams: true });
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new File([buf], file.name, { type: 'application/pdf', lastModified: Date.now() });
}
