import 'server-only';
import { geminiKey } from '@/lib/pdfExtraction/geminiPage';
import { parseSolutionDrafts, type SolutionDraft } from './solutionDraftParse';

// Bir deneme sayfasının görselinden, sayfadaki her soru için öğretmenin düzelteceği çözüm taslağı üretir.
// Doğru şıklar cevap anahtarından verilir; model çözümü o şıkka götürmeli, çelişirse bunu belirtmelidir.

export const aiDraftAvailable = () => Boolean(geminiKey());

function buildPrompt(key: Record<number, string>, topics: string[], expectedNos: number[]): string {
  const keyLines = expectedNos.filter(n => key[n]).map(n => `${n}: ${key[n]}`).join(', ');
  return `Bu görsel bir LGS (8. sınıf) matematik denemesinin bir sayfasıdır. Sayfadaki HER soru için öğretmenin düzenleyeceği bir çözüm taslağı yaz.
Hedef okuyucu 8. sınıf öğrencisidir: kısa cümleler, her adımda ne yapıldığı ve neden yapıldığı açık olsun. Gerekirse madde madde (1), 2), 3)…) yaz.
Sorunun doğru şıkları cevap anahtarından alınmıştır${keyLines ? `: ${keyLines}` : ' (bu sayfa için anahtar yok)'}.
Çözüm anahtardaki şıkka ulaşmalı; kendi çözümün farklı bir şıkka çıkıyorsa yine de çözümü yaz ve "answer" alanına kendi bulduğun şıkkı koy.
Konu adını şu listeden seç (uymuyorsa en yakını):
${topics.map(t => `- ${t}`).join('\n')}

YALNIZCA şu JSON biçiminde yanıt ver:
{"questions":[{
  "no": soru numarası (tamsayı),
  "topic": "konu adı",
  "question_text": "sorunun 1-3 cümlelik özeti (şekil varsa şekildeki verileri de yaz)",
  "solution": "adım adım çözüm; son satır 'Cevap: X'",
  "answer": "A"/"B"/"C"/"D"
}]}`;
}

export async function draftSolutionsFromPage(
  imageBase64: string,
  opts: { mimeType?: string; key: Record<number, string>; topics: string[]; expectedNos: number[] }
): Promise<SolutionDraft[]> {
  const apiKey = geminiKey();
  if (!apiKey) throw new Error('Sunucuda GEMINI_API_KEY tanımlı değil.');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: opts.mimeType || 'image/jpeg', data: imageBase64 } }, { text: buildPrompt(opts.key, opts.topics, opts.expectedNos) }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Gemini yanıtı ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  const text: string | undefined = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini boş yanıt döndü.');
  return parseSolutionDrafts(text, opts.key);
}
