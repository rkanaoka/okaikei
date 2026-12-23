// Pagamento digital em andamento neste aparelho. Guardado antes de ir para o checkout
// (Stripe) e lido na volta (?pagamento=<id>) — ou ao reabrir o app, se o cliente fechou
// a aba no meio. O carrinho continua salvo (lib/cart.ts) até o pagamento ser aprovado.
const KEY = 'bdg_pending_payment';
/** Depois disso o checkout já expirou (máx. 24h no Stripe); não insiste mais. */
const MAX_AGE_MS = 26 * 60 * 60 * 1000;

export interface PendingPayment {
  id: string;
  kind: 'NEW' | 'ADD';
  customerName: string;
  tableLabel: string;
  savedAt: number;
  /** Voltou pelo "voltar" do checkout (cancel_url). */
  canceled?: boolean;
  /** Voltou pelo redirecionamento de pagamento concluído (success_url). */
  returned?: boolean;
}

let leftForCheckout = false;

/** Sai do app para a página de pagamento. */
export function openCheckout(url: string): void {
  leftForCheckout = true;
  window.location.assign(url);
}

// Ao voltar pelo botão/gesto do Safari, o iPhone restaura a página como ela estava na saída
// (cache de "voltar"): o botão ficaria preso em "Abrindo pagamento…". Recarregar destrava.
window.addEventListener('pageshow', (e) => {
  if (e.persisted && leftForCheckout) window.location.reload();
});

export function savePendingPayment(p: Omit<PendingPayment, 'savedAt'>): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...p, savedAt: Date.now() })); } catch { /* indisponível */ }
}

export function getPendingPayment(): PendingPayment | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingPayment;
    if (!p?.id || Date.now() - p.savedAt > MAX_AGE_MS) { localStorage.removeItem(KEY); return null; }
    return p;
  } catch {
    return null;
  }
}

export function clearPendingPayment(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** Volta do checkout: ?pagamento=<id>[&cancelado=1]. Chamar ANTES do roteador montar. */
export function capturePaymentReturnFromUrl(): void {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('pagamento');
  if (!id) return;
  const canceled = params.get('cancelado') === '1';
  const current = getPendingPayment();
  if (current?.id === id) {
    savePendingPayment({ ...current, canceled, returned: !canceled });
  } else if (/^[0-9a-f-]{36}$/i.test(id)) {
    // Aparelho sem o registro (ex.: outro navegador abriu o retorno): ainda dá para consultar
    savePendingPayment({ id, kind: 'NEW', customerName: '', tableLabel: '', canceled, returned: !canceled });
  }
  params.delete('pagamento');
  params.delete('cancelado');
  const rest = params.toString();
  window.history.replaceState({}, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
}
