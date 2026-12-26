import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { CancelItemRecord, OrdersRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/orders-repository.port';
import { ComandaStatus } from '@prisma/client';
import { uuidv7 } from 'uuidv7';

const COMANDA_INCLUDE = {
  table:          true,
  user:           { select: { id: true, name: true } },
  closedByGarcom: { select: { id: true, code: true, name: true } },
  discountReason: { select: { id: true, label: true } },
  items:          { include: { menuItem: true } },
  payments:       true,
  // Só o nome: estas respostas saem em rotas abertas (documento e contato ficam no cadastro)
  customer:       { select: { id: true, name: true } },
};

@Injectable()
export class PrismaOrdersRepository implements OrdersRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findMany(filter?: { status?: ComandaStatus }) {
    return this.prisma.comanda.findMany({
      where:   filter?.status ? { status: filter.status } : {},
      include: COMANDA_INCLUDE,
      orderBy: { openedAt: 'desc' },
    });
  }

  async findActiveAndClosedSince(since: Date | null) {
    return this.prisma.comanda.findMany({
      where: {
        OR: [
          { status: { in: ['OPEN', 'PREPARING'] } },
          ...(since ? [{ status: 'CLOSED' as ComandaStatus, closedAt: { gte: since } }] : []),
        ],
      },
      include: COMANDA_INCLUDE,
      orderBy: { openedAt: 'desc' },
    });
  }

  async findById(id: string) {
    return this.prisma.comanda.findUnique({ where: { id }, include: COMANDA_INCLUDE });
  }

  async findByTableAndStatus(tableId: string, statuses: string[]) {
    return this.prisma.comanda.findMany({
      where:   { tableId, status: { in: statuses as ComandaStatus[] } },
      include: { items: { include: { menuItem: true } }, table: true },
      orderBy: { openedAt: 'asc' },
    });
  }

  async countActiveByTable(tableId: string) {
    return this.prisma.comanda.count({
      where: { tableId, status: { in: ['OPEN', 'PREPARING'] } },
    });
  }

  async createComanda(data: {
    id: string; tableId?: string | null; customerName?: string | null;
    userId?: string | null; notes?: string | null;
  }) {
    return this.prisma.comanda.create({
      data,
      include: { table: true, items: true, payments: true },
    });
  }

  async updateComanda(id: string, data: Record<string, any>) {
    return this.prisma.comanda.update({ where: { id }, data, include: COMANDA_INCLUDE });
  }

  async setTableStatus(tableId: string, status: string) {
    await this.prisma.table.update({ where: { id: tableId }, data: { status: status as any } });
  }

  async findTableById(tableId: string) {
    return this.prisma.table.findUnique({ where: { id: tableId } });
  }

  async findMenuItemById(menuItemId: string) {
    return this.prisma.menuItem.findUnique({ where: { id: menuItemId } });
  }

  async addItems(comandaId: string, items: Array<{
    id: string; menuItemId: string; quantity: number; unitPrice: number; notes?: string; origin?: string;
  }>) {
    await this.prisma.comandaItem.createMany({
      data: items.map((i) => ({ ...i, comandaId })),
    });
    return this.prisma.comandaItem.findMany({
      where:   { id: { in: items.map((i) => i.id) } },
      include: { menuItem: true },
    });
  }

  async markItemsSent(ids: string[]) {
    await this.prisma.comandaItem.updateMany({
      where: { id: { in: ids } },
      data:  { status: 'SENT', sentAt: new Date() },
    });
  }

  async getItemsWithMenu(comandaId: string) {
    return this.prisma.comandaItem.findMany({
      where:   { comandaId, status: { not: 'CANCELLED' as any } },
      include: { menuItem: true },
    });
  }

  async findItemById(itemId: string) {
    return this.prisma.comandaItem.findUnique({ where: { id: itemId }, include: { menuItem: true } });
  }

  async updateItemQuantity(itemId: string, quantity: number) {
    return this.prisma.comandaItem.update({ where: { id: itemId }, data: { quantity } });
  }

  async transferItems(itemIds: string[], targetComandaId: string) {
    await this.prisma.comandaItem.updateMany({
      where: { id: { in: itemIds } },
      data:  { comandaId: targetComandaId },
    });
  }

  async findCancellationReasonById(reasonId: string) {
    return this.prisma.cancellationReason.findUnique({ where: { id: reasonId } });
  }

  async cancelItemWithRecord(data: CancelItemRecord) {
    const { itemId, refund, ...record } = data;
    await this.prisma.$transaction(async (tx) => {
      await tx.cancellation.create({
        data: {
          id: uuidv7(),
          ...record,
          ...(refund ? {
            digitalPaymentId: refund.digitalPaymentId,
            refundedAmount:   refund.amount,
            refundRef:        refund.ref,
            authorizedBy:     refund.authorizedBy,
          } : {}),
        },
      });
      // Falha se outro terminal já excluiu o item (desfaz o registro acima)
      await tx.comandaItem.delete({ where: { id: itemId } });
      if (!refund) return;

      await tx.digitalPayment.update({
        where: { id: refund.digitalPaymentId },
        data:  { refundedAmount: { increment: refund.amount } },
      });
      // O lançamento na comanda passa a ser o líquido; zerado, sai (o histórico fica no cancelamento)
      const payment = await tx.payment.findFirst({ where: { digitalPaymentId: refund.digitalPaymentId } });
      if (payment) {
        const left = Math.round((Number(payment.amount) - refund.amount) * 100) / 100;
        if (left > 0) await tx.payment.update({ where: { id: payment.id }, data: { amount: left } });
        else await tx.payment.delete({ where: { id: payment.id } });
      }
      // Taxa paga online e devolvida deixa de constar na comanda
      if (refund.serviceFee > 0) {
        const c = await tx.comanda.findUnique({
          where: { id: data.comandaId }, select: { surchargeType: true, surchargeValue: true },
        });
        if (c?.surchargeType === 'fixed') {
          const value = Math.max(0, Math.round((Number(c.surchargeValue ?? 0) - refund.serviceFee) * 100) / 100);
          await tx.comanda.update({ where: { id: data.comandaId }, data: { surchargeValue: value } });
        }
      }
    });
  }

  async createEvent(data: { comandaId: string; type: string; description: string; actor?: string | null }) {
    await this.prisma.comandaEvent.create({
      data: { id: uuidv7(), ...data, description: data.description.slice(0, 500) },
    });
  }

  async findHistory(comandaId: string) {
    const comanda = await this.prisma.comanda.findUnique({
      where:   { id: comandaId },
      include: { ...COMANDA_INCLUDE, items: { include: { menuItem: true }, orderBy: { createdAt: 'asc' as const } } },
    });
    if (!comanda) return null;
    const [cancellations, events] = await Promise.all([
      this.prisma.cancellation.findMany({
        where: { comandaId }, include: { reason: true, garcom: true }, orderBy: { createdAt: 'asc' },
      }),
      this.prisma.comandaEvent.findMany({ where: { comandaId }, orderBy: { createdAt: 'asc' } }),
    ]);
    const linked = [...comanda.items, ...comanda.payments, ...cancellations]
      .map((r) => r.digitalPaymentId).filter(Boolean) as string[];
    const online = await this.prisma.digitalPayment.findMany({
      where:   { status: 'PAID', OR: [{ comandaId }, { id: { in: linked } }] },
      orderBy: { paidAt: 'asc' },
    });
    // Pagamento que foi junto numa junção de comandas não conta mais aqui
    const moved = new Set((await this.prisma.payment.findMany({
      where:  { digitalPaymentId: { in: online.map((p) => p.id) }, comandaId: { not: comandaId } },
      select: { digitalPaymentId: true },
    })).map((p) => p.digitalPaymentId));
    return { comanda, cancellations, events, online: online.filter((p) => !moved.has(p.id)) };
  }

  async findCancellationsByComandas(comandaIds: string[]) {
    return this.prisma.cancellation.findMany({
      where:   { comandaId: { in: comandaIds } },
      include: { reason: { select: { label: true } }, garcom: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async createCancellationRecord(data: {
    id: string; comandaId: string; reasonId: string; note?: string; cancelledAt: Date;
  }) {
    await this.prisma.cancellation.create({ data: data as any });
  }

  async findOpenCashSession() {
    return this.prisma.cashSession.findFirst({
      where:   { status: 'OPEN' },
      orderBy: { openedAt: 'desc' },
    });
  }

  async closeComandaWithPayments(comandaId: string, data: {
    closureData: Record<string, any>;
    payments: Array<{ id: string; method: string; amount: number; notes?: string | null; cashSessionId?: string | null }>;
    addedItems?: Array<{ id: string; menuItemId: string; quantity: number; unitPrice: number; origin: string }>;
    voucherId?: string;
    voucherDiscount?: number;
    customerId: string | null;
    settle?: (tx: unknown) => Promise<void>;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const txAny = tx as any;
      // Trava contra fechamento simultâneo (Caixa e PDV mobile na mesma comanda): só um dos dois
      // consegue mudar OPEN/PREPARING → CLOSED; o outro aborta sem criar pagamentos.
      const claimed = await tx.comanda.updateMany({
        where: { id: comandaId, status: { in: ['OPEN', 'PREPARING'] as ComandaStatus[] } },
        data:  { status: 'CLOSED' as ComandaStatus },
      });
      if (claimed.count === 0) throw new ConflictException('Esta comanda já foi fechada ou cancelada em outro terminal');
      const current = await tx.comanda.findUnique({ where: { id: comandaId }, select: { customerId: true } });
      if (current.customerId !== data.customerId) {
        throw new ConflictException('O cliente desta comanda mudou em outro terminal. Atualize e confira o total');
      }

      if (data.voucherId) {
        const voucher = await txAny.voucher.findUnique({ where: { id: data.voucherId } });
        if (!voucher) throw new Error('Voucher não encontrado');

        if (voucher.status === 'RECURRING') {
          if (voucher.dueDate && new Date(voucher.dueDate) < new Date()) {
            throw new Error('Voucher recorrente vencido');
          }
        } else {
          const consumed = await txAny.voucher.updateMany({
            where: { id: data.voucherId, status: 'PAID' },
            data:  { status: 'USED', comandaId },
          });
          if (consumed.count === 0) throw new Error('Voucher não está mais disponível para uso');
        }

        await txAny.voucherUsage.create({
          data: {
            id:        uuidv7(),
            voucherId: data.voucherId,
            comandaId,
            amount:    data.voucherDiscount ?? 0,
          },
        });
      }

      if (data.addedItems?.length) {
        await tx.comandaItem.createMany({ data: data.addedItems.map((i) => ({ ...i, comandaId })) });
      }

      const closed = await tx.comanda.update({
        where:   { id: comandaId },
        data:    data.closureData,
        include: COMANDA_INCLUDE,
      });

      const payments = await Promise.all(
        data.payments.map((p) => tx.payment.create({ data: { ...p, comandaId } as any })),
      );
      await data.settle?.(tx);

      return { comanda: closed, payments };
    });
  }

  async findVoucherById(id: string) {
    return (this.prisma as any).voucher.findUnique({ where: { id } });
  }

  async findVoucherByCode(code: string) {
    return (this.prisma as any).voucher.findFirst({ where: { code } });
  }

  async findPartnershipById(id: string) {
    return this.prisma.partnership.findUnique({
      where: { id },
      include: { coupons: true },
    });
  }

  async findGarcomById(id: string) {
    return (this.prisma as any).garcom.findUnique({ where: { id } });
  }

  async findDiscountReasonById(id: string) {
    return this.prisma.discountReason.findUnique({ where: { id } });
  }

  async mergeComandas(targetId: string, sourceIds: string[], notes: string, actor?: string | null) {
    return this.prisma.$transaction(async (tx) => {
      // Numa comanda aberta, gorjeta fixa = taxa paga online. Se os dois lados têm, as duas se somam.
      // (Sem gorjeta no destino, o fechamento sugere o percentual sobre tudo e o já pago é descontado.)
      const surcharge = { surchargeType: true, surchargeValue: true, customerId: true } as const;
      const target = await tx.comanda.findUnique({ where: { id: targetId }, select: surcharge });
      let paidFee = target?.surchargeType === 'fixed' ? Number(target.surchargeValue ?? 0) : null;

      let customerId = target?.customerId ?? null;

      const numbers = await tx.comanda.findMany({
        where: { id: { in: [targetId, ...sourceIds] } }, select: { id: true, number: true },
      });
      const numberOf = new Map(numbers.map((c) => [c.id, c.number]));

      for (const sourceId of sourceIds) {
        const moving = await tx.comandaItem.findMany({
          where: { comandaId: sourceId }, include: { menuItem: { select: { name: true } } },
        });
        const list = moving.map((i) => `${i.quantity}x ${i.menuItem.name}`).join(', ') || 'sem itens';
        await tx.comandaEvent.createMany({
          data: [
            { id: uuidv7(), comandaId: targetId, type: 'MERGE_IN', actor,
              description: `Juntou a comanda #${numberOf.get(sourceId)}: ${list}`.slice(0, 500) },
            { id: uuidv7(), comandaId: sourceId, type: 'MERGE_OUT', actor,
              description: `Itens movidos para a comanda #${numberOf.get(targetId)}: ${list}`.slice(0, 500) },
          ],
        });
        await tx.comandaItem.updateMany({
          where: { comandaId: sourceId },
          data:  { comandaId: targetId },
        });
        // O que foi pago online acompanha os itens: senão o destino cobraria de novo
        await tx.payment.updateMany({ where: { comandaId: sourceId }, data: { comandaId: targetId } });
        const source = await tx.comanda.findUnique({ where: { id: sourceId }, select: surcharge });
        customerId ??= source?.customerId ?? null;
        if (paidFee !== null) {
          if (source?.surchargeType === 'fixed') paidFee += Number(source.surchargeValue ?? 0);
        }
        await tx.comanda.update({
          where: { id: sourceId },
          data:  { status: 'CANCELLED' as ComandaStatus, notes },
        });
      }
      // Destino sem cliente identificado herda o da origem (a comanda tem um cliente só)
      if (customerId && !target?.customerId) await tx.comanda.update({ where: { id: targetId }, data: { customerId } });
      if (paidFee !== null) {
        await tx.comanda.update({ where: { id: targetId }, data: { surchargeValue: Math.round(paidFee * 100) / 100 } });
      }
      return tx.comanda.findUnique({ where: { id: targetId }, include: COMANDA_INCLUDE });
    });
  }
}
