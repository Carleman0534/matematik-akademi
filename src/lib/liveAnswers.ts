// Canlı Takip "Cevapları gör": öğrencinin işaretlediği şıkların (taslak ya da teslim) cevap anahtarıyla özeti.
// Saf fonksiyonlar; sunucu ve istemcide kullanılır.

export type AnswerMap = Record<number, string>;

// Sunucuda saklanan taslak ({"1":"A","2":"C"}) güvenle okunur; geçersiz anahtar/şıklar atılır
export function parseAnswerJson(raw: string | null | undefined): AnswerMap {
  const out: AnswerMap = {};
  if (!raw) return out;
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const no = Number(k);
      const letter = typeof v === 'string' ? v.trim().toUpperCase() : '';
      if (Number.isInteger(no) && no >= 1 && no <= 500 && /^[A-E]$/.test(letter)) out[no] = letter;
    }
  } catch { /* bozuk taslak boş sayılır */ }
  return out;
}

export interface AnswerSummary {
  total: number;      // soru sayısı
  answered: number;   // işaretlenen
  correct: number;    // anahtar varsa doğru
  wrong: number;      // anahtar varsa yanlış
  blank: number;      // işaretlenmeyen
  hasKey: boolean;
}

export type CellState = 'correct' | 'wrong' | 'blank' | 'marked'; // marked: anahtar yok, yalnızca işaretlendi

export function cellState(no: number, answers: AnswerMap, key: AnswerMap): CellState {
  const a = answers[no];
  if (!a) return 'blank';
  const k = key[no];
  if (!k) return 'marked';
  return a === k ? 'correct' : 'wrong';
}

export function summarizeAnswers(answers: AnswerMap, key: AnswerMap, total: number): AnswerSummary {
  const hasKey = Object.keys(key).length > 0;
  let answered = 0, correct = 0, wrong = 0;
  for (let no = 1; no <= total; no++) {
    const s = cellState(no, answers, key);
    if (s === 'blank') continue;
    answered++;
    if (s === 'correct') correct++;
    else if (s === 'wrong') wrong++;
  }
  return { total, answered, correct, wrong, blank: total - answered, hasKey };
}
