import React, { useEffect, useMemo, useState } from 'react';
import { Routes, Route, useNavigate } from 'react-router-dom';
import MenuPage from './pages/MenuPage';
import ComandaPage from './pages/ComandaPage';
import CartDrawer from './components/CartDrawer';
import IdentModal from './components/IdentModal';
import BottomNav from './components/BottomNav';
import { CartProvider, useCart } from './lib/CartContext';
import { MenuProvider, useMenu } from './lib/MenuContext';
import { FavoritesProvider } from './lib/FavoritesContext';
import WelcomeScreen from './components/WelcomeScreen';
import PaymentStatusModal from './components/PaymentStatusModal';
import { isPaymentRequired, type PaymentRequired, type PaymentStatus } from './lib/types';
import { getPendingPayment, savePendingPayment, clearPendingPayment, openCheckout, type PendingPayment } from './lib/pendingPayment';
import { getSession, setSession, clearSession, isComandaOpen } from './lib/session';
import { mesaApi, pedidosApi } from './lib/api';
import { computeServiceFee, type ServiceFeeView } from './lib/serviceFee';
import { getQrTable, isQrTableUsable, isQrTableExpired, updateQrTable, QrTable } from './lib/qrTable';

const WELCOME_KEY = 'bdg_welcome_seen';

