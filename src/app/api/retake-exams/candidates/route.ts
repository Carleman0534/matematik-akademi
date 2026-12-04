import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb } from '@/lib/db/database';
import { listCandidates, listRetakes, studentDisplayName } from '@/lib/retake/retakeDb';

export const dynamic = 'force-dynamic';

// GET ?studentId=: öğrencinin yanlış ve boş soruları (tekrar denemesine aday), önceki tekrar denemeleri ve öğrenci adı.
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'teacher') {
    return NextResponse.json({ success: false, error: 'Bu işlem için öğretmen girişi gerekli.' }, { status: 403 });
  }
  const studentId = new URL(req.url).searchParams.get('studentId');
  if (!studentId) return NextResponse.json({ success: false, error: 'Öğrenci belirtilmedi.' }, { status: 400 });
  const db = await getDb();
  return NextResponse.json({
    success: true,
    studentName: studentDisplayName(db, studentId),
    candidates: listCandidates(db, studentId),
    retakes: listRetakes(db, studentId),
  });
}
