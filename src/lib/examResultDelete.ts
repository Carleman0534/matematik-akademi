// Bir öğrencinin bir denemedeki KAYITLI SONUCUNU geri alır (ör. öğretmen hızlı cevap girişini yanlışlıkla kaydetti).
//
// Sonuç kaydı (submit-student-exam) birçok yere yazar; hepsi burada temizlenir:
//   exam_results, exam_answers, yanlış havuzu (questions: wrong_<öğrenci>_<deneme>_q<no>) ve onların denemeleri,
//   smart_mistake_analyses, post_exam_evaluations, student_topic_performance (bu denemenin katkısı geri alınır),
//   exam_assignments / exam_sessions (deneme öğrenciye yeniden çözülebilir hâle gelir).
// Bilerek kaldırılmaz: exams satırı (başka öğrenciler de kullanır), cevap anahtarı, çözümler, tekrar denemeleri.
//
// Bu dosya 'server-only' içermez ki sql.js ile birim testte çalıştırılabilsin; yalnızca sunucu rotalarından çağrılır.
import type { Database } from 'sql.js';
import { clearTeacherEntry } from './teacherEntry.ts';

// pdfExamSession.NO_DEADLINE ile aynı değer ("bitiş yok")
const NO_DEADLINE = '9999-12-31T23:59:59.000Z';

type Param = string | number | null;

function rows<T>(db: Database, sql: string, params: Param[] = []): T[] {
  const st = db.prepare(sql);
  st.bind(params);
  const out: T[] = [];
  while (st.step()) out.push(st.getAsObject() as unknown as T);
  st.free();
  return out;
}

// Tablo ya da sütun yoksa sessizce geç (kurulumlar arasında şema farkı olabiliyor)
function tryRun(db: Database, sql: string, params: Param[] = []): void {
  try { db.run(sql, params); } catch { /* yok say */ }
}

// ---------- Saf yardımcılar (testli) ----------

export interface AnswerRow { questionNo: number; isCorrect: number | null; studentAnswer: string | null; topicName: string | null }
export interface TopicTally { total: number; correct: number; wrong: number }

// submit-student-exam ile aynı konu anahtarı
export const topicKey = (topicName: string | null | undefined): string =>
  (topicName || 'LGS Matematik').replace(/[^a-zA-Z0-9_À-ſ]/g, '_').toLowerCase();

export function tallyByTopic(answers: AnswerRow[]): Record<string, TopicTally> {
  const out: Record<string, TopicTally> = {};
  for (const a of answers) {
    const k = topicKey(a.topicName);
    const t = out[k] || (out[k] = { total: 0, correct: 0, wrong: 0 });
    t.total++;
    if (a.isCorrect === 1) t.correct++;
    else if (a.isCorrect === 0) t.wrong++;
  }
  return out;
}

export interface TopicRowState { solved: number; correct: number; wrong: number }

// Konu satırından bu denemenin katkısını çıkarır. Geriye kalan çözülmüş soru yoksa satır silinmelidir (null).
export function reverseTopicRow(cur: TopicRowState, sub: TopicTally): (TopicRowState & { mastery: number }) | null {
  const solved = Math.max(0, cur.solved - sub.total);
  const correct = Math.max(0, cur.correct - sub.correct);
  const wrong = Math.max(0, cur.wrong - sub.wrong);
  if (solved === 0) return null;
  return { solved, correct, wrong, mastery: Math.round((Math.min(correct, solved) / solved) * 100) };
}

// ---------- Önizleme ----------

export interface ResultPreview {
  exists: boolean;
  title: string | null;
  correctCount: number | null;
  wrongCount: number | null;
  blankCount: number | null;
  netScore: number | null;
  completedAt: string | null;
  answerCount: number;
  wrongPoolCount: number;      // yanlış havuzuna eklenmiş soru sayısı
  retakeCount: number;         // bu denemeden hazırlanmış tekrar denemeleri (silinmez)
  assignedBy: string | null;   // 'system' = atama, sonuç kaydedilirken otomatik oluşmuş
}

