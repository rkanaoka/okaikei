import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { captureQrTableFromUrl } from './lib/qrTable';
import { capturePaymentReturnFromUrl } from './lib/pendingPayment';

// Antes do BrowserRouter: o QR chega como /m/<código> e o endereço é trocado para "/".
// Se fosse depois, o roteador já teria lido /m/… (rota inexistente) e a tela ficaria em branco.
captureQrTableFromUrl();
// Volta do checkout do pagamento digital (?pagamento=<id>) — lida e removida do endereço
capturePaymentReturnFromUrl();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
