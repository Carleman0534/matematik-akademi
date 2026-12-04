import 'server-only';
import type { Database } from 'sql.js';
import { v4 as uuidv4 } from 'uuid';
import {
  candidateKey, hasContent, isMastered, gradeRetake, seededShuffle, spreadTopics, letterOptions,
  type RetakeCandidate, type RetakeAttempt,
} from './retakeCore';

// Yanlışlarımdan tekrar denemesi: tablolar, aday listesi, oluşturma, çözme ve puanlama.
// Sorular oluşturulurken kopyalanır (görsel adresi, metin, doğru şık, çözüm); sonradan PDF değişse de deneme bozulmaz.

export function ensureRetakeTables(db: Database): void {
  db.run(`CREATE TABLE IF NOT EXISTS retake_exams (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    teacher_id TEXT,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'assigned',
    question_count INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER,
    wrong_count INTEGER,
    blank_count INTEGER,
    net_score REAL,
    duration_seconds INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    started_at TEXT,
    submitted_at TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS retake_items (
    retake_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    source_pdf_id TEXT NOT NULL,
    source_pdf_title TEXT,
    source_question_no INTEGER NOT NULL,
    image_url TEXT,
    question_text TEXT,
    options_json TEXT,
    correct_answer TEXT NOT NULL,
    topic_name TEXT,
    solution_text TEXT,
    original_answer TEXT,
    student_answer TEXT,
    is_correct INTEGER,
    PRIMARY KEY (retake_id, position)
  )`);
  db.run('CREATE INDEX IF NOT EXISTS idx_retake_exams_student ON retake_exams(student_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_retake_items_source ON retake_items(source_pdf_id, source_question_no)');
}

function rows<T>(db: Database, sql: string, params: (string | number | null)[] = []): T[] {
  const st = db.prepare(sql);
  st.bind(params);
  const out: T[] = [];
  while (st.step()) out.push(st.getAsObject() as unknown as T);
  st.free();
  return out;
}

const parseOptions = (raw: unknown): Record<string, string> | null => {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (/^[A-Ea-e]$/.test(k) && (typeof v === 'string' || typeof v === 'number')) out[k.toUpperCase()] = String(v);
    }
    return Object.keys(out).length >= 2 ? out : null;
  } catch { return null; }
};

export function studentDisplayName(db: Database, studentId: string): string | null {
  const r = rows<{ name: string | null }>(db,
    'SELECT u.name AS name FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = ? LIMIT 1', [studentId]);
  return r[0]?.name || null;
}

interface RawWrong {
  exam_id: string; title: string | null; completed_at: string | null; question_no: number;
  student_answer: string | null; correct_answer: string | null; is_correct: number | null;
  question_text: string | null; options_json: string | null; topic_name: string | null; solution_explanation: string | null;
  image_url: string | null; ex_options: string | null; ex_topic: string | null;
  sol_text: string | null; sol_question: string | null; sol_topic: string | null;
}

