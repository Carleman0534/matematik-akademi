import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb, commitDb } from '@/lib/db/database';
import { createRetake, listRetakes } from '@/lib/retake/retakeDb';

export const dynamic = 'force-dynamic';

// GET: öğrenci kendi tekrar denemelerini görür; öğretmen ?studentId= ile bir öğrencinin denemelerini görür.
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Oturum gerekli; yeniden giriş yapın.' }, { status: 401 });
  let studentId: string | null = null;
  if (session.role === 'student') studentId = session.studentId;
  else if (session.role === 'teacher') studentId = new URL(req.url).searchParams.get('studentId');
  if (!studentId) return NextResponse.json({ success: false, error: 'Öğrenci belirtilmedi.' }, { status: 400 });
  const db = await getDb();
  return NextResponse.json({ success: true, retakes: listRetakes(db, studentId) });
}

// POST { studentId, title, picks: [{ pdfId, questionNo }] }: öğretmen, öğrencinin yanlışlarından deneme oluşturur ve atar.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'teacher') {
    return NextResponse.json({ success: false, error: 'Bu işlem için öğretmen girişi gerekli.' }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const studentId = typeof body?.studentId === 'string' ? body.studentId : '';
  const title = typeof body?.title === 'string' ? body.title : '';
  const picksRaw: unknown[] = Array.isArray(body?.picks) ? body.picks : [];
  if (!studentId) return NextResponse.json({ success: false, error: 'Öğrenci belirtilmedi.' }, { status: 400 });
  const picks = picksRaw
    .map(p => p as { pdfId?: unknown; questionNo?: unknown })
    .filter(p => typeof p.pdfId === 'string' && Number.isInteger(Number(p.questionNo)))
    .map(p => ({ pdfId: String(p.pdfId), questionNo: Number(p.questionNo) }));

  const db = await getDb();
  const out = createRetake(db, { studentId, teacherId: session.userId, title, picks });
  if (!out.ok) return NextResponse.json({ success: false, error: out.error }, { status: out.status });
  await commitDb();
  return NextResponse.json({ success: true, id: out.id, count: out.count, skipped: out.skipped }, { status: 201 });
}
