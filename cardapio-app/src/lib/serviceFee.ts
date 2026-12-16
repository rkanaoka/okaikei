import type { CartItem, MenuItem } from './types';

// Taxa de serviço sugerida no pagamento digital (Admin › Cardápio digital › Pagamento digital).
// Só para exibir no carrinho: o valor cobrado é recalculado no restaurante, com a mesma regra
// do caixa (base = itens com "cobra taxa de serviço"; arredondado no centavo).

export interface ServiceFeeView {
  percent: number;
  /** Valor da taxa sobre o carrinho atual. */
  amount: number;
  /** Cliente manteve a taxa (checkbox marcado). */
  checked: boolean;
  onToggle: (checked: boolean) => void;
}

export function computeServiceFee(cart: CartItem[], menu: MenuItem[], percent: number): number {
  const noFee = new Set(menu.filter((m) => m.chargeServiceFee === false).map((m) => m.id));
  const baseCents = cart
    .filter((c) => !noFee.has(c.menuItemId))
    .reduce((s, c) => s + Math.round(c.price * 100) * c.quantity, 0);
  return Math.round(baseCents * percent / 100) / 100;
}

export function formatPercent(p: number): string {
  return `${String(Math.round(p * 100) / 100).replace('.', ',')}%`;
}