// Öğrencinin teslim ettiği denemelerdeki yanlış ve boş sorular (içeriği olmayanlar da döner; hasContent ile ayrılır).
export function listCandidates(db: Database, studentId: string): RetakeCandidate[] {
  ensureRetakeTables(db);
  const raw = rows<RawWrong>(db, `
    SELECT er.exam_id AS exam_id,
           COALESCE(p.title, e.title) AS title,
           er.completed_at AS completed_at,
           ea.question_no AS question_no,
           ea.student_answer AS student_answer,
           ea.correct_answer AS correct_answer,
           ea.is_correct AS is_correct,
           ea.question_text AS question_text,
           ea.options_json AS options_json,
           ea.topic_name AS topic_name,
           ea.solution_explanation AS solution_explanation,
           (SELECT q.image_url FROM pdf_extracted_questions q
             WHERE q.pdf_id = er.exam_id AND q.question_no = ea.question_no
               AND q.approval_status <> 'rejected' AND q.image_url IS NOT NULL AND q.image_url <> ''
             ORDER BY (q.approval_status = 'approved') DESC, q.created_at DESC LIMIT 1) AS image_url,
           (SELECT q.options_json FROM pdf_extracted_questions q
             WHERE q.pdf_id = er.exam_id AND q.question_no = ea.question_no AND q.approval_status <> 'rejected'
             ORDER BY (q.approval_status = 'approved') DESC, q.created_at DESC LIMIT 1) AS ex_options,
           (SELECT t.name FROM pdf_extracted_questions q JOIN curriculum_topics t ON t.id = q.primary_topic_id
             WHERE q.pdf_id = er.exam_id AND q.question_no = ea.question_no AND q.approval_status <> 'rejected'
             ORDER BY (q.approval_status = 'approved') DESC LIMIT 1) AS ex_topic,
           s.solution_text AS sol_text, s.question_text AS sol_question, s.topic_name AS sol_topic
    FROM exam_results er
    JOIN exam_answers ea ON ea.exam_result_id = er.id
    LEFT JOIN pdf_documents p ON p.id = er.exam_id
    LEFT JOIN exams e ON e.id = er.exam_id
    LEFT JOIN pdf_question_solutions s ON s.pdf_id = er.exam_id AND s.question_no = ea.question_no
    WHERE er.student_id = ?
      AND (ea.is_correct = 0 OR (ea.is_correct IS NULL AND (ea.student_answer IS NULL OR ea.student_answer = '')))
    ORDER BY er.completed_at DESC, ea.question_no ASC`, [studentId]);

  // Tekrar denemelerindeki geçmiş (öğrenildi hesabı ve "kaç kez yanlış")
  const history = rows<{ pdf: string; no: number; ok: number | null; day: string | null }>(db, `
    SELECT i.source_pdf_id AS pdf, i.source_question_no AS no, i.is_correct AS ok, substr(r.submitted_at, 1, 10) AS day
    FROM retake_items i JOIN retake_exams r ON r.id = i.retake_id
    WHERE r.student_id = ? AND r.status = 'completed' AND r.submitted_at IS NOT NULL`, [studentId]);
  const attemptsBy = new Map<string, RetakeAttempt[]>();
  const retakeWrong = new Map<string, number>();
  for (const h of history) {
    const k = candidateKey(h.pdf, Number(h.no));
    (attemptsBy.get(k) || attemptsBy.set(k, []).get(k)!).push({ isCorrect: h.ok === null ? null : Number(h.ok) === 1, day: h.day || '' });
    if (h.ok === null || Number(h.ok) === 0) retakeWrong.set(k, (retakeWrong.get(k) || 0) + 1);
  }

  const out = new Map<string, RetakeCandidate>();
  for (const r of raw) {
    const no = Number(r.question_no);
    const key = candidateKey(r.exam_id, no);
    const prev = out.get(key);
    if (prev) { prev.wrongTimes += 1; continue; } // aynı soru birden çok kez teslim edilmişse en yenisi kalır
    const correct = String(r.correct_answer || '').trim().toUpperCase();
    if (!/^[A-E]$/.test(correct)) continue; // doğru şık bilinmiyorsa puanlanamaz
    const text = (r.sol_question && r.sol_question.trim()) || r.question_text || null;
    out.set(key, {
      key,
      pdfId: r.exam_id,
      pdfTitle: r.title || 'Deneme',
      questionNo: no,
      status: r.is_correct === 0 ? 'wrong' : 'blank',
      studentAnswer: r.student_answer || null,
      correctAnswer: correct,
      topicName: r.sol_topic || r.ex_topic || (r.topic_name && r.topic_name !== 'LGS Matematik' ? r.topic_name : null),
      imageUrl: r.image_url || null,
      questionText: text,
      options: parseOptions(r.options_json) || parseOptions(r.ex_options),
      solutionText: (r.sol_text && r.sol_text.trim()) || (r.solution_explanation && r.solution_explanation.trim()) || null,
      answeredAt: r.completed_at,
      wrongTimes: 1 + (retakeWrong.get(key) || 0),
      mastered: isMastered(attemptsBy.get(key) || []),
    });
  }
  return [...out.values()];
}

