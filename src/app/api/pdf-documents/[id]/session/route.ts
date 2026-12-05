import { NextRequest, NextResponse } from 'next/server';
import { getDb, commitDb } from '@/lib/db/database';
import { getSession } from '@/lib/auth';
import { getPdfExamSessionState, startPdfExamSession, saveExamProgress } from '@/lib/pdfExamSession';
import { deleteStudentResult } from '@/lib/examResultDelete';

export const dynamic = 'force-dynamic';

// GET: öğrencinin bu PDF denemesindeki durumu (başlangıç, süre sınırı, bittiyse sonuç ve çözümler)
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Oturum gerekli.' }, { status: 401 });
  }
  // Öğrenci kendi durumunu görür. Öğretmen, "Öğrenci Gözüyle Aç" önizlemesi için ?studentId= ile
  // bir öğrencinin durumunu salt okunur görebilir (başlatma/gönderme yine yalnızca öğrenciye açık).
  let studentId: string | null = null;
  if (session.role === 'student') studentId = session.studentId;
  else if (session.role === 'teacher') studentId = new URL(req.url).searchParams.get('studentId');
  if (!studentId) {
    return NextResponse.json({ success: false, error: 'Bu bilgi yalnızca öğrenci hesabıyla (ya da öğretmen önizlemesiyle) görülür.' }, { status: 403 });
  }
  const { id } = await ctx.params;
  const db = await getDb();
  return NextResponse.json({ success: true, ...getPdfExamSessionState(db, id, studentId) });
}

// PUT: cevap taslağını kaydet (istemci en fazla birkaç dakikada bir çağırır)
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Oturum gerekli.' }, { status: 401 });
  }
  if (session.role !== 'student' || !session.studentId) {
    return NextResponse.json({ success: false, error: 'Yalnızca öğrenci hesabı.' }, { status: 403 });
  }
  const { id } = await ctx.params;
  let body: { answers?: Record<string, string> } = {};
  try { body = await req.json(); } catch {}
  const db = await getDb();
  const wrote = saveExamProgress(db, id, session.studentId, body.answers || {});
  if (wrote) await commitDb();
  return NextResponse.json({ success: true, saved: wrote });
}

// POST: denemeyi başlat (ilk açılışta başlangıç anı kaydedilir, sonraki açılışlarda değişmez).
// { action: 'restart' }: öğretmenin öğrenci adına girdiği sonucu kaldırıp öğrencinin denemeyi kendisinin çözmesini sağlar.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Oturum gerekli.' }, { status: 401 });
  }
  if (session.role !== 'student' || !session.studentId) {
    return NextResponse.json({ success: false, error: 'Denemeyi yalnızca öğrenci hesabı başlatabilir.' }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const db = await getDb();
  const before = getPdfExamSessionState(db, id, session.studentId);

  if (body?.action === 'restart') {
    // Yalnızca öğretmen girişi kaldırılabilir; öğrencinin kendi sonucu yeniden çözülerek değiştirilemez
    if (!before.submittedAt || !before.teacherEntered) {
      return NextResponse.json({ success: false, error: 'Yeniden çözmek için öğretmenin girdiği bir sonuç olmalı.' }, { status: 409 });
    }
    deleteStudentResult(db, id, session.studentId, `student:${session.studentId}`);
    startPdfExamSession(db, id, session.studentId);
    await commitDb();
    return NextResponse.json({ success: true, ...getPdfExamSessionState(db, id, session.studentId) });
  }

  if (!before.submittedAt && !before.startedAt) {
    startPdfExamSession(db, id, session.studentId);
    await commitDb();
  }
  return NextResponse.json({ success: true, ...getPdfExamSessionState(db, id, session.studentId) });
}
