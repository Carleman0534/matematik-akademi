import { NextRequest, NextResponse } from 'next/server';
import { getDb, commitDb } from '@/lib/db/database';
import { getSession } from '@/lib/auth';
import type { SheetFallback } from '@/lib/pdfExtraction/answerSheetDb';
import { getPdfExamSessionState, startPdfExamSession } from '@/lib/pdfExamSession';
import { scoreAndStorePdfExam, storeUngradedSubmission } from '@/lib/pdfExamSubmit';
import { deleteStudentResult } from '@/lib/examResultDelete';
import { clearTeacherEntry } from '@/lib/teacherEntry';

export const dynamic = 'force-dynamic';

// PDF denemesini sunucuda cevap anahtarıyla puanlar ve sonucu mevcut gönderme akışıyla
// (öğretmen paneli, yanlış havuzu, konu başarısı) işler.
//
// Zaten teslim edilmiş bir sonuç varsa:
//  - öğrencinin KENDİ sonucuysa gönderim reddedilir (409): öğrenci kendi sonucunu değiştiremez;
//  - öğretmenin öğrenci adına girdiği (geçici) sonuçsa kaldırılır ve öğrencinin kendi cevapları kabul edilir.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Oturumunuz sona erdi; yeniden giriş yapın. Cevaplarınız cihazda saklı.' }, { status: 401 });
  }
  if (session.role !== 'student' || !session.studentId) {
    return NextResponse.json({ success: false, error: 'Bu hesapla sınav gönderilemez; öğrenci hesabıyla giriş yapın (öğretmen hesabı sınavı gönderemez).' }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const answers: Record<string, string> = body?.answers && typeof body.answers === 'object' ? body.answers : {};
  const fallback: SheetFallback | undefined = body?.fallback && typeof body.fallback === 'object' ? body.fallback : undefined;

  const db = await getDb();
  const state = getPdfExamSessionState(db, id, session.studentId);

  let replacedTeacherEntry = false;
  if (state.submittedAt) {
    if (!state.teacherEntered) {
      return NextResponse.json({ success: false, error: 'Bu denemeyi zaten tamamladınız; sonuçlarınızı inceleyebilirsiniz.' }, { status: 409 });
    }
    // Öğretmenin girdiği geçici sonucu tamamen kaldır (yanlış havuzu, analiz, konu istatistiği dahil) ve oturumu şimdi başlat:
    // öğrencinin kendi sonucu "hiç başlatılmamış" görünüp yine geçici sayılmasın.
    deleteStudentResult(db, id, session.studentId, `student:${session.studentId}`);
    startPdfExamSession(db, id, session.studentId);
    replacedTeacherEntry = true;
  } else if (!state.startedAt) {
    startPdfExamSession(db, id, session.studentId);
  }

  // Süre, sunucuda kaydedilen başlangıç anından hesaplanır (sayfa yenilense de doğru kalır).
  // Öğretmen girişi yerine geçerken başlangıç anı yeni olduğundan istemcinin ölçtüğü süre kullanılır.
  const startedMs = !replacedTeacherEntry && state.startedAt ? new Date(state.startedAt).getTime() : NaN;
  const durationSeconds = Number.isFinite(startedMs)
    ? Math.max(1, Math.round((Date.now() - startedMs) / 1000))
    : Math.max(1, Number(body?.durationSeconds) || 1);

  const out = await scoreAndStorePdfExam(req, db, {
    examId: id,
    studentId: session.studentId,
    answers,
    durationSeconds,
    fallback,
    startedAtIso: replacedTeacherEntry ? null : state.startedAt,
  });
  // Cevap anahtarı henüz yok: cevapları sakla, puanlama anahtar eklenince yapılır
  if (!out.ok && out.status === 422) {
    await storeUngradedSubmission(db, id, session.studentId, answers, durationSeconds);
    return NextResponse.json({ success: true, pendingGrade: true, durationSeconds, replacedTeacherEntry });
  }
  if (!out.ok) return NextResponse.json({ success: false, error: out.error }, { status: out.status });

  // Bu sonuç öğrencinin kendisine ait: bir "öğretmen girdi" işareti kalmışsa temizle
  clearTeacherEntry(db, id, session.studentId);
  await commitDb();

  return NextResponse.json({
    success: true,
    result: out.result,
    gradedCount: out.gradedCount,
    questionCount: out.questionCount,
    details: out.details,
    replacedTeacherEntry,
  });
}
