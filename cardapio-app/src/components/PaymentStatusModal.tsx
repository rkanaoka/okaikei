import React, { useCallback, useEffect, useRef, useState } from 'react';
import { pagamentosApi } from '../lib/api';
import type { PaymentStatus } from '../lib/types';
import { openCheckout, type PendingPayment } from '../lib/pendingPayment';
import { APP_MAX_WIDTH, C, FONT, RADIUS, SHADOW, formatPrice } from '../theme';

// Resultado do pagamento digital ao voltar do checkout (ou ao reabrir o app com um pagamento
// em aberto). O pedido só foi para a cozinha se o pagamento foi APROVADO — em qualquer outro
// desfecho o cliente é avisado de que o pedido NÃO foi enviado (o carrinho continua salvo).

const POLL_MS = 3000;
const MAX_POLLS = 20; // ~1 min; Pix/3DS às vezes demoram alguns segundos
const SLOW_POLL_MS = 8000; // depois disso segue consultando, mais devagar, enquanto a tela estiver aberta

type View =
  | { kind: 'checking' }
  | { kind: 'paid'; status: PaymentStatus }
  | { kind: 'failed'; message: string }
  | { kind: 'waiting'; status: PaymentStatus | null };

interface Props {
  pending: PendingPayment;
  /** Pagamento aprovado: o App grava a sessão da comanda e limpa o carrinho. */
  onPaid: (status: PaymentStatus) => void;
  /** Desfecho final (aprovado ou não): o registro local pode ser apagado. */
  onSettled: () => void;
  onRetry: () => void;
  onClose: () => void;
  onViewComanda: () => void;
}

