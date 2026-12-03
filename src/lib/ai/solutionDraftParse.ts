// Yapay zekânın çözüm taslağı yanıtını ayrıştırır (saf fonksiyon; testlenebilir).

export interface SolutionDraft {
  no: number;
  topic: string;
  questionText: string;
  solution: string;
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Modelden gelen metni (JSON ya da ```json``` bloğu) soru listesine çevirir. Anahtarla çelişen cevaplar
// kaldırılmaz; çözüm metninin sonuna doğru şık eklenir ki öğretmen uyuşmazlığı görsün.
export function parseSolutionDrafts(text: string, key: Record<number, string> = {}): SolutionDraft[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
  } catch {
    return [];
  }
  const list: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { questions?: unknown })?.questions) ? (parsed as { questions: unknown[] }).questions : [];
  const out: SolutionDraft[] = [];
  const seen = new Set<number>();
  for (const raw of list) {
    const q = raw as Record<string, unknown>;
    const no = Number(q.no);
    if (!Number.isInteger(no) || no < 1 || seen.has(no)) continue;
    const solution = clean(q.solution, 8000);
    if (!solution) continue;
    seen.add(no);
    const correct = key[no];
    const claimed = clean(q.answer, 2).toUpperCase();
    let finalSolution = solution;
    if (correct && claimed && claimed !== correct) {
      finalSolution += `\n\n⚠ Modelin bulduğu şık (${claimed}) cevap anahtarıyla (${correct}) uyuşmuyor; çözümü kontrol edin.`;
    } else if (correct && !/cevap\s*[:：]/i.test(solution)) {
      finalSolution += `\n\nCevap: ${correct}`;
    }
    out.push({ no, topic: clean(q.topic, 120), questionText: clean(q.question_text, 4000), solution: finalSolution });
  }
  return out.sort((a, b) => a.no - b.no);
}
