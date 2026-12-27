import { ComandaStatus } from '@prisma/client';

export const ORDERS_REPOSITORY_PORT = Symbol('OrdersRepositoryPort');

/** Devolução ao cliente que acompanha a exclusão de um item pago online. */
export interface ItemRefund {
  digitalPaymentId: string;
  /** Total devolvido (item + taxa), em reais. */
  amount: number;
  serviceFee: number;
  ref: string | null;
  authorizedBy: string;
}

export interface CancelItemRecord {
  itemId: string; comandaId: string; reasonId: string; garcomId: string; itemName: string;
  quantity: number; amount: number;
  unitPrice: number; notes: string | null; orderedAt: Date; origin: string | null;
  refund?: ItemRefund;
}

export interface OrdersRepositoryPort {
  // Comandas
  findMany(filter?: { status?: ComandaStatus }): Promise<any[]>;
  findById(id: string): Promise<any | null>;
  findByTableAndStatus(tableId: string, statuses: string[]): Promise<any[]>;
  countActiveByTable(tableId: string): Promise<number>;

  createComanda(data: {
    id: string; tableId?: string | null; customerName?: string | null;
    userId?: string | null; notes?: string | null;
  }): Promise<any>;

  updateComanda(id: string, data: Record<string, any>): Promise<any>;

  // Tables
  setTableStatus(tableId: string, status: string): Promise<void>;
  findTableById(tableId: string): Promise<any | null>;

  // Items
  findMenuItemById(menuItemId: string): Promise<any | null>;
  addItems(comandaId: string, items: Array<{
    id: string; menuItemId: string; quantity: number; unitPrice: number; notes?: string; origin?: string;
  }>): Promise<any[]>;
  markItemsSent(ids: string[]): Promise<void>;
  getItemsWithMenu(comandaId: string): Promise<any[]>;
  findItemById(itemId: string): Promise<any | null>;
  updateItemQuantity(itemId: string, quantity: number): Promise<any>;
  transferItems(itemIds: string[], targetComandaId: string): Promise<void>;

  // Cancellation
  findCancellationReasonById(reasonId: string): Promise<any | null>;
  cancelItemWithRecord(data: CancelItemRecord): Promise<void>;
  findActiveAndClosedSince(since: Date | null): Promise<any[]>;
  createEvent(data: { comandaId: string; type: string; description: string; actor?: string | null }): Promise<void>;
  findHistory(comandaId: string): Promise<any | null>;
  findCancellationsByComandas(comandaIds: string[]): Promise<any[]>;
  createCancellationRecord(data: {
    id: string; comandaId: string; reasonId: string; note?: string; cancelledAt: Date;
  }): Promise<void>;

  // Payments & close
  findOpenCashSession(): Promise<any | null>;
  closeComandaWithPayments(comandaId: string, data: {
    closureData: Record<string, any>;
    payments: Array<{ id: string; method: string; amount: number; notes?: string | null; cashSessionId?: string | null }>;
    /** Itens que entram na comanda no fechamento (isentos pela fidelidade). */
    addedItems?: Array<{ id: string; menuItemId: string; quantity: number; unitPrice: number; origin: string }>;
    voucherId?: string;
    voucherDiscount?: number;
    /** Cliente usado no cálculo: se mudou em outro terminal, o fechamento é recusado. */
    customerId: string | null;
    /** Gravações de outros módulos (fidelidade) na mesma transação; um erro desfaz o fechamento. */
    settle?: (tx: unknown) => Promise<void>;
  }): Promise<{ comanda: any; payments: any[] }>;

  // Vouchers
  findVoucherById(id: string): Promise<any | null>;
  findVoucherByCode(code: string): Promise<any | null>;

  // Parcerias
  findPartnershipById(id: string): Promise<any | null>;

  // Garçons
  findGarcomById(id: string): Promise<any | null>;

  // Motivos de Desconto
  findDiscountReasonById(id: string): Promise<any | null>;

  // Merge
  mergeComandas(targetId: string, sourceIds: string[], notes: string, actor?: string | null): Promise<any>;
}
