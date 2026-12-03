import 'server-only';
import type { Database } from 'sql.js';
import { loadPdfQuestionSolutions, type PdfQuestionSolution } from './pdfExamSession';

// Öğretmenin PDF denemesi için soru soru yazdığı çözümler (pdf_question_solutions).
// Öğrenci denemeyi teslim ettikten sonra bu metinleri sonuç ekranında görür.

export interface SolutionRow {
  questionNo: number;
  questionText: string;
  solutionText: string;
  topicName: string;
}

export function loadSolutions(db: Database, pdfId: string): Record<number, PdfQuestionSolution> {
  return loadPdfQuestionSolutions(db, pdfId);
}

// Satırları yazar; metni tamamen boş olan satır silinir. Yazılan/silinen satır sayısını döner.
export function saveSolutions(db: Database, pdfId: string, rows: SolutionRow[]): { saved: number; removed: number } {
  let saved = 0, removed = 0;
  for (const r of rows) {
    const no = Math.trunc(Number(r.questionNo));
    if (!Number.isFinite(no) || no < 1 || no > 500) continue;
    const q = (r.questionText || '').trim().slice(0, 4000);
    const s = (r.solutionText || '').trim().slice(0, 8000);
    const t = (r.topicName || '').trim().slice(0, 120);
    if (!q && !s && !t) {
      db.run('DELETE FROM pdf_question_solutions WHERE pdf_id = ? AND question_no = ?', [pdfId, no]);
      removed++;
      continue;
    }
    db.run(
      `INSERT INTO pdf_question_solutions (pdf_id, question_no, question_text, solution_text, topic_name, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(pdf_id, question_no) DO UPDATE SET
         question_text = excluded.question_text,
         solution_text = excluded.solution_text,
         topic_name = excluded.topic_name,
         updated_at = excluded.updated_at`,
      [pdfId, no, q || null, s || null, t || null]
    );
    saved++;
  }
  return { saved, removed };
}

// Konu seçimi için müfredattaki ana konu adları (sub_ ile başlayan alt konular hariç)
export function loadTopicNames(db: Database): string[] {
  try {
    const res = db.exec("SELECT name FROM curriculum_topics WHERE id LIKE 'top_%' ORDER BY sort_order, name");
    return res.length ? res[0].values.map(v => String(v[0])) : [];
  } catch {
    return [];
  }
}
