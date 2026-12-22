// Sunucu açılırken bir kez çalışır (Next.js instrumentation).
//
// Render'ın ücretsiz sunucusu 15 dakika ziyaret almazsa uyur ve sonraki ilk açılış ~1 dakika sürer.
// Bunu önlemek için sunucu, kendi dış adresini 10 dakikada bir ziyaret eder. İstek Render'ın yönlendiricisinden
// geçtiği için "ziyaret" sayılır. Yalnızca Render'da çalışır (RENDER_EXTERNAL_URL'i Render kendisi tanımlar);
// yerelde ve başka barındırmalarda hiçbir şey yapmaz.
//
// .github/workflows/keep-alive.yml yedek olarak durur: sunucu bir sebeple uyursa onu yeniden uyandırır.

const INTERVAL_MS = 10 * 60 * 1000;
const FIRST_DELAY_MS = 60 * 1000;

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const base = process.env.RENDER_EXTERNAL_URL;
  if (!base) return;

  const g = globalThis as { __keepAliveStarted?: boolean };
  if (g.__keepAliveStarted) return;
  g.__keepAliveStarted = true;

  // Oturumsuz /api isteği veritabanına dokunmadan 401 döner: en hafif ziyaret. Yanıt kodu önemli değil.
  const url = `${base.replace(/\/+$/, '')}/api/ping`;
  const ping = async () => {
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      console.log(`[uyanik-tut] ${res.status}`);
    } catch (e) {
      console.warn(`[uyanik-tut] ulaşılamadı: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  setTimeout(() => { void ping(); }, FIRST_DELAY_MS);
  setInterval(() => { void ping(); }, INTERVAL_MS);
}