export function previewStudentResult(db: Database, examId: string, studentId: string): ResultPreview {
  const res = rows<{ id: string; correct_count: number; wrong_count: number; blank_count: number; net_score: number; completed_at: string | null }>(
    db, 'SELECT id, correct_count, wrong_count, blank_count, net_score, completed_at FROM exam_results WHERE exam_id = ? AND student_id = ? ORDER BY completed_at DESC LIMIT 1', [examId, studentId])[0];
  const sess = rows<{ submitted_at: string | null; pending_answers: string | null }>(
    db, 'SELECT submitted_at, pending_answers FROM exam_sessions WHERE exam_id = ? AND student_id = ? LIMIT 1', [examId, studentId])[0];
  // Anahtarsız teslim edilmiş (henüz puanlanmamış) cevaplar da bir "sonuç"tur
  const hasPending = Boolean(sess?.submitted_at && sess?.pending_answers);
  const titleRow = rows<{ title: string }>(db, 'SELECT COALESCE((SELECT title FROM pdf_documents WHERE id = ?), (SELECT title FROM exams WHERE id = ?)) AS title', [examId, examId])[0];
  const assign = rows<{ assigned_by: string }>(db, 'SELECT assigned_by FROM exam_assignments WHERE exam_id = ? AND student_id = ? LIMIT 1', [examId, studentId])[0];

  let answerCount = 0, wrongPoolCount = 0, retakeCount = 0;
  if (res) {
    answerCount = Number(rows<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM exam_answers WHERE exam_result_id = ?', [res.id])[0]?.n) || 0;
    wrongPoolCount = Number(rows<{ n: number }>(db, "SELECT COUNT(*) AS n FROM questions WHERE student_id = ? AND id LIKE ? ESCAPE '\\'",
      [studentId, `wrong\\_${studentId.replace(/[\\%_]/g, c => '\\' + c)}\\_${examId.replace(/[\\%_]/g, c => '\\' + c)}\\_q%`])[0]?.n) || 0;
  }
  try {
    retakeCount = Number(rows<{ n: number }>(db,
      `SELECT COUNT(DISTINCT r.id) AS n FROM retake_items i JOIN retake_exams r ON r.id = i.retake_id
       WHERE r.student_id = ? AND i.source_pdf_id = ?`, [studentId, examId])[0]?.n) || 0;
  } catch { retakeCount = 0; }

  return {
    exists: Boolean(res) || hasPending,
    title: titleRow?.title || null,
    correctCount: res ? Number(res.correct_count) : null,
    wrongCount: res ? Number(res.wrong_count) : null,
    blankCount: res ? Number(res.blank_count) : null,
    netScore: res ? Number(res.net_score) : null,
    completedAt: res?.completed_at || sess?.submitted_at || null,
    answerCount, wrongPoolCount, retakeCount,
    assignedBy: assign?.assigned_by || null,
  };
}

// ---------- Silme ----------

export interface DeleteSummary {
  results: number; answers: number; wrongPoolQuestions: number; mistakeAnalyses: number; evaluations: number;
  topicRowsUpdated: number; topicRowsRemoved: number; assignment: 'reset' | 'removed' | 'none';
}

export function deleteStudentResult(db: Database, examId: string, studentId: string, performedBy: string): DeleteSummary {
  const resultIds = rows<{ id: string }>(db, 'SELECT id FROM exam_results WHERE exam_id = ? AND student_id = ?', [examId, studentId]).map(r => r.id);
  const sessionIds = rows<{ id: string }>(db, 'SELECT id FROM exam_sessions WHERE exam_id = ? AND student_id = ?', [examId, studentId]).map(r => r.id);

  // 1) Silinecek cevaplar (konu ve yanlış havuzu hesabı için önce okunur)
  const marks = (n: number) => Array(n).fill('?').join(',');
  const answers: AnswerRow[] = resultIds.length === 0 ? [] : rows<{ question_no: number; is_correct: number | null; student_answer: string | null; topic_name: string | null }>(
    db, `SELECT question_no, is_correct, student_answer, topic_name FROM exam_answers WHERE exam_result_id IN (${marks(resultIds.length)})`, resultIds
  ).map(r => ({ questionNo: Number(r.question_no), isCorrect: r.is_correct === null ? null : Number(r.is_correct), studentAnswer: r.student_answer, topicName: r.topic_name }));

  // 2) Yanlış havuzu: kimlikler tam olarak bilinir (joker karakterli LIKE kullanılmaz)
  const nos = [...new Set(answers.map(a => a.questionNo))];
  const questionIds = nos.map(n => `wrong_${studentId}_${examId}_q${n}`);
  let wrongPool = 0;
  if (questionIds.length) {
    wrongPool = Number(rows<{ n: number }>(db, `SELECT COUNT(*) AS n FROM questions WHERE student_id = ? AND id IN (${marks(questionIds.length)})`, [studentId, ...questionIds])[0]?.n) || 0;
    tryRun(db, `DELETE FROM question_attempts WHERE question_id IN (${marks(questionIds.length)})`, questionIds);
    tryRun(db, `DELETE FROM review_schedules WHERE question_id IN (${marks(questionIds.length)})`, questionIds);
    tryRun(db, `DELETE FROM questions WHERE student_id = ? AND id IN (${marks(questionIds.length)})`, [studentId, ...questionIds]);
  }

  // 3) Analiz ve değerlendirme kayıtları
  const mistakeAnalyses = Number(rows<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM smart_mistake_analyses WHERE student_id = ? AND exam_id = ?', [studentId, examId])[0]?.n) || 0;
  tryRun(db, 'DELETE FROM smart_mistake_analyses WHERE student_id = ? AND exam_id = ?', [studentId, examId]);
  const evaluations = Number(rows<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM post_exam_evaluations WHERE student_id = ? AND exam_id = ?', [studentId, examId])[0]?.n) || 0;
  tryRun(db, 'DELETE FROM post_exam_evaluations WHERE student_id = ? AND exam_id = ?', [studentId, examId]);

  // 4) Konu başarı istatistiğinden bu denemenin katkısını çıkar
  let topicRowsUpdated = 0, topicRowsRemoved = 0;
  for (const [key, tally] of Object.entries(tallyByTopic(answers))) {
    const perfId = `perf_${studentId}_${key}`;
    const cur = rows<{ solved_count: number; correct_count: number; wrong_count: number }>(
      db, 'SELECT solved_count, correct_count, wrong_count FROM student_topic_performance WHERE id = ?', [perfId])[0];
    if (!cur) continue;
    const next = reverseTopicRow({ solved: Number(cur.solved_count) || 0, correct: Number(cur.correct_count) || 0, wrong: Number(cur.wrong_count) || 0 }, tally);
    if (!next) { tryRun(db, 'DELETE FROM student_topic_performance WHERE id = ?', [perfId]); topicRowsRemoved++; }
    else {
      tryRun(db, 'UPDATE student_topic_performance SET solved_count = ?, correct_count = ?, wrong_count = ?, mastery_score = ? WHERE id = ?',
        [next.solved, next.correct, next.wrong, next.mastery, perfId]);
      topicRowsUpdated++;
    }
  }

  // 5) Cevaplar ve sonuç
  if (resultIds.length) tryRun(db, `DELETE FROM exam_answers WHERE exam_result_id IN (${marks(resultIds.length)})`, resultIds);
  if (sessionIds.length) tryRun(db, `DELETE FROM exam_answers WHERE session_id IN (${marks(sessionIds.length)})`, sessionIds);
  tryRun(db, 'DELETE FROM exam_results WHERE exam_id = ? AND student_id = ?', [examId, studentId]);

  // 6) Atama ve oturum: öğretmenin atadığı deneme yeniden çözülebilir hâle gelir; sonuç kaydedilirken
  //    otomatik oluşan ("system") atama ve oturum tamamen kaldırılır.
  const assign = rows<{ assigned_by: string; due_at: string | null }>(db, 'SELECT assigned_by, due_at FROM exam_assignments WHERE exam_id = ? AND student_id = ? LIMIT 1', [examId, studentId])[0];
  let assignment: DeleteSummary['assignment'] = 'none';
  if (assign && assign.assigned_by !== 'system') {
    tryRun(db, "UPDATE exam_assignments SET status = 'assigned' WHERE exam_id = ? AND student_id = ?", [examId, studentId]);
    if (sessionIds.length) {
      tryRun(db, 'UPDATE exam_sessions SET started_at = NULL, submitted_at = NULL, current_q = 1, deadline = ? WHERE exam_id = ? AND student_id = ?', [assign.due_at || NO_DEADLINE, examId, studentId]);
      tryRun(db, 'UPDATE exam_sessions SET pending_answers = NULL, pending_duration = NULL, progress_json = NULL, progress_count = 0, transferred_at = NULL WHERE exam_id = ? AND student_id = ?', [examId, studentId]);
    }
    assignment = 'reset';
  } else {
    if (assign) { tryRun(db, 'DELETE FROM exam_assignments WHERE exam_id = ? AND student_id = ?', [examId, studentId]); assignment = 'removed'; }
    tryRun(db, 'DELETE FROM exam_sessions WHERE exam_id = ? AND student_id = ?', [examId, studentId]);
  }

  // 7) "Öğretmen girdi" işareti kalmasın (sonraki öğrenci sonucu yanlışlıkla geçici sayılmasın) ve denetim kaydı
  clearTeacherEntry(db, examId, studentId);
  tryRun(db, 'INSERT INTO exam_events (id, exam_id, student_id, performed_by, event_type, details) VALUES (?, ?, ?, ?, ?, ?)',
    [globalThis.crypto.randomUUID(), examId, studentId, performedBy, 'result_deleted', JSON.stringify({ results: resultIds.length, answers: answers.length, wrongPool })]);

  return { results: resultIds.length, answers: answers.length, wrongPoolQuestions: wrongPool, mistakeAnalyses, evaluations, topicRowsUpdated, topicRowsRemoved, assignment };
}
