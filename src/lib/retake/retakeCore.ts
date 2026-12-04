// "Yanlışlarımdan tekrar denemesi" için saf mantık (veritabanından bağımsız; sunucu ve istemcide kullanılır).
//
// Bir öğrencinin teslim ettiği denemelerdeki yanlış ve boş sorular ADAY olur. Aday, ancak sorunun kendisi
// (görsel ya da gerçek metin) elimizdeyse tekrar denemesine girebilir; "Deneme — Soru 7" gibi yer tutucu metin yetmez.

export interface RetakeCandidate {
  key: string;                 // `${pdfId}:${questionNo}`
  pdfId: string;
  pdfTitle: string;
  questionNo: number;
  status: 'wrong' | 'blank';
  studentAnswer: string | null;
  correctAnswer: string;
  topicName: string | null;
  imageUrl: string | null;
  questionText: string | null;
  options: Record<string, string> | null;
  solutionText: string | null;
  answeredAt: string | null;   // sınavın teslim zamanı (ISO ya da SQLite biçimi)
  wrongTimes: number;          // bu soruda toplam yanlış/boş sayısı (sınav + önceki tekrarlar)
  mastered: boolean;           // tekrarlarda öğrenilmiş sayılıyor mu
}

export const candidateKey = (pdfId: string, questionNo: number) => `${pdfId}:${questionNo}`;

// "… — Soru 7" / "… - Soru 12": sistem sorunun metnini bulamadığında yazdığı yer tutucu
export function isPlaceholderText(text: string | null | undefined): boolean {
  const t = (text || '').trim();
  if (!t) return true;
  return /(?:—|–|-)\s*soru\s*\d+\s*$/i.test(t) && t.length < 120;
}

// Öğrenciye gösterilebilecek bir içerik var mı?
export function hasContent(c: Pick<RetakeCandidate, 'imageUrl' | 'questionText'>): boolean {
  if (c.imageUrl && c.imageUrl.trim()) return true;
  const t = (c.questionText || '').trim();
  return t.length >= 15 && !isPlaceholderText(t);
}

export interface ChooseOptions {
  max: number;                 // en çok kaç soru
  includeBlank: boolean;       // boş bırakılanlar da girsin mi
  includeMastered?: boolean;   // öğrenilmiş sayılanlar da girsin mi (varsayılan hayır)
  pdfIds?: string[];           // yalnızca bu denemelerden (boş = hepsi)
}

// Önerilen soru listesi: içeriği olanlar; en çok tekrar yanlış yapılan önce, eşitlikte en yeni sınav önce.
export function chooseCandidates(all: RetakeCandidate[], o: ChooseOptions): RetakeCandidate[] {
  const max = Math.max(1, Math.min(40, Math.trunc(o.max) || 15));
  return rankCandidates(all, o).slice(0, max);
}

// Uygun adayların tamamı, sıralı (ekranda gösterim için; kesme yok)
export function rankCandidates(all: RetakeCandidate[], o: Omit<ChooseOptions, 'max'>): RetakeCandidate[] {
  const filtered = all.filter(c =>
    hasContent(c) &&
    (o.includeBlank || c.status === 'wrong') &&
    (o.includeMastered || !c.mastered) &&
    (!o.pdfIds || o.pdfIds.length === 0 || o.pdfIds.includes(c.pdfId))
  );
  filtered.sort((a, b) =>
    b.wrongTimes - a.wrongTimes ||
    String(b.answeredAt || '').localeCompare(String(a.answeredAt || '')) ||
    a.pdfId.localeCompare(b.pdfId) || a.questionNo - b.questionNo
  );
  return filtered;
}

// Tohumlu karıştırma: aynı tohum aynı sırayı verir (test edilebilir)
export function seededShuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let s = (seed >>> 0) || 1;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Aynı konudan art arda iki soru gelmesin diye karışık sıralı listeyi hafifçe düzeltir (en iyi çaba)
export function spreadTopics<T extends { topicName: string | null }>(items: T[]): T[] {
  const out = [...items];
  for (let i = 1; i < out.length; i++) {
    if (out[i].topicName && out[i].topicName === out[i - 1].topicName) {
      const j = out.findIndex((x, k) => k > i && x.topicName !== out[i - 1].topicName);
      if (j > -1) [out[i], out[j]] = [out[j], out[i]];
    }
  }
  return out;
}

export interface GradeItem { position: number; correct: string }
export interface GradeDetail { position: number; studentAnswer: string | null; correct: string; isCorrect: boolean | null }

export interface GradeResult {
  correctCount: number;
  wrongCount: number;
  blankCount: number;
  net: number;                 // doğru − yanlış/3 (LGS); eksiye düşmez
  details: GradeDetail[];
}

// Cevapları puanlar. answers: { "1": "A", ... } (anahtar = sıra no); geçersiz harfler boş sayılır.
export function gradeRetake(items: GradeItem[], answers: Record<string, string>): GradeResult {
  let correctCount = 0, wrongCount = 0, blankCount = 0;
  const details: GradeDetail[] = items.map(it => {
    const raw = String(answers?.[String(it.position)] ?? '').trim().toUpperCase();
    const given = /^[A-E]$/.test(raw) ? raw : null;
    const correct = String(it.correct || '').trim().toUpperCase();
    if (!given) { blankCount++; return { position: it.position, studentAnswer: null, correct, isCorrect: null }; }
    if (given === correct) { correctCount++; return { position: it.position, studentAnswer: given, correct, isCorrect: true }; }
    wrongCount++;
    return { position: it.position, studentAnswer: given, correct, isCorrect: false };
  });
  const net = Math.max(0, Math.round((correctCount - wrongCount / 3) * 100) / 100);
  return { correctCount, wrongCount, blankCount, net, details };
}

export interface RetakeAttempt { isCorrect: boolean | null; day: string } // day: 'YYYY-MM-DD'

// Bir soru, tekrarlarda FARKLI iki günde doğru yapılmış ve son denemesi doğruysa "öğrenildi" sayılır.
// Boş ya da yanlış bir deneme, sonradan yeniden doğru yapılana dek öğrenildi durumunu bozar.
export function isMastered(attempts: RetakeAttempt[]): boolean {
  const ordered = [...attempts].sort((a, b) => a.day.localeCompare(b.day));
  if (ordered.length === 0) return false;
  if (ordered[ordered.length - 1].isCorrect !== true) return false;
  const days = new Set(ordered.filter(a => a.isCorrect === true).map(a => a.day));
  return days.size >= 2;
}

export function letterOptions(correct: string, options: Record<string, string> | null): string[] {
  const keys = options ? Object.keys(options).map(k => k.toUpperCase()).filter(k => /^[A-E]$/.test(k)).sort() : [];
  if (keys.length >= 2) return keys;
  return String(correct).toUpperCase() === 'E' ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D'];
}
