import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb, commitDb } from '@/lib/db/database';
import { deleteRetake, getRetake, markRetakeStarted } from '@/lib/retake/retakeDb';

export const dynamic = 'force-dynamic';

// GET: öğrenci kendi denemesini açar (doğru şıklar teslimden önce gönderilmez); öğretmen hepsini görür.
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Oturum gerekli; yeniden giriş yapın.' }, { status: 401 });
  const { id } = await ctx.params;
  const db = await getDb();
  const isTeacher = session.role === 'teacher';
  const got = getRetake(db, id, isTeacher);
  if (!got) return NextResponse.json({ success: false, error: 'Tekrar denemesi bulunamadı.' }, { status: 404 });
  if (!isTeacher && got.summary.studentId !== session.studentId) {
    return NextResponse.json({ success: false, error: 'Tekrar denemesi bulunamadı.' }, { status: 404 });
  }
  if (!isTeacher && got.summary.status === 'assigned' && session.studentId) {
    markRetakeStarted(db, id, session.studentId);
    await commitDb();
  }
  return NextResponse.json({ success: true, retake: got.summary, items: got.items });
}

// DELETE: öğretmen bir tekrar denemesini siler.
export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== 'teacher') {
    return NextResponse.json({ success: false, error: 'Bu işlem için öğretmen girişi gerekli.' }, { status: 403 });
  }
  const { id } = await ctx.params;
  const db = await getDb();
  if (!deleteRetake(db, id)) return NextResponse.json({ success: false, error: 'Tekrar denemesi bulunamadı.' }, { status: 404 });
  await commitDb();
  return NextResponse.json({ success: true });
}
