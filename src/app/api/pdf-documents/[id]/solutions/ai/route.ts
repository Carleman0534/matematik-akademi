import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDb } from '@/lib/db/database';
import { loadPdfAnswerSheet } from '@/lib/pdfExtraction/answerSheetDb';
import { loadTopicNames } from '@/lib/pdfSolutions';
import { aiDraftAvailable, draftSolutionsFromPage } from '@/lib/ai/solutionDrafter';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// POST { image: base64 JPEG, pageNo }: sayfadaki sorular için yapay zekâ çözüm taslakları.
// Taslaklar veritabanına yazılmaz; öğretmen ekranda düzeltip kaydeder.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== 'teacher') {
    return NextResponse.json({ success: false, error: 'Bu işlem için öğretmen girişi gerekli.' }, { status: 403 });
  }
  if (!aiDraftAvailable()) {
    return NextResponse.json({ success: false, error: 'Sunucuda GEMINI_API_KEY tanımlı değil; yapay zekâ taslağı kapalı.' }, { status: 400 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const image = typeof body?.image === 'string' ? body.image.replace(/^data:[^,]+,/, '') : '';
  if (!image) return NextResponse.json({ success: false, error: 'Sayfa görseli eksik.' }, { status: 400 });
  if (image.length > 6 * 1024 * 1024) return NextResponse.json({ success: false, error: 'Sayfa görseli çok büyük.' }, { status: 413 });

  const db = await getDb();
  const sheet = loadPdfAnswerSheet(db, id);
  if (!sheet.found) return NextResponse.json({ success: false, error: 'PDF sunucuda bulunamadı.' }, { status: 404 });
  const expectedNos = Array.from({ length: sheet.questionCount }, (_, i) => i + 1);
  try {
    const drafts = await draftSolutionsFromPage(image, {
      mimeType: body?.mimeType || 'image/jpeg',
      key: sheet.key,
      topics: loadTopicNames(db),
      expectedNos,
    });
    return NextResponse.json({ success: true, drafts: drafts.filter(d => d.no <= sheet.questionCount) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[solutions/ai]', msg);
    return NextResponse.json({ success: false, error: msg }, { status: 502 });
  }
}
