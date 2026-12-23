import axios from 'axios';
import type { Category, MenuItem, Comanda, CartItem, MenuSettings, PaymentRequired, PaymentStatus } from './types';

const http = axios.create({ baseURL: '/api' });

export const menuApi = {
  // settings é opcional: backends/caches antigos ainda não enviam a vitrine
  getAll(): Promise<{ categories: Category[]; items: MenuItem[]; settings?: MenuSettings }> {
    return http.get<{ categories: Category[]; items: MenuItem[]; settings?: MenuSettings }>('/menu').then((r) => r.data);
  },
};

export const mesaApi = {
  /** Troca o código do QR da mesa por um código de acesso temporário. 404 = QR desatualizado. */
  // digitalPayment: mesa exige pagamento online antes de enviar o pedido (só para rotular botões)
  createAccess(qrToken: string): Promise<MesaAccess> {
    return http.post<MesaAccess>('/mesa/acesso', { qrToken }).then((r) => r.data);
  },
};

export interface MesaAccess {
  code: string;
  label: string;
  expiresAt: string;
  digitalPayment?: boolean;
  /** % da taxa de serviço sugerida no pagamento online; null = sem taxa. */
  serviceFeePercent?: number | null;
}

export const pedidosApi = {
  create(d: {
    customerName: string;
    // tableToken: código de acesso temporário (gerado na leitura do QR); tableId: QR antigo (?mesa=)
    tableToken?: string;
    // tableId (mesa identificada via QR Code) tem prioridade sobre tableNumber
    // (entrada manual, legado — assume tipo "Mesa").
    tableId?: string;
    tableNumber?: string;
    items: { menuItemId: string; quantity: number; notes?: string; selectedOptionIds?: string[] }[];
    /** Pagamento digital: escolha do cliente sobre a taxa sugerida (ausente = taxa não exibida). */
    serviceFee?: boolean;
  }): Promise<Comanda | PaymentRequired> {
    // A API (vps-api/backend) espera "qty", não "quantity" — só a camada de API
    // traduz; o resto do app usa "quantity" internamente.
    const payload = {
      customerName: d.customerName,
      tableToken: d.tableToken,
      tableId: d.tableToken ? undefined : d.tableId,
      tableNumber: d.tableToken || d.tableId ? undefined : d.tableNumber,
      // Retorno do checkout do pagamento digital (o backend usa se o admin não fixou o endereço)
      returnUrl: window.location.origin,
      serviceFee: d.serviceFee,
      items: d.items.map((i) => ({
        menuItemId: i.menuItemId,
        qty: i.quantity,
        notes: i.notes,
        selectedOptionIds: i.selectedOptionIds,
      })),
    };
    // 201 = comanda criada; 202 = mesa com pagamento digital → { paymentRequired, checkoutUrl }
    return http.post<Comanda | PaymentRequired>('/pedidos', payload).then((r) => r.data);
  },

  get(token: string): Promise<Comanda> {
    return http.get<Comanda>(`/pedidos/${token}`).then((r) => r.data);
  },

  addItems(token: string, items: CartItem[], serviceFee?: boolean): Promise<Comanda | PaymentRequired> {
    const payload = items.map((i) => ({
      menuItemId: i.menuItemId,
      qty: i.quantity,
      notes: i.notes,
      selectedOptionIds: i.selectedOptionIds,
    }));
    return http
      .post<Comanda | PaymentRequired>(`/pedidos/${token}/items`, { items: payload, returnUrl: window.location.origin, serviceFee })
      .then((r) => r.data);
  },
};

export const pagamentosApi = {
  /** Estado do pagamento digital (o restaurante confere no provedor se ainda pendente). */
  get(id: string): Promise<PaymentStatus> {
    // timeout: o iOS congela a aba em segundo plano; sem limite, a consulta poderia nunca terminar
    return http.get<PaymentStatus>(`/pagamentos/${id}`, { timeout: 20_000 }).then((r) => r.data);
  },
  /** Cliente desistiu (voltou do checkout sem pagar). */
  cancel(id: string): Promise<PaymentStatus> {
    return http.post<PaymentStatus>(`/pagamentos/${id}/cancelar`, undefined, { timeout: 25_000 }).then((r) => r.data);
  },
};
