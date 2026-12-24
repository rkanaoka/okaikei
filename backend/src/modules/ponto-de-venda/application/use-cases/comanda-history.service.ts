import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ORDERS_REPOSITORY_PORT, OrdersRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/orders-repository.port';

// "Detalhamento da venda": tudo o que aconteceu numa comanda. Horários de abertura, pedidos,
// cancelamentos, pagamentos e fechamento vêm das próprias tabelas (valem para comandas antigas);
// só transferências, troca de mesa e junção dependem de `comanda_events`.

const num = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v * 100) / 100;
const money = (v: unknown) => `R$ ${num(v).toFixed(2).replace('.', ',')}`;

export interface HistoryEntry { at: Date; type: string; description: string; actor?: string | null }

@Injectable()
export class ComandaHistoryService {
  constructor(@Inject(ORDERS_REPOSITORY_PORT) private readonly repo: OrdersRepositoryPort) {}

  async get(comandaId: string) {
    const data = await this.repo.findHistory(comandaId);
    if (!data) throw new NotFoundException('Comanda não encontrada');
    const { comanda: c, cancellations, events, online } = data;

    const items = [
      ...c.items.map((i: any) => ({
        id: i.id, name: i.menuItem?.name ?? 'Item', quantity: i.quantity, unitPrice: num(i.unitPrice), notes: i.notes,
        origin: i.origin, orderedAt: i.createdAt, sentAt: i.sentAt, paidOnline: !!i.digitalPaymentId,
        cancelled: false,
      })),
      ...cancellations.map((x: any) => ({
        id: x.id, name: x.itemName, quantity: x.quantity,
        unitPrice: x.unitPrice != null ? num(x.unitPrice) : num(x.amount) / (x.quantity || 1), notes: x.notes,
        origin: x.origin, orderedAt: x.orderedAt, sentAt: null, paidOnline: !!x.digitalPaymentId,
        cancelled: true, cancelledAt: x.createdAt, cancelledBy: x.garcom?.name ?? null, reason: x.reason?.label ?? null,
        authorizedBy: x.authorizedBy, refundedAmount: x.refundedAmount != null ? num(x.refundedAmount) : null,
      })),
    ].sort((a, b) => new Date(a.orderedAt ?? a.cancelledAt).getTime() - new Date(b.orderedAt ?? b.cancelledAt).getTime());

    const itemsTotal = round(c.items.reduce((s: number, i: any) => s + num(i.unitPrice) * i.quantity, 0));
    const feeBase = c.items.filter((i: any) => i.menuItem?.chargeServiceFee !== false)
      .reduce((s: number, i: any) => s + num(i.unitPrice) * i.quantity, 0);
    const surcharge = num(c.surchargeValue) > 0 && c.surchargeType
      ? round(c.surchargeType === 'percent' ? feeBase * num(c.surchargeValue) / 100 : num(c.surchargeValue)) : 0;
    const manualDiscount = num(c.discountValue) > 0 && c.discountType
      ? (c.discountType === 'percent' ? itemsTotal * num(c.discountValue) / 100 : num(c.discountValue)) : 0;
    const discount = round(manualDiscount + num(c.voucherDiscount) + num(c.partnershipDiscount) + num(c.loyaltyDiscount));
    const total = c.status === 'CANCELLED' ? 0 : Math.max(0, round(itemsTotal + surcharge - discount));

    // Pagamentos: o online entra pelo valor cobrado; cada estorno é uma linha negativa
    const payments = [
      ...online.map((p: any) => ({
        method: String(p.provider).toUpperCase(), amount: num(p.amount), at: p.paidAt, refund: false,
        notes: p.providerPaymentId ?? p.providerRef,
      })),
      ...c.payments.filter((p: any) => !p.digitalPaymentId).map((p: any) => ({
        method: p.method, amount: num(p.amount), at: p.paidAt, refund: false, notes: p.notes,
      })),
      ...cancellations.filter((x: any) => x.refundedAmount != null).map((x: any) => ({
        method: 'STRIPE', amount: -num(x.refundedAmount), at: x.createdAt, refund: true,
        notes: `Estorno de ${x.quantity}x ${x.itemName} · autorizado por ${x.authorizedBy}${x.refundRef ? ` · ${x.refundRef}` : ''}`,
      })),
    ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    const paid = round(payments.reduce((s, p) => s + p.amount, 0));

    const timeline: HistoryEntry[] = [
      { at: c.openedAt, type: 'OPEN', description: `Comanda aberta${c.table ? ` (${c.table.label})` : ''}`, actor: c.user?.name },
      ...items.filter((i: any) => i.orderedAt).map((i: any) => ({
        at: i.orderedAt, type: 'ITEM_ADDED', description: `Pedido: ${i.quantity}x ${i.name}`, actor: i.origin,
      })),
      ...online.map((p: any) => ({
        at: p.paidAt, type: 'PAYMENT',
        description: `Pagamento online aprovado ${money(p.amount)}: ${(p.items as any[]).map((i) => `${i.quantity}x ${i.name ?? 'Item'}`).join(', ')}`,
        actor: p.customerName,
      })),
      ...cancellations.map((x: any) => ({
        at: x.createdAt, type: 'ITEM_CANCELLED',
        description: `Cancelado: ${x.quantity}x ${x.itemName} (${money(x.amount)}) — ${x.reason?.label ?? 'sem motivo'}`
          + (x.refundedAmount != null ? `. Estornado ${money(x.refundedAmount)}, autorizado por ${x.authorizedBy}` : ''),
        actor: x.garcom?.name,
      })),
      ...events.map((e: any) => ({ at: e.createdAt, type: e.type, description: e.description, actor: e.actor })),
      ...c.payments.filter((p: any) => !p.digitalPaymentId).map((p: any) => ({
        at: p.paidAt, type: 'PAYMENT', description: `Pagamento no caixa ${money(p.amount)} (${p.method})`,
      })),
    ];
    if (c.closedAt) {
      const extras = [
        surcharge > 0 ? `taxa/acréscimo ${money(surcharge)}` : '',
        manualDiscount > 0 ? `desconto ${money(manualDiscount)}${c.discountReason ? ` (${c.discountReason.label})` : ''}` : '',
        num(c.voucherDiscount) > 0 ? `voucher ${c.voucherCode} ${money(c.voucherDiscount)}` : '',
        num(c.partnershipDiscount) > 0 ? `parceria ${c.partnershipCode} ${money(c.partnershipDiscount)}` : '',
        ...(c.loyaltyDetails?.lines ?? []).map((l: any) => `${l.label}${l.amount > 0 ? ` ${money(l.amount)}` : ''}${l.points > 0 ? ` (${l.points} pontos)` : ''}`),
      ].filter(Boolean).join(', ');
      timeline.push({
        at: c.closedAt, type: 'CLOSE', actor: c.closedByGarcom?.name,
        description: `Comanda fechada: total ${money(total)}${extras ? ` (${extras})` : ''}`,
      });
    }
    timeline.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

    return {
      comanda: {
        id: c.id, number: c.number, status: c.status, customerName: c.customerName, table: c.table?.label ?? null,
        openedAt: c.openedAt, closedAt: c.closedAt, closedBy: c.closedByGarcom?.name ?? null, notes: c.notes,
      },
      totals: {
        total, itemsTotal, discount, surcharge, paid,
        cancelled: round(cancellations.reduce((s: number, x: any) => s + num(x.amount), 0)),
        // Pago além do que a venda soma: precisa ser devolvido
        overpaid: c.status === 'OPEN' || c.status === 'PREPARING' ? 0 : Math.max(0, round(paid - total)),
      },
      items, payments, timeline,
    };
  }
}
