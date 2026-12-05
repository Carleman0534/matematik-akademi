import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb } from '@/lib/db/database';
import { loadPdfAnswerSheet } from '@/lib/pdfExtraction/answerSheetDb';
import { parseAnswerJson, type AnswerMap } from '@/lib/liveAnswers';
import { sqliteToIso } from '@/lib/pdfExamSession';
import { isTeacherEntered } from '@/lib/teacherEntry';

export const dynamic = 'force-dynamic';

// GET: öğretmen, bir deneme oturumunda öğrencinin işaretlediği şıkları görür (yalnızca okuma).
//  draft: sınav sürerken sunucuya kaydedilen taslak (öğrencinin sayfası en çok 3 dakikada bir kaydeder);
//  final: teslim edilmiş cevaplar (öğrencinin kendisi ya da öğretmen girişi).
// Cevap anahtarı öğretmene gösterilir; öğrenciye hiçbir zaman gönderilmez (bu uç nokta yalnızca öğretmene açıktır).
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== 'teacher') {
    return NextResponse.json({ success: false, error: 'Bu işlem yalnızca öğretmene açıktır.' }, { status: 403 });
  }
  const { id } = await ctx.params;
  const db = await getDb();

  const st = db.prepare(`
    SELECT es.id, es.exam_id, es.student_id, es.started_at, es.submitted_at, es.last_seen_at, es.progress_json, es.pending_answers,
           COALESCE(u.name, 'Öğrenci') AS student_name
    FROM exam_sessions es
    LEFT JOIN students stu ON stu.id = es.student_id
    LEFT JOIN users u ON u.id = stu.user_id
    WHERE es.id = ? LIMIT 1`);
  st.bind([id]);
  const row = st.step() ? (st.getAsObject() as {
    id: string; exam_id: string; student_id: string; started_at: string | null; submitted_at: string | null;
    last_seen_at: string | null; progress_json: string | null; pending_answers: string | null; student_name: string;
  }) : null;
  st.free();
  if (!row) return NextResponse.json({ success: false, error: 'Oturum bulunamadı.' }, { status: 404 });

  const sheet = loadPdfAnswerSheet(db, row.exam_id);

  // Taslak: teslimden sonra bile saklanmış olabilir (ör. öğretmen girişi öğrencinin taslağının üstüne yazılmışsa)
  const draftAnswers = parseAnswerJson(row.progress_json);
  const draft = Object.keys(draftAnswers).length ? { answers: draftAnswers, count: Object.keys(draftAnswers).length } : null;

  // Teslim edilen cevaplar
  let final: { source: 'result' | 'pending'; teacherEntered: boolean; answers: AnswerMap } | null = null;
  const res = db.prepare('SELECT id FROM exam_results WHERE exam_id = ? AND student_id = ? ORDER BY completed_at DESC LIMIT 1');
  res.bind([row.exam_id, row.student_id]);
  const resultId = res.step() ? String((res.getAsObject() as { id: string }).id) : null;
  res.free();
  if (resultId) {
    const answers: AnswerMap = {};
    const as = db.prepare('SELECT question_no, student_answer FROM exam_answers WHERE exam_result_id = ?');
    as.bind([resultId]);
    while (as.step()) {
      const r = as.getAsObject() as { question_no: number; student_answer: string | null };
      const a = (r.student_answer || '').trim().toUpperCase();
      if (/^[A-E]$/.test(a)) answers[Number(r.question_no)] = a;
    }
    as.free();
    final = { source: 'result', teacherEntered: isTeacherEntered(db, row.exam_id, row.student_id), answers };
  } else if (row.submitted_at && row.pending_answers) {
    final = { source: 'pending', teacherEntered: false, answers: parseAnswerJson(row.pending_answers) };
  }

  const totalFromAnswers = Math.max(0, ...Object.keys(draftAnswers).map(Number), ...Object.keys(final?.answers || {}).map(Number));
  return NextResponse.json({
    success: true,
    studentName: row.student_name,
    examTitle: sheet.found ? sheet.title : null,
    questionCount: sheet.questionCount || totalFromAnswers,
    letters: sheet.letters,
    key: sheet.key,                         // öğretmene gösterilir
    startedAt: sqliteToIso(row.started_at),
    submittedAt: sqliteToIso(row.submitted_at),
    lastSavedAt: sqliteToIso(row.last_seen_at),
    draft,
    final,
  });
}