export interface RetakeSummary {
  id: string; studentId: string; title: string; status: string; questionCount: number;
  correctCount: number | null; wrongCount: number | null; blankCount: number | null; netScore: number | null;
  createdAt: string | null; submittedAt: string | null;
}

const toSummary = (r: Record<string, unknown>): RetakeSummary => ({
  id: String(r.id), studentId: String(r.student_id), title: String(r.title), status: String(r.status),
  questionCount: Number(r.question_count) || 0,
  correctCount: r.correct_count === null ? null : Number(r.correct_count),
  wrongCount: r.wrong_count === null ? null : Number(r.wrong_count),
  blankCount: r.blank_count === null ? null : Number(r.blank_count),
  netScore: r.net_score === null ? null : Number(r.net_score),
  createdAt: (r.created_at as string) || null, submittedAt: (r.submitted_at as string) || null,
});

export function listRetakes(db: Database, studentId: string): RetakeSummary[] {
  ensureRetakeTables(db);
  return rows<Record<string, unknown>>(db, 'SELECT * FROM retake_exams WHERE student_id = ? ORDER BY created_at DESC, rowid DESC', [studentId]).map(toSummary);
}

export type CreateResult = { ok: true; id: string; count: number; skipped: string[] } | { ok: false; status: number; error: string };

