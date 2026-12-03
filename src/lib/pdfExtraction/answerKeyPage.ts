// PDF'in "Cevap Anahtarı" sayfasındaki metinden anahtarı çıkarır (saf fonksiyon; tarayıcı ve sunucuda çalışır).
//
// Sayfa metni konumlu parçalar hâlinde gelir (pdfjs getTextContent). MEB fasiküllerinde olduğu gibi birden çok
// ders yan yana sütunlarda ("MATEMATİK   FEN BİLİMLERİ") ya da alt alta bloklar hâlinde olabilir. Her
// "numara + şık" çifti x konumuna göre sütuna ayrılır; sütun içinde numara yeniden 1'e dönerse yeni blok başlar.
// Her bloğun başlığı, bloğun hemen üstündeki (anahtar içermeyen) satırdan alınır.

import type { AnswerKeyMap } from './answerKey.ts';

export interface KeyTextItem {
  str: string;
  x: number; // sol kenar (sayfa koordinatı, soldan sağa)
  y: number; // üst kenar (yukarıdan aşağıya artar)
  h?: number;
  w?: number;
}

export interface AnswerKeyBlock {
  heading: string | null;
  key: AnswerKeyMap;
  count: number;
}

const PAIR_RE = /(?<![\d,.])(\d{1,3})\s*[-–.):=]?\s*([A-E])(?![A-ZÇĞİÖŞÜa-z])/g;
const COLUMN_GAP = 60;   // iki sütun arasındaki en az yatay boşluk
const LINE_TOL = 4;      // aynı satır sayılacak dikey tolerans

interface Pair { no: number; letter: string; x: number; y: number }

// Parçanın yaklaşık genişliği (pdfjs genişlik vermezse yükseklikten kestirilir)
const approxWidth = (it: KeyTextItem) => (it.w ?? it.str.length * (it.h ?? 10) * 0.55);

function normalizeHeading(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/[:\-–]+$/, '').trim();
}

// Metin parçalarını satırlara toplar (y'ye göre), her satırda parçalar x'e göre sıralı.
function groupLines(items: KeyTextItem[]): KeyTextItem[][] {
  const sorted = [...items].filter(i => i.str && i.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: KeyTextItem[][] = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0].y - it.y) <= LINE_TOL) last.push(it);
    else lines.push([it]);
  }
  for (const l of lines) l.sort((a, b) => a.x - b.x);
  return lines;
}

// Bir satırdaki parçaları tek metin yapıp eşleşmeleri parça x konumuna geri eşler.
function pairsInLine(line: KeyTextItem[]): Pair[] {
  const out: Pair[] = [];
  let text = '';
  const starts: { at: number; x: number }[] = [];
  for (const it of line) {
    if (text && !text.endsWith(' ')) text += ' ';
    starts.push({ at: text.length, x: it.x });
    text += it.str.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
  }
  let m: RegExpExecArray | null;
  PAIR_RE.lastIndex = 0;
  while ((m = PAIR_RE.exec(text)) !== null) {
    let x = line[0].x;
    for (const s of starts) if (s.at <= m.index) x = s.x;
    out.push({ no: Number(m[1]), letter: m[2], x, y: line[0].y });
  }
  return out;
}

export function extractAnswerKeyBlocks(items: KeyTextItem[]): AnswerKeyBlock[] {
  const lines = groupLines(items);
  const pairs: Pair[] = [];
  const plainLines: { text: string; x0: number; x1: number; y: number }[] = [];
  for (const line of lines) {
    const found = pairsInLine(line);
    if (found.length) {
      pairs.push(...found);
    } else {
      // Aynı satırda yan yana duran başlıklar ("MATEMATİK      FEN BİLİMLERİ") yatay boşluktan ayrılır
      let seg: KeyTextItem[] = [];
      const pushSeg = () => {
        const text = normalizeHeading(seg.map(i => i.str).join(' '));
        if (text) plainLines.push({ text, x0: seg[0].x, x1: seg[seg.length - 1].x, y: seg[0].y });
        seg = [];
      };
      for (const it of line) {
        const prevItem = seg[seg.length - 1];
        if (prevItem && it.x - (prevItem.x + approxWidth(prevItem)) > COLUMN_GAP) pushSeg();
        seg.push(it);
      }
      if (seg.length) pushSeg();
    }
  }
  if (pairs.length === 0) return [];

  // Sütunlar: x konumlarını sıralayıp büyük boşluklardan böl
  const xs = [...new Set(pairs.map(p => Math.round(p.x)))].sort((a, b) => a - b);
  const columns: { x0: number; x1: number }[] = [];
  let start = xs[0], prev = xs[0];
  for (const x of xs.slice(1)) {
    if (x - prev > COLUMN_GAP) { columns.push({ x0: start, x1: prev }); start = x; }
    prev = x;
  }
  columns.push({ x0: start, x1: prev });

  const blocks: AnswerKeyBlock[] = [];
  for (const col of columns) {
    const colPairs = pairs
      .filter(p => Math.round(p.x) >= col.x0 && Math.round(p.x) <= col.x1)
      .sort((a, b) => a.y - b.y || a.x - b.x);
    let cur: { key: AnswerKeyMap; top: number; lastNo: number } | null = null;
    const flush = () => {
      if (!cur || Object.keys(cur.key).length === 0) return;
      // Başlık: bloğun üstündeki, sütunla yatayda kesişen en yakın düz satır
      let heading: string | null = null;
      let best = -Infinity;
      for (const l of plainLines) {
        if (l.y >= cur.top) continue;
        const overlaps = l.x1 + 40 >= col.x0 && l.x0 - 40 <= col.x1 + 60;
        if (overlaps && l.y > best && cur.top - l.y < 80) { best = l.y; heading = l.text; }
      }
      blocks.push({ heading, key: cur.key, count: Object.keys(cur.key).length });
    };
    for (const p of colPairs) {
      if (!cur || p.no <= cur.lastNo) { flush(); cur = { key: {}, top: p.y, lastNo: 0 }; }
      if (!(p.no in cur.key)) cur.key[p.no] = p.letter;
      cur.lastNo = p.no;
    }
    flush();
  }
  // Soldan sağa, sonra yukarıdan aşağıya sıralı; anlamsız tek-iki çiftlik parçalar atılır
  return blocks.filter(b => b.count >= 3);
}

// Anahtarı "1.C 2.B 3.D" biçimine çevirir (parseAnswerKey bunu okur).
export function formatAnswerKey(key: AnswerKeyMap): string {
  return Object.keys(key).map(Number).sort((a, b) => a - b).map(n => `${n}.${key[n]}`).join(' ');
}

// Ders adına göre uygun bloğu seçer; bulunamazsa tek blok varsa onu, yoksa null.
export function pickAnswerKeyBlock(blocks: AnswerKeyBlock[], subject: string | null | undefined): number | null {
  if (blocks.length === 0) return null;
  if (blocks.length === 1) return 0;
  const norm = (s: string) => s.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/[^A-Z]/g, '');
  const want = norm(subject || '');
  if (want) {
    const i = blocks.findIndex(b => b.heading && (norm(b.heading).includes(want) || want.includes(norm(b.heading))));
    if (i >= 0) return i;
  }
  return null;
}

// Sayfa metninde "Cevap Anahtarı" başlığı geçiyor mu?
export function looksLikeAnswerKeyPage(text: string): boolean {
  const t = text.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/\s+/g, ' ');
  return /CEVAP ANAHTARI|YANIT ANAHTARI|ANSWER KEY/.test(t);
}
