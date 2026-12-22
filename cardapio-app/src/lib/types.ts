export interface Category {
  id: string;
  name: string;
  sortOrder: number;
}

export interface MenuOption {
  id: string;
  name: string;
  price: number;
}

export interface OptionGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: MenuOption[];
}

export interface MenuItem {
  id: string;
  name: string;
  description?: string;
  price: number;
  category: string;
  categoryId?: string;
  imageUrl?: string;
  available: boolean;
  sortOrder: number;
  optionGroups?: OptionGroup[];
  /** false = item fora da base da taxa de serviço. */
  chargeServiceFee?: boolean;
}

export interface CartItem {
  // Identificador único da linha no carrinho — não é o menuItemId, pois o
  // mesmo item pode aparecer em várias linhas com customizações diferentes.
  id: string;
  menuItemId: string;
  name: string;
  // Preço unitário já somado com as opções selecionadas (se houver) — o
  // backend recalcula e valida isso de novo a partir de selectedOptionIds,
  // este valor é só para exibição/preview no carrinho.
  price: number;
  quantity: number;
  notes?: string;
  selectedOptionIds?: string[];
  // Só para exibição no carrinho (miniatura) — não é enviado à API.
  imageUrl?: string;
}

export interface Session {
  token: string;
  customerName: string;
  tableNumber: string;
}

export interface ComandaItem {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  status: string;
  notes?: string;
}

export interface Comanda {
  token: string;
  customerName: string;
  tableNumber: string;
  status: string;
  items: ComandaItem[];
  total: number;
}

// ── Vitrine (Admin > Cardápio > Cardápio digital) ───────────────────────────
// Vem junto de GET /api/menu; cada bloco é null quando está desligado no admin.
export interface MenuOffer {
  id: string;
  highlight: string;
  title: string;
  subtitle: string;
  menuItemId: string | null;
  color: string;
}

export interface MenuSettings {
  welcome: { title: string; subtitle: string; buttonLabel: string } | null;
  offers: { title: string; items: MenuOffer[] } | null;
  popular: { title: string; menuItemIds: string[] } | null;
  ratings: Record<string, { rating: number; reviews: number }> | null;
  favorites: boolean;
  /** % da taxa de serviço sugerida no pagamento digital (null/ausente = desligada). */
  serviceFeePercent?: number | null;
}

// ── Pagamento digital (Admin > Cardápio > Cardápio digital > Pagamento digital) ──
// Mesas configuradas no admin: o pedido só vai para a cozinha depois do pagamento aprovado.
// A API responde 202 com isto em vez da comanda.
export interface PaymentRequired {
  paymentRequired: true;
  paymentId: string;
  checkoutUrl: string;
  /** Total cobrado (itens + taxa de serviço). */
  amount: number;
  subtotal?: number;
  serviceFee?: number;
  serviceFeePercent?: number | null;
  expiresAt: string;
  provider: string;
}

export type PaymentStatusCode = 'PENDING' | 'PAID' | 'FAILED' | 'CANCELED' | 'EXPIRED';

export interface PaymentStatus {
  id: string;
  status: PaymentStatusCode;
  kind: 'NEW' | 'ADD';
  amount: number;
  serviceFee?: number;
  serviceFeePercent?: number | null;
  comandaToken: string | null;
  checkoutUrl: string | null;
  message: string;
}

export function isPaymentRequired(r: unknown): r is PaymentRequired {
  return !!r && typeof r === 'object' && (r as PaymentRequired).paymentRequired === true;
}
