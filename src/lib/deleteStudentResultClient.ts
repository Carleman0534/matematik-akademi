'use client';
// Öğretmen panelinde "bu sonucu sil" akışı: önce özet gösterilip onay alınır, sonra silinir.
import { confirmDialog } from './confirmDialog';

export type DeleteResultOutcome = { status: 'deleted' } | { status: 'cancelled' } | { status: 'error'; error: string };

export async function confirmAndDeleteStudentResult(examId: string, studentId: string, studentName: string): Promise<DeleteResultOutcome> {
  const base = `/api/exams/${encodeURIComponent(examId)}/student-result?studentId=${encodeURIComponent(studentId)}`;
  try {
    const pre = await fetch(base, { cache: 'no-store' });
    const pd = await pre.json().catch(() => ({}));
    if (!pre.ok || !pd?.success) return { status: 'error', error: pd?.error || `Sonuç bilgisi alınamadı (${pre.status}).` };
    const p = pd.preview;
    if (!p.exists) return { status: 'error', error: 'Bu öğrencinin bu denemede kayıtlı bir sonucu yok.' };

    const score = p.correctCount === null ? 'Henüz puanlanmamış cevaplar var.' : `${p.correctCount} doğru, ${p.wrongCount} yanlış, ${p.blankCount} boş, ${p.netScore} net.`;
    const lines = [
      `${studentName || 'Öğrenci'} için "${p.title || 'Deneme'}" denemesindeki kayıtlı sonuç SİLİNECEK.`,
      score,
      '',
      'Silinecekler: işaretlenen cevaplar ve sonuç, yanlış havuzuna eklenen sorular' + (p.wrongPoolCount ? ` (${p.wrongPoolCount})` : '') + ', hata analizleri, değerlendirme raporu ve konu istatistiğine katkısı.',
      p.assignedBy === 'system'
        ? 'Bu deneme öğrenciye ayrıca atanmamış; atama kaydı da kalkacak.'
        : 'Deneme öğrenciye yeniden çözülebilir hâle gelecek.',
      'DİKKAT: Bu sonucu öğrencinin kendisi çözdüyse onun cevapları da kalıcı olarak silinir.',
    ];
    if (p.retakeCount > 0) lines.push(`Not: Bu denemeden hazırlanmış ${p.retakeCount} tekrar denemesi silinmez; gerekirse öğrencinin tekrar denemeleri sayfasından silin.`);
    lines.push('', 'Bu işlem geri alınamaz.');
    const approved = await confirmDialog(lines.join('\n'), { title: 'Sonuç silinsin mi?', confirmLabel: 'Evet, sil', danger: true });
    if (!approved) return { status: 'cancelled' };

    const res = await fetch(base, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d?.success) return { status: 'error', error: d?.error || `Silinemedi (${res.status}).` };
    return { status: 'deleted' };
  } catch {
    return { status: 'error', error: 'Ağ hatası oluştu.' };
  }
}