export default function PaymentStatusModal({ pending, onPaid, onSettled, onRetry, onClose, onViewComanda }: Props) {
  const [view, setView] = useState<View>({ kind: 'checking' });
  const [verifying, setVerifying] = useState(false);
  const polls = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const settled = useRef(false);
  const busy = useRef(false);
  const alive = useRef(true);
  const last = useRef<PaymentStatus | null>(null);

  const finish = useCallback((st: PaymentStatus) => {
    if (settled.current) return;
    if (st.status === 'PAID') {
      settled.current = true;
      onPaid(st);
      onSettled();
      setView({ kind: 'paid', status: st });
    } else if (st.status !== 'PENDING') {
      settled.current = true;
      onSettled();
      setView({ kind: 'failed', message: st.message });
    }
  }, [onPaid, onSettled]);

  const poll = useCallback(async () => {
    if (busy.current || settled.current) return;
    busy.current = true;
    window.clearTimeout(timer.current);
    try {
      const st = await pagamentosApi.get(pending.id);
      if (st.status !== 'PENDING') return finish(st);
      last.current = st;
      polls.current += 1;
      // Só quem acabou de concluir o pagamento vê o "Confirmando…"; quem voltou de outro jeito
      // (botão voltar, reabriu o cardápio) já recebe as opções de continuar ou cancelar.
      if (!pending.returned || polls.current >= MAX_POLLS) setView({ kind: 'waiting', status: st });
    } catch (err: any) {
      if (err?.response?.status === 404) {
        settled.current = true;
        onSettled();
        setView({ kind: 'failed', message: 'Não encontramos este pagamento. Seu pedido NÃO foi enviado para a cozinha.' });
        return;
      }
      polls.current += 1;
      if (polls.current >= MAX_POLLS) setView({ kind: 'waiting', status: last.current });
    } finally {
      busy.current = false;
    }
    window.clearTimeout(timer.current);
    if (alive.current && !settled.current) timer.current = window.setTimeout(poll, polls.current < MAX_POLLS ? POLL_MS : SLOW_POLL_MS);
  }, [pending.id, pending.returned, finish, onSettled]);

  useEffect(() => {
    alive.current = true;
    (async () => {
      if (pending.canceled) {
        // Voltou do checkout sem pagar: encerra o checkout (se entrou pagamento antes, segue aprovado)
        try {
          const st = await pagamentosApi.cancel(pending.id);
          if (!alive.current) return;
          if (st.status !== 'PENDING') return finish(st);
        } catch { /* cai na consulta normal */ }
      }
      if (alive.current) poll();
    })();
    return () => { alive.current = false; window.clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.id]);

  // O iOS pausa os temporizadores com o Safari em segundo plano (cliente no app do banco):
  // consulta assim que a aba volta ou a internet reconecta.
  useEffect(() => {
    const now = () => { if (document.visibilityState === 'visible') poll(); };
    document.addEventListener('visibilitychange', now);
    window.addEventListener('online', now);
    return () => { document.removeEventListener('visibilitychange', now); window.removeEventListener('online', now); };
  }, [poll]);

  async function cancelPayment() {
    setView({ kind: 'checking' });
    try {
      const st = await pagamentosApi.cancel(pending.id);
      if (st.status === 'PENDING') setView({ kind: 'waiting', status: st });
      else finish(st);
    } catch {
      setView({ kind: 'waiting', status: last.current });
    }
  }

  async function checkAgain() {
    setVerifying(true);
    await poll();
    setVerifying(false);
  }

  const card: React.CSSProperties = {
    background: C.surface, borderRadius: 26, width: '100%', maxWidth: APP_MAX_WIDTH - 32,
    padding: '28px 22px 20px', textAlign: 'center', boxShadow: SHADOW.card, animation: 'bdg-slide-up 0.22s ease-out',
  };
  const primaryBtn: React.CSSProperties = {
    width: '100%', height: 52, border: 'none', borderRadius: RADIUS.pill, background: C.primary, color: '#fff',
    boxShadow: SHADOW.button, fontFamily: FONT, fontSize: 15, fontWeight: 600, cursor: 'pointer', marginTop: 18,
  };
  const ghostBtn: React.CSSProperties = {
    width: '100%', marginTop: 8, padding: '10px 0', border: 'none', background: 'none',
    fontFamily: FONT, fontSize: 14, color: C.textMuted, cursor: 'pointer',
  };
  const badge = (bg: string, color: string, glyph: string) => (
    <div aria-hidden="true" style={{
      width: 64, height: 64, borderRadius: '50%', background: bg, color, margin: '0 auto 14px',
      display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontWeight: 700,
    }}>{glyph}</div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-title"
      aria-live="polite"
      style={{
        position: 'fixed', inset: 0, background: 'rgba(31,31,31,0.45)', zIndex: 260,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: FONT,
        animation: 'bdg-fade 0.18s ease-out',
      }}
    >
      <div style={card}>
        {view.kind === 'checking' && (
          <>
            <div aria-hidden="true" style={{
              width: 48, height: 48, margin: '4px auto 16px', borderRadius: '50%',
              border: `4px solid ${C.primarySoft}`, borderTopColor: C.primary, animation: 'bdg-spin 0.9s linear infinite',
            }} />
            <h2 id="payment-title" style={{ margin: 0, fontSize: 19, fontWeight: 600, color: C.text }}>Confirmando pagamento…</h2>
            <p style={{ margin: '8px 0 0', fontSize: 14, color: C.textMuted, lineHeight: 1.5 }}>
              Seu pedido vai para a cozinha assim que o pagamento for aprovado. Não feche esta tela.
            </p>
          </>
        )}

        {view.kind === 'paid' && (
          <>
            {badge('#E5F6EC', C.success, '✓')}
            <h2 id="payment-title" style={{ margin: 0, fontSize: 20, fontWeight: 600, color: C.text }}>Pagamento aprovado!</h2>
            <p style={{ margin: '8px 0 0', fontSize: 14, color: C.textMuted, lineHeight: 1.5 }}>
              {formatPrice(view.status.amount)} pagos{view.status.serviceFee ? ` (inclui ${formatPrice(view.status.serviceFee)} de taxa de serviço)` : ''}. Seu pedido foi enviado para a cozinha. 🍜
            </p>
            <button type="button" style={primaryBtn} onClick={onViewComanda}>Acompanhar meu pedido</button>
          </>
        )}

        {view.kind === 'failed' && (
          <>
            {badge('#FDECEC', C.danger, '✕')}
            <h2 id="payment-title" style={{ margin: 0, fontSize: 20, fontWeight: 600, color: C.text }}>Pedido não enviado</h2>
            <p style={{ margin: '8px 0 0', fontSize: 14, color: C.textMuted, lineHeight: 1.5 }}>{view.message}</p>
            <p style={{ margin: '10px 0 0', fontSize: 13, color: C.textMuted }}>
              Seus itens continuam no carrinho. Dúvidas sobre cobrança? Chame o atendente.
            </p>
            <button type="button" style={primaryBtn} onClick={onRetry}>Tentar novamente</button>
            <button type="button" style={ghostBtn} onClick={onClose}>Fechar</button>
          </>
        )}

        {view.kind === 'waiting' && (
          <>
            {badge('#FFF4E5', '#8A4B00', '…')}
            <h2 id="payment-title" style={{ margin: 0, fontSize: 19, fontWeight: 600, color: C.text }}>Pagamento ainda não confirmado</h2>
            <p style={{ margin: '8px 0 0', fontSize: 14, color: C.textMuted, lineHeight: 1.5 }}>
              Seu pedido <b>ainda não foi enviado</b> para a cozinha. Ele será enviado automaticamente quando o
              pagamento for aprovado. Se você não concluiu o pagamento, volte para a página de pagamento.
            </p>
            <button type="button" style={primaryBtn} onClick={checkAgain} disabled={verifying}>{verifying ? 'Verificando…' : 'Verificar novamente'}</button>
            {view.status?.checkoutUrl && (
              <button type="button" style={{ ...ghostBtn, color: C.primaryDark, fontWeight: 600 }}
                onClick={() => openCheckout(view.status!.checkoutUrl!)}>
                Voltar para o pagamento
              </button>
            )}
            <button type="button" style={ghostBtn} onClick={cancelPayment}>Cancelar pagamento</button>
            {!view.status && <button type="button" style={ghostBtn} onClick={onClose}>Voltar ao cardápio</button>}
          </>
        )}
      </div>
    </div>
  );
}
