'use client';
// Tarayıcının yerel confirm() kutusunun yerine sayfa içinde açılan onay penceresi.
//
// Neden: yerel kutu bazı gömülü tarayıcılarda hiç gösterilmez ve kendiliğinden "İptal" döner; telefonlarda da
// uzun metinleri kötü gösterir. Bu pencere her yerde aynı görünür ve Promise döner:
//   if (!(await confirmDialog('Silinsin mi?', { danger: true }))) return;
// React'e bağlı değildir (doğrudan DOM), bu yüzden herhangi bir olay işleyicisinden çağrılabilir.

export interface ConfirmOptions {
  title?: string;         // varsayılan: "Emin misiniz?"
  confirmLabel?: string;  // varsayılan: "Onayla"
  cancelLabel?: string;   // varsayılan: "Vazgeç"
  danger?: boolean;       // silme gibi geri alınamayan işlemler: onay düğmesi kırmızı, odak "Vazgeç"te başlar
}

let openCount = 0;

export function confirmDialog(message: string, opts: ConfirmOptions = {}): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    const id = `confirm-${Date.now()}-${++openCount}`;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4';
    overlay.dataset.confirmDialog = 'true';

    const box = document.createElement('div');
    box.className = 'bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[85vh] overflow-y-auto';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', `${id}-title`);
    box.setAttribute('aria-describedby', `${id}-text`);

    const title = document.createElement('h3');
    title.id = `${id}-title`;
    title.className = 'text-base font-bold text-slate-900 dark:text-white';
    title.textContent = opts.title || 'Emin misiniz?';

    const text = document.createElement('p');
    text.id = `${id}-text`;
    text.className = 'mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line';
    text.textContent = message; // textContent: mesajdaki hiçbir şey HTML olarak yorumlanmaz

    const actions = document.createElement('div');
    actions.className = 'mt-5 flex justify-end gap-2';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl';
    cancel.textContent = opts.cancelLabel || 'Vazgeç';
    cancel.dataset.confirmCancel = 'true';

    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = opts.danger
      ? 'px-5 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-xl shadow-sm'
      : 'px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm';
    ok.textContent = opts.confirmLabel || 'Onayla';
    ok.dataset.confirmOk = 'true';

    actions.append(cancel, ok);
    box.append(title, text, actions);
    overlay.append(box);

    let done = false;
    const close = (value: boolean) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      try { previouslyFocused?.focus?.(); } catch { /* odak geri verilemedi */ }
      resolve(value);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); return; }
      if (e.key === 'Tab') {
        // Odak pencerenin içinde kalsın (iki düğme arasında döner)
        e.preventDefault();
        (document.activeElement === ok ? cancel : ok).focus();
        return;
      }
      // Sayfadaki klavye kısayolları (ör. hızlı cevap girişi) pencere açıkken çalışmasın
      if (e.key !== 'Enter' && e.key !== ' ') e.stopPropagation();
    };

    cancel.addEventListener('click', () => close(false));
    ok.addEventListener('click', () => close(true));
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(false); });
    document.addEventListener('keydown', onKey, true);

    document.body.append(overlay);
    (opts.danger ? cancel : ok).focus();
  });
}