function Shell() {
  const navigate = useNavigate();
  const cart = useCart();
  const [identModalOpen, setIdentModalOpen] = useState(false);
  const menu = useMenu();
  const [welcomeSeen, setWelcomeSeen] = useState(() => {
    try {
      // ?boasvindas na URL força a tela de novo (útil para conferir a configuração do admin)
      const params = new URLSearchParams(window.location.search);
      if (params.has('boasvindas')) {
        sessionStorage.removeItem(WELCOME_KEY);
        params.delete('boasvindas');
        const rest = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : ''));
        return false;
      }
      return sessionStorage.getItem(WELCOME_KEY) === '1';
    } catch { return true; }
  });

  const session = getSession();
  const [qrTable, setQrTable] = useState<QrTable | null>(getQrTable);
  // Força re-render quando a sessão (localStorage) é descartada
  const [, setSessionVersion] = useState(0);
  const dropSession = () => { clearSession(); setSessionVersion((v) => v + 1); };

  // Comanda salva no aparelho já fechada/cancelada (ex.: visita de outro dia) ou inexistente:
  // esquece, senão "Enviar para minha comanda" tenta usar uma comanda que não aceita itens.
  useEffect(() => {
    if (!session) return;
    pedidosApi.get(session.token)
      .then((c) => { if (!isComandaOpen(c.status)) dropSession(); })
      .catch((err) => { if (err?.response?.status === 404) dropSession(); });
  }, [session?.token]);

  // QR lido: troca pelo código de acesso temporário gerado no backend (o código do QR
  // não fica guardado). Falha de rede mantém o pendente para tentar de novo ao reabrir.
  useEffect(() => {
    const qr = qrTable?.pendingQr;
    if (!qr) return;
    mesaApi.createAccess(qr)
      .then(({ code, label, expiresAt, digitalPayment, serviceFeePercent }) =>
        setQrTable(updateQrTable({
          pendingQr: undefined, code, label, expiresAt, invalid: false,
          digitalPayment: !!digitalPayment,
          serviceFeePercent: digitalPayment && serviceFeePercent ? serviceFeePercent : null,
        })))
      .catch((err) => {
        if (err?.response?.status === 404) setQrTable(updateQrTable({ pendingQr: undefined, invalid: true }));
      });
  }, [qrTable?.pendingQr]);

  // Vence enquanto a página está aberta: reavalia a cada minuto (mostra "escaneie de novo")
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!qrTable?.expiresAt) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, [qrTable?.expiresAt]);

  // Taxa de serviço sugerida (só mesa com pagamento digital e taxa ligada no admin).
  // Vem marcada; o cliente pode desmarcar no carrinho. Só é cobrada se ele a viu marcada.
  const [serviceFeeChecked, setServiceFeeChecked] = useState(true);
  // % vem do cardápio (atualiza sozinho); o gravado na leitura do QR é só reserva enquanto o cardápio carrega
  const menuFeePercent = menu.settings.serviceFeePercent !== undefined ? menu.settings.serviceFeePercent : qrTable?.serviceFeePercent;
  const feePercent = qrTable?.digitalPayment && menuFeePercent ? menuFeePercent : null;
  const serviceFee: ServiceFeeView | undefined = feePercent
    ? {
        percent: feePercent,
        amount: computeServiceFee(cart.items, menu.items, feePercent),
        checked: serviceFeeChecked,
        onToggle: setServiceFeeChecked,
      }
    : undefined;
  /** O que vai no pedido: ausente quando a taxa não foi exibida (o restaurante não cobra). */
  const serviceFeeChoice = serviceFee ? serviceFee.checked : undefined;
  const orderTotal = cart.total + (serviceFee?.checked ? serviceFee.amount : 0);

  // Pagamento digital em andamento (voltou do checkout, ou reabriu o app no meio do pagamento)
  const [pendingPayment, setPendingPayment] = useState<PendingPayment | null>(getPendingPayment);

  /** Mesa com pagamento digital: guarda o pagamento e vai para o checkout do provedor (Stripe). */
  function goToCheckout(p: PaymentRequired, kind: 'NEW' | 'ADD', customerName: string, tableLabel: string) {
    savePendingPayment({ id: p.paymentId, kind, customerName, tableLabel });
    // O carrinho fica salvo: só é limpo quando o pagamento for aprovado
    openCheckout(p.checkoutUrl);
  }

  function handlePaymentPaid(st: PaymentStatus) {
    if (!st.comandaToken) return;
    const prev = getSession();
    const p = pendingPayment;
    setSession({
      token: st.comandaToken,
      customerName: p?.customerName || prev?.customerName || '',
      tableNumber: p?.tableLabel || prev?.tableNumber || qrTable?.label || '',
    });
    setSessionVersion((v) => v + 1);
    cart.clear();
  }

  async function handleConfirmOrder(customerName: string) {
    if (!isQrTableUsable(qrTable)) {
      throw new Error(isQrTableExpired(qrTable)
        ? 'Seu acesso à mesa expirou. Escaneie o QR Code da mesa novamente.'
        : 'Escaneie o QR Code da sua mesa para fazer o pedido.');
    }
    const payload = cart.items.map((c) => ({
      menuItemId: c.menuItemId,
      quantity: c.quantity,
      notes: c.notes,
      selectedOptionIds: c.selectedOptionIds,
    }));
    let result;
    try {
      result = await pedidosApi.create({ customerName, tableToken: qrTable.code, tableId: qrTable.tableId, items: payload, serviceFee: serviceFeeChoice });
    } catch (err: any) {
      const msg: string | undefined = err?.response?.data?.message;
      // Venceu no servidor (relógio do aparelho adiantado/atrasado): passa a pedir nova leitura do QR
      if (qrTable.code && msg?.includes('expirou')) setQrTable(updateQrTable({ expiresAt: new Date().toISOString() }));
      throw new Error(msg || 'Erro ao enviar pedido. Tente novamente.');
    }
    if (isPaymentRequired(result)) {
      goToCheckout(result, 'NEW', customerName, qrTable.label);
      // Mantém o modal em "enviando" até o navegador sair para o checkout
      await new Promise(() => undefined);
      return;
    }
    const comanda = result;
    setSession({ token: comanda.token, customerName, tableNumber: comanda.tableNumber ?? qrTable.label });
    cart.clear();
    setIdentModalOpen(false);
    cart.close();
    navigate('/comanda');
  }

  async function handleAddToExisting() {
    const s = getSession();
    if (!s) return;
    let result;
    try {
      result = await pedidosApi.addItems(s.token, cart.items, serviceFeeChoice);
    } catch (err: any) {
      const status = err?.response?.status;
      const msg: string = err?.response?.data?.message ?? '';
      // Comanda fechada no caixa enquanto o cliente montava o carrinho: abre um pedido novo
      // (pede nome/mesa) mantendo o carrinho, em vez de falhar sem explicação.
      if (status === 404 || /não está aberta/i.test(msg)) {
        dropSession();
        cart.close();
        setIdentModalOpen(true);
        return;
      }
      throw err;
    }
    if (isPaymentRequired(result)) {
      goToCheckout(result, 'ADD', s.customerName, s.tableNumber);
      await new Promise(() => undefined);
      return;
    }
    cart.clear();
    cart.close();
    navigate('/comanda');
  }

  // Uma vez por visita (aba). Não depende de pedido anterior: a sessão de comanda fica
  // salva no aparelho mesmo depois de fechada e esconderia a tela para sempre.
  const showWelcome = !welcomeSeen && !menu.loading;
  // Círculos da boas-vindas: destaques primeiro, depois o resto do cardápio
  const welcomeItems = useMemo(() => {
    const popular = new Set(menu.settings.popular?.menuItemIds ?? []);
    return [...menu.items].sort((a, b) => Number(popular.has(b.id)) - Number(popular.has(a.id)));
  }, [menu.items, menu.settings.popular]);

  return (
    <>
      <Routes>
        <Route path="/" element={<MenuPage />} />
        <Route path="/favoritos" element={menu.settings.favorites ? <MenuPage view="favorites" /> : <MenuPage />} />
        <Route path="/comanda" element={<ComandaPage />} />
      </Routes>

      <BottomNav hasSession={!!session} showFavorites={menu.settings.favorites} />

      <CartDrawer
        onOrder={() => {
          cart.close();
          setIdentModalOpen(true);
        }}
        onAddToExisting={handleAddToExisting}
        payFirst={!!qrTable?.digitalPayment}
        serviceFee={serviceFee}
      />

      {/* Boas-vindas: uma vez por visita (sessionStorage) */}
      {showWelcome && menu.settings.welcome && (
        <WelcomeScreen
          {...menu.settings.welcome}
          items={welcomeItems}
          onStart={() => {
            try { sessionStorage.setItem(WELCOME_KEY, '1'); } catch { /* armazenamento indisponível */ }
            setWelcomeSeen(true);
          }}
        />
      )}

      {pendingPayment && (
        <PaymentStatusModal
          pending={pendingPayment}
          onPaid={handlePaymentPaid}
          onSettled={clearPendingPayment}
          onRetry={() => { setPendingPayment(null); cart.open(); }}
          onClose={() => setPendingPayment(null)}
          onViewComanda={() => { setPendingPayment(null); navigate('/comanda'); }}
        />
      )}

      <IdentModal
        open={identModalOpen}
        onClose={() => {
          setIdentModalOpen(false);
          cart.open();
        }}
        onConfirm={handleConfirmOrder}
        qrTable={qrTable}
        itemCount={cart.count}
        total={orderTotal}
        serviceFeeIncluded={serviceFee?.checked && serviceFee.amount > 0 ? serviceFee.amount : 0}
        payFirst={!!qrTable?.digitalPayment}
      />
    </>
  );
}

export default function App() {
  return (
    <MenuProvider>
      <FavoritesProvider>
        <CartProvider>
          <Shell />
        </CartProvider>
      </FavoritesProvider>
    </MenuProvider>
  );
}
