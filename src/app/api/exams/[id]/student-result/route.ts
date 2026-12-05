import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb, commitDb } from '@/lib/db/database';
import { deleteStudentResult, previewStudentResult } from '@/lib/examResultDelete';

export const dynamic = 'force-dynamic';

async function teacherOnly() {
  const session = await getSession();
  if (!session || session.role !== 'teacher') {
    return { session: null, denied: NextResponse.json({ success: false, error: 'Bu işlem yalnızca öğretmene açıktır.' }, { status: 403 }) };
  }
  return { session, denied: null };
}

// GET ?studentId=: silinecek sonucun özeti (onay penceresi için); hiçbir şey değiştirmez.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { denied } = await teacherOnly();
  if (denied) return denied;
  const { id: examId } = await ctx.params;
  const studentId = new URL(req.url).searchParams.get('studentId') || '';
  if (!studentId) return NextResponse.json({ success: false, error: 'Öğrenci belirtilmedi.' }, { status: 400 });
  const db = await getDb();
  return NextResponse.json({ success: true, preview: previewStudentResult(db, examId, studentId) });
}

// DELETE ?studentId=: öğrencinin bu denemedeki kayıtlı sonucunu geri alır (cevaplar, yanlış havuzu, analizler,
// konu istatistiği katkısı); öğretmenin atadığı deneme öğrenciye yeniden çözülebilir hâle gelir. Geri alınamaz.
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { session, denied } = await teacherOnly();
  if (denied || !session) return denied!;
  const { id: examId } = await ctx.params;
  const studentId = new URL(req.url).searchParams.get('studentId') || '';
  if (!studentId) return NextResponse.json({ success: false, error: 'Öğrenci belirtilmedi.' }, { status: 400 });
  const db = await getDb();
  const preview = previewStudentResult(db, examId, studentId);
  if (!preview.exists) {
    return NextResponse.json({ success: false, error: 'Bu öğrencinin bu denemede kayıtlı bir sonucu yok.' }, { status: 404 });
  }
  const summary = deleteStudentResult(db, examId, studentId, session.userId);
  await commitDb();
  return NextResponse.json({ success: true, summary });
}
