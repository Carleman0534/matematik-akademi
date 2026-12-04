import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb, commitDb } from '@/lib/db/database';
import { submitRetake } from '@/lib/retake/retakeDb';

export const dynamic = 'force-dynamic';

// POST { answers: { "1": "A", ... }, durationSeconds }: öğrenci tekrar denemesini teslim eder; sunucu puanlar.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Oturumunuz sona erdi; yeniden giriş yapın. Cevaplarınız cihazda saklı.' }, { status: 401 });
  }
  if (session.role !== 'student' || !session.studentId) {
    return NextResponse.json({ success: false, error: 'Bu hesapla deneme gönderilemez; öğrenci hesabıyla giriş yapın.' }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const answers: Record<string, string> = body?.answers && typeof body.answers === 'object' ? body.answers : {};
  const db = await getDb();
  const out = submitRetake(db, id, session.studentId, answers, Number(body?.durationSeconds) || 1);
  if (!out.ok) return NextResponse.json({ success: false, error: out.error }, { status: out.status });
  await commitDb();
  return NextResponse.json({ success: true, retake: out.summary, items: out.items });
}
