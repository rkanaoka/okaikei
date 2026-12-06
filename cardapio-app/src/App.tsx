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
import { getSession, setSession, clearSession, isComandaOpen } from './lib/session';
import { mesaApi, pedidosApi } from './lib/api';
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
      .then(({ code, label, expiresAt }) => setQrTable(updateQrTable({ pendingQr: undefined, code, label, expiresAt, invalid: false })))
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
    let comanda;
    try {
      comanda = await pedidosApi.create({ customerName, tableToken: qrTable.code, tableId: qrTable.tableId, items: payload });
    } catch (err: any) {
      const msg: string | undefined = err?.response?.data?.message;
      // Venceu no servidor (relógio do aparelho adiantado/atrasado): passa a pedir nova leitura do QR
      if (qrTable.code && msg?.includes('expirou')) setQrTable(updateQrTable({ expiresAt: new Date().toISOString() }));
      throw new Error(msg || 'Erro ao enviar pedido. Tente novamente.');
    }
    setSession({ token: comanda.token, customerName, tableNumber: comanda.tableNumber ?? qrTable.label });
    cart.clear();
    setIdentModalOpen(false);
    cart.close();
    navigate('/comanda');
  }

  async function handleAddToExisting() {
    const s = getSession();
    if (!s) return;
    try {
      await pedidosApi.addItems(s.token, cart.items);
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

      <IdentModal
        open={identModalOpen}
        onClose={() => {
          setIdentModalOpen(false);
          cart.open();
        }}
        onConfirm={handleConfirmOrder}
        qrTable={qrTable}
        itemCount={cart.count}
        total={cart.total}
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
