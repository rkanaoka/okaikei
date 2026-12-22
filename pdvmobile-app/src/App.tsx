import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useSession } from './lib/session';
import { PAGE_BACKGROUND } from './theme';
import LoginPage from './pages/LoginPage';
import ComandasPage from './pages/ComandasPage';
import ComandaPage from './pages/ComandaPage';
import CheckoutPage from './pages/CheckoutPage';
import CardapioPage from './pages/CardapioPage';

export default function App() {
  const { session } = useSession();
  if (!session) return <LoginPage />; // a rota atual é mantida: depois do login volta ao mesmo lugar
  return (
    <div style={{ minHeight: '100dvh', background: PAGE_BACKGROUND }}>
      <Routes>
        <Route path="/" element={<ComandasPage />} />
        <Route path="/comanda/:id" element={<ComandaPage />} />
        <Route path="/comanda/:id/fechar" element={<CheckoutPage />} />
        <Route path="/cardapio" element={session.user.canEditMenu ? <CardapioPage /> : <Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}
