import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb, commitDb } from '@/lib/db/database';
import { loadPdfAnswerSheet } from '@/lib/pdfExtraction/answerSheetDb';
import { loadSolutions, saveSolutions, loadTopicNames, type SolutionRow } from '@/lib/pdfSolutions';
import { aiDraftAvailable } from '@/lib/ai/solutionDrafter';

export const dynamic = 'force-dynamic';

async function requireTeacher() {
  const session = await getSession();
  if (!session || session.role !== 'teacher') {
    return NextResponse.json({ success: false, error: 'Bu işlem için öğretmen girişi gerekli.' }, { status: 403 });
  }
  return null;
}

// GET: denemenin soru sayısı, cevap anahtarı (öğretmen görür), kayıtlı çözümler ve varsa PDF'ten çıkarılmış soru metinleri.
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireTeacher();
  if (denied) return denied;
  const { id } = await ctx.params;
  const db = await getDb();
  const sheet = loadPdfAnswerSheet(db, id);
  if (!sheet.found) {
    return NextResponse.json({ success: false, error: 'PDF sunucuda bulunamadı.' }, { status: 404 });
  }
  const solutions = loadSolutions(db, id);
  const extracted: Record<number, { text: string; topicName: string | null }> = {};
  for (const [no, q] of Object.entries(sheet.questions)) {
    extracted[Number(no)] = { text: q.text, topicName: q.topicName };
  }
  return NextResponse.json({
    success: true,
    title: sheet.title,
    questionCount: sheet.questionCount,
    letters: sheet.letters,
    key: sheet.key,
    keySource: sheet.keySource,
    solutions,
    extracted,
    topicNames: loadTopicNames(db),
    aiAvailable: aiDraftAvailable(),
  });
}

// PUT { rows: [{ questionNo, questionText, solutionText, topicName }] }: çözümleri yazar (boş satır siler).
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireTeacher();
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const rows = Array.isArray(body?.rows) ? (body.rows as SolutionRow[]) : null;
  if (!rows) {
    return NextResponse.json({ success: false, error: 'Geçersiz istek: rows dizisi bekleniyor.' }, { status: 400 });
  }
  if (rows.length > 500) {
    return NextResponse.json({ success: false, error: 'Bir seferde en çok 500 satır kaydedilebilir.' }, { status: 400 });
  }
  const db = await getDb();
  const exists = db.exec('SELECT 1 FROM pdf_documents WHERE id = ? LIMIT 1', [id]);
  if (!exists.length || !exists[0].values.length) {
    return NextResponse.json({ success: false, error: 'PDF sunucuda bulunamadı.' }, { status: 404 });
  }
  const result = saveSolutions(db, id, rows);
  await commitDb();
  return NextResponse.json({ success: true, ...result, solutions: loadSolutions(db, id) });
}
