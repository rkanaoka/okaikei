// Cliente da API do PDV mobile. Tudo passa por /api (nginx na VPS ou proxy do Vite), que encaminha
// para o backend local em /pdv-mobile/* acrescentando a x-api-key.
import axios, { AxiosError } from 'axios';

export const SESSION_KEY = 'bdg_pdv_session';

/** canEditMenu: permissão 'PDV Mobile – Cardápio' (ou ADMIN) — libera a aba Cardápio. */
export interface User { id: string; name: string; email: string; role: string; canEditMenu?: boolean }
export interface Session { token: string; expiresAt: string; user: User }

export interface TableInfo { id: string; label: string; type: 'MESA' | 'BALCAO' | 'MESA_EXTERNA'; number: number; status?: string }
export interface ComandaSummary {
  id: string; number: number; status: string; customerName: string | null; table: TableInfo | null;
  openedAt: string; itemsCount: number; subtotal: number;
}
export interface ComandaItem { id: string; name: string; quantity: number; unitPrice: number; total: number; notes: string | null; status: string }
export interface Comanda {
  id: string; number: number; status: string; customerName: string | null; notes: string | null; table: TableInfo | null;
  openedAt: string; subtotal: number; serviceFeeBase: number; serviceFee: { type: 'percent' | 'fixed'; value: number }; items: ComandaItem[];
}
export interface Preview {
  subtotal: number; serviceFee: number; discount: number; voucherCode: string | null; voucherDiscount: number;
  partnershipCode: string | null; partnershipDiscount: number; total: number;
  /** Fidelidade do cliente identificado no Caixa. Ausente em servidor desatualizado. */
  loyaltyDiscount?: number;
  /** `addedItems`: isentos que entram na comanda ao fechar; já somados em `subtotal`. */
  loyalty?: { addedItems?: { menuItemId: string; unitPrice: number; menuItem: { name: string } }[] } | null;
  /** Já pago online pelo cliente; `due` é o que falta cobrar. Ausentes em servidor desatualizado. */
  alreadyPaid?: number; due?: number; overpaid?: number;
}
export interface PaymentMethod { code: string; label: string; color: string }
export interface Voucher { id: string; code: string; status: string }
export interface Partnership { id: string; code: string; name: string }
export type DiscountType = 'fixed' | 'percent';
export interface DiscountReason { id: string; label: string; type: DiscountType; value: number }
export interface Discount { type: DiscountType; value: number; reasonId?: string | null }
export interface Adjustments { serviceFee: boolean; discount?: Discount | null; voucherCode?: string | null; partnershipCode?: string | null }
export interface CloseRequest extends Adjustments {
  garcomCode: string;
  serviceFeeGarcomCode?: string;
  discountGarcomCode?: string;
  voucherPassword?: string;
  voucherGarcomCode?: string;
  partnershipGarcomCode?: string;
  payments: Array<{ method: string; amount: number }>;
  printReceipt: boolean;
}

// Aba Cardápio
export interface MenuCategory { id: string; name: string; showInDigitalMenu: boolean }
export interface MenuItemLite { id: string; name: string; price: number; available: boolean; categoryId: string | null }
export interface MenuTemplate { id: string; name: string; isDefault: boolean; visibleCategoryIds: string[] }
export interface MenuData { categories: MenuCategory[]; items: MenuItemLite[]; templates: MenuTemplate[] }

export class ApiError extends Error {
  constructor(message: string, public status: number | null) { super(message); }
}

export function readSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null;
    if (!s || new Date(s.expiresAt).getTime() <= Date.now()) return null;
    return s;
  } catch { return null; }
}

let onUnauthorized: (message: string) => void = () => {};
export const setUnauthorizedHandler = (fn: (message: string) => void) => { onUnauthorized = fn; };

const http = axios.create({ baseURL: '/api', timeout: 45_000 });

http.interceptors.request.use((config) => {
  const s = readSession();
  if (s) config.headers.Authorization = `Bearer ${s.token}`;
  return config;
});

http.interceptors.response.use(
  (r) => r,
  (err: AxiosError<any>) => {
    const status = err.response?.status ?? null;
    const raw = err.response?.data?.message;
    let message = Array.isArray(raw) ? raw.join(', ') : raw;
    if (!message) {
      if (status === 429) message = 'Muitas tentativas. Aguarde um instante e tente de novo.';
      else if (status === null || status >= 502) message = 'Sem comunicação com o servidor do restaurante.';
      else message = `Erro ${status}`;
    }
    // 401 fora do login = sessão expirada/revogada
    if (status === 401 && !String(err.config?.url).startsWith('/auth/')) onUnauthorized(message);
    return Promise.reject(new ApiError(message, status));
  },
);

const get = <T,>(url: string) => http.get<T>(url).then((r) => r.data);
const post = <T,>(url: string, body: unknown) => http.post<T>(url, body).then((r) => r.data);

export const api = {
  login: (username: string, password: string) => post<Session>('/auth/login', { username, password }),
  loginGoogle: (idToken: string) => post<Session>('/auth/google', { idToken }),
  me: () => get<User & { expiresAt: string }>('/auth/me'),

  comandas: () => get<ComandaSummary[]>('/comandas'),
  comanda: (id: string) => get<Comanda>(`/comandas/${id}`),
  tables: () => get<TableInfo[]>('/tables'),
  paymentMethods: () => get<PaymentMethod[]>('/payment-methods'),
  discountReasons: () => get<DiscountReason[]>('/discount-reasons'),
  voucher: (code: string) => get<Voucher>(`/vouchers/${encodeURIComponent(code)}`),
  partnership: (code: string) => get<Partnership>(`/partnerships/${encodeURIComponent(code)}`),

  preview: (id: string, adj: Adjustments) => post<Preview>(`/comandas/${id}/preview`, adj),
  authorize: (id: string, body: Adjustments & { garcomCode: string; action: 'remove_service_fee' | 'apply_discount' | 'apply_voucher' | 'apply_partnership'; voucherPassword?: string }) =>
    post<{ garcom: { code: string; name: string }; preview: Preview }>(`/comandas/${id}/authorize`, body),
  close: (id: string, body: CloseRequest) => post<{ ok: true; number: number; subtotal: number; total: number }>(`/comandas/${id}/close`, body),
  changeTable: (id: string, garcomCode: string, tableId: string) => post<Comanda>(`/comandas/${id}/table`, { garcomCode, tableId }),
  merge: (id: string, garcomCode: string, sourceIds: string[]) => post<Comanda>(`/comandas/${id}/merge`, { garcomCode, sourceIds }),
  printSummary: (id: string, garcomCode: string) => post<{ ok: true }>(`/comandas/${id}/print-summary`, { garcomCode }),

  menu: () => get<MenuData>('/menu'),
  setItemAvailable: (id: string, available: boolean) => post<{ ok: true }>(`/menu/items/${id}/available`, { available }),
  setCategoryVisible: (id: string, visible: boolean) => post<{ ok: true }>(`/menu/categories/${id}/visible`, { visible }),
  applyTemplate: (id: string) => post<{ ok: true; visibleCategoryIds: string[] }>(`/menu/templates/${id}/apply`, {}),
};