// Seçilen sorulardan deneme oluşturur. İçerik sunucuda yeniden çözülür: istemciye güvenilmez.
export function createRetake(db: Database, o: { studentId: string; teacherId: string; title: string; picks: { pdfId: string; questionNo: number }[] }): CreateResult {
  ensureRetakeTables(db);
  const title = o.title.trim().slice(0, 150);
  if (!title) return { ok: false, status: 400, error: 'Deneme başlığı boş olamaz.' };
  if (o.picks.length === 0) return { ok: false, status: 400, error: 'En az bir soru seçin.' };
  if (o.picks.length > 40) return { ok: false, status: 400, error: 'Bir tekrar denemesinde en çok 40 soru olabilir.' };

  const byKey = new Map(listCandidates(db, o.studentId).map(c => [c.key, c]));
  const chosen: RetakeCandidate[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const p of o.picks) {
    const key = candidateKey(String(p.pdfId), Number(p.questionNo));
    if (seen.has(key)) continue;
    seen.add(key);
    const c = byKey.get(key);
    if (!c || !hasContent(c)) { skipped.push(key); continue; }
    chosen.push(c);
  }
  if (chosen.length === 0) return { ok: false, status: 422, error: 'Seçilen soruların hiçbiri öğrencinin yanlışları arasında bulunamadı ya da görseli yok.' };

  // Sıra: tohumlu karıştır, aynı konu art arda gelmesin
  const ordered = spreadTopics(seededShuffle(chosen, Math.floor(Math.random() * 2 ** 31)));
  const id = `rt_${uuidv4().replace(/-/g, '').slice(0, 16)}`;
  db.run(`INSERT INTO retake_exams (id, student_id, teacher_id, title, status, question_count) VALUES (?, ?, ?, ?, 'assigned', ?)`,
    [id, o.studentId, o.teacherId, title, ordered.length]);
  ordered.forEach((c, i) => {
    db.run(`INSERT INTO retake_items (retake_id, position, source_pdf_id, source_pdf_title, source_question_no, image_url, question_text,
              options_json, correct_answer, topic_name, solution_text, original_answer)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, i + 1, c.pdfId, c.pdfTitle, c.questionNo, c.imageUrl, c.questionText, c.options ? JSON.stringify(c.options) : null,
        c.correctAnswer, c.topicName, c.solutionText, c.studentAnswer]);
  });
  return { ok: true, id, count: ordered.length, skipped };
}

export interface RetakeItemView {
  position: number; imageUrl: string | null; questionText: string | null; options: Record<string, string> | null;
  letters: string[]; topicName: string | null; sourceTitle: string | null; sourceQuestionNo: number;
  // yalnızca teslimden sonra (ya da öğretmene):
  correct?: string; studentAnswer?: string | null; isCorrect?: boolean | null; solutionText?: string | null; originalAnswer?: string | null;
}

export function getRetake(db: Database, id: string, reveal: boolean): { summary: RetakeSummary; items: RetakeItemView[] } | null {
  ensureRetakeTables(db);
  const head = rows<Record<string, unknown>>(db, 'SELECT * FROM retake_exams WHERE id = ? LIMIT 1', [id])[0];
  if (!head) return null;
  const summary = toSummary(head);
  const showAnswers = reveal || summary.status === 'completed';
  const items = rows<Record<string, unknown>>(db, 'SELECT * FROM retake_items WHERE retake_id = ? ORDER BY position', [id]).map(r => {
    const options = parseOptions(r.options_json);
    const correct = String(r.correct_answer || '');
    const base: RetakeItemView = {
      position: Number(r.position),
      imageUrl: (r.image_url as string) || null,
      questionText: (r.question_text as string) || null,
      options,
      letters: letterOptions(correct, options),
      topicName: (r.topic_name as string) || null,
      sourceTitle: (r.source_pdf_title as string) || null,
      sourceQuestionNo: Number(r.source_question_no),
    };
    if (showAnswers) {
      base.correct = correct;
      base.studentAnswer = (r.student_answer as string) || null;
      base.isCorrect = r.is_correct === null || r.is_correct === undefined ? null : Number(r.is_correct) === 1;
      base.solutionText = (r.solution_text as string) || null;
      base.originalAnswer = (r.original_answer as string) || null;
    }
    return base;
  });
  return { summary, items };
}

export type SubmitResult =
  | { ok: true; summary: RetakeSummary; items: RetakeItemView[] }
  | { ok: false; status: number; error: string };

export function submitRetake(db: Database, id: string, studentId: string, answers: Record<string, string>, durationSeconds: number): SubmitResult {
  ensureRetakeTables(db);
  const head = rows<Record<string, unknown>>(db, 'SELECT * FROM retake_exams WHERE id = ? LIMIT 1', [id])[0];
  if (!head || String(head.student_id) !== studentId) return { ok: false, status: 404, error: 'Tekrar denemesi bulunamadı.' };
  if (String(head.status) === 'completed') return { ok: false, status: 409, error: 'Bu denemeyi zaten tamamladınız.' };
  const items = rows<{ position: number; correct_answer: string }>(db, 'SELECT position, correct_answer FROM retake_items WHERE retake_id = ? ORDER BY position', [id]);
  const g = gradeRetake(items.map(i => ({ position: Number(i.position), correct: i.correct_answer })), answers);
  for (const d of g.details) {
    db.run('UPDATE retake_items SET student_answer = ?, is_correct = ? WHERE retake_id = ? AND position = ?',
      [d.studentAnswer, d.isCorrect === null ? null : d.isCorrect ? 1 : 0, id, d.position]);
  }
  db.run(`UPDATE retake_exams SET status = 'completed', correct_count = ?, wrong_count = ?, blank_count = ?, net_score = ?,
            duration_seconds = ?, submitted_at = datetime('now') WHERE id = ?`,
    [g.correctCount, g.wrongCount, g.blankCount, g.net, Math.max(1, Math.round(durationSeconds || 1)), id]);
  const full = getRetake(db, id, true)!;
  return { ok: true, summary: full.summary, items: full.items };
}

export function markRetakeStarted(db: Database, id: string, studentId: string): void {
  ensureRetakeTables(db);
  db.run(`UPDATE retake_exams SET started_at = datetime('now'), status = 'in_progress'
          WHERE id = ? AND student_id = ? AND started_at IS NULL AND status = 'assigned'`, [id, studentId]);
}

export function deleteRetake(db: Database, id: string): boolean {
  ensureRetakeTables(db);
  const exists = rows(db, 'SELECT 1 FROM retake_exams WHERE id = ? LIMIT 1', [id]).length > 0;
  if (!exists) return false;
  db.run('DELETE FROM retake_items WHERE retake_id = ?', [id]);
  db.run('DELETE FROM retake_exams WHERE id = ?', [id]);
  return true;
}
