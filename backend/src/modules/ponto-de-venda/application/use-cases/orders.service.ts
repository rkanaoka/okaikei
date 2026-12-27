import { Inject, Injectable, NotFoundException, BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { ORDERS_REPOSITORY_PORT, OrdersRepositoryPort, ItemRefund }              from '@/modules/ponto-de-venda/domain/repositories/orders-repository.port';
import { COMANDA_EVENT_PUBLISHER_PORT, ComandaEventPublisherPort }   from '@/modules/ponto-de-venda/application/contracts/comanda-event-publisher.port';
import { WEBSOCKET_PUBLISHER_PORT, WebSocketPublisherPort }          from '@/shared/application/contracts/websocket-publisher.port';
import { RedisService }  from '@/shared/infrastructure/cache/redis.service';
import { SyncService }   from '@/modules/sync/application/use-cases/sync.service';
import { PrintingService } from '@/modules/ponto-de-venda/application/use-cases/printing.service';
import { ComandaStatus } from '@prisma/client';
import { PaymentMethodsService } from './payment-methods.service';
import { LoyaltyService } from '@/modules/relacionamentos/application/use-cases/loyalty.service';
import { CustomersService } from '@/modules/relacionamentos/application/use-cases/customers.service';
import { LoyaltyChoices } from '@/modules/relacionamentos/domain/value-objects/loyalty-rules';
import { uuidv7 } from 'uuidv7';

export interface ClosureAdjustments {
  surchargeType?:  string;
  surchargeValue?: number;
  discountType?:   string;
  discountValue?:  number;
  voucherId?:      string;
  partnershipId?:  string;
  /** Resgates de pontos escolhidos no Caixa. O retorno semanal é automático (não precisa pedir). */
  loyalty?:        LoyaltyChoices;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @Inject(ORDERS_REPOSITORY_PORT)          private readonly repo:        OrdersRepositoryPort,
    @Inject(COMANDA_EVENT_PUBLISHER_PORT)    private readonly natsPublisher: ComandaEventPublisherPort,
    @Inject(WEBSOCKET_PUBLISHER_PORT)        private readonly wsPublisher:   WebSocketPublisherPort,
    private readonly redis:    RedisService,
    private readonly sync:     SyncService,
    private readonly printing: PrintingService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly loyalty: LoyaltyService,
    private readonly customers: CustomersService,
  ) {}

  // ── Comandas ──────────────────────────────────────────────────────────────

  async listComandas(status?: ComandaStatus) {
    return this.withCancelled(await this.repo.findMany(status ? { status } : undefined));
  }

  /**
   * Comandas do frente de caixa aberto: todas as ativas (nenhuma conta a receber pode sumir da tela)
   * + as fechadas desde a abertura do caixa. Sem caixa aberto, só as ativas.
   */
  async listCurrentSession() {
    const session = await this.repo.findOpenCashSession();
    return this.withCancelled(await this.repo.findActiveAndClosedSince(session?.openedAt ?? null));
  }

  private async withCancelled(comandas: any[]) {
    const cancelled = await this.repo.findCancellationsByComandas(comandas.map((c: any) => c.id));
    const byComanda = new Map<string, any[]>();
    for (const x of cancelled) byComanda.set(x.comandaId, [...(byComanda.get(x.comandaId) ?? []), x]);
    return comandas.map((c: any) => ({ ...this.enrichComanda(c), cancelledItems: byComanda.get(c.id) ?? [] }));
  }

  async getComanda(id: string) {
    const comanda = await this.repo.findById(id);
    if (!comanda) throw new NotFoundException(`Comanda ${id} não encontrada`);
    return this.enrichComanda(comanda);
  }

  async openComanda(dto: {
    tableId?: string; customerName?: string; userId?: string; notes?: string;
  }) {
    const id      = uuidv7();
    const comanda = await this.repo.createComanda({
      id,
      tableId:      dto.tableId      ?? null,
      customerName: dto.customerName ?? null,
      userId:       dto.userId       ?? null,
      notes:        dto.notes        ?? null,
    });

    if (dto.tableId) {
      await this.repo.setTableStatus(dto.tableId, 'OCCUPIED');
      await this.redis.invalidateTables();
    }

    const enriched = this.enrichComanda(comanda);
    this.natsPublisher.publishComandaOpened(enriched);
    this.wsPublisher.emitComandaCreated(enriched);
    await this.sync.enqueue('comanda.created', 'Comanda', id, enriched);
    return enriched;
  }

  async addItems(comandaId: string, dto: {
    items: Array<{ menuItemId: string; quantity: number; notes?: string }>;
    print?: boolean;
  }) {
    const comanda = await this.repo.findById(comandaId);
    if (!comanda) throw new NotFoundException('Comanda não encontrada');
    if (comanda.status === 'CLOSED' || comanda.status === 'CANCELLED') {
      throw new BadRequestException('Comanda encerrada');
    }

    const toInsert: Array<{ id: string; menuItemId: string; quantity: number; unitPrice: number; notes?: string; origin: string }> = [];
    for (const it of dto.items) {
      const menuItem = await this.repo.findMenuItemById(it.menuItemId);
      if (!menuItem || !menuItem.available) {
        throw new BadRequestException(`Item ${it.menuItemId} não disponível`);
      }
      toInsert.push({
        id:        uuidv7(),
        menuItemId: it.menuItemId,
        quantity:   it.quantity ?? 1,
        unitPrice:  menuItem.price,
        notes:      it.notes ?? null,
        origin:     'PDV',
      });
    }

    const inserted = await this.repo.addItems(comandaId, toInsert);

    const newStatus = comanda.status === 'OPEN' ? 'PREPARING' : comanda.status;
    const updatedComanda = await this.repo.updateComanda(comandaId, { status: newStatus });

    if (dto.print !== false) {
      this.printing.printOrderItems(updatedComanda, inserted).catch((err) =>
        this.logger.warn(`Print failed: ${err.message}`),
      );
      await this.repo.markItemsSent(inserted.map((i) => i.id));
    }

    const enriched = this.enrichComanda(updatedComanda);
    this.natsPublisher.publishComandaItemsAdded({ comanda: enriched, items: inserted });
    this.wsPublisher.emitComandaUpdated(enriched);
    await this.sync.enqueue('comanda.items_added', 'Comanda', comandaId, { items: inserted });
    return { comanda: enriched, items: inserted };
  }

  /** Valida o pedido de exclusão (motivo, garçom, comanda aberta, item da comanda). */
  async findRemovableItem(comandaId: string, itemId: string, dto: { reasonId: string; garcomId: string }) {
    if (!dto?.reasonId) throw new BadRequestException('Selecione um motivo de cancelamento');
    if (!dto.garcomId) throw new BadRequestException('Informe o garçom responsável pelo cancelamento');

    const garcom = await this.repo.findGarcomById(dto.garcomId);
    if (!garcom || !garcom.active) throw new BadRequestException('Garçom não encontrado');

    const item = await this.findOpenComandaItem(comandaId, itemId);

    const reason = await this.repo.findCancellationReasonById(dto.reasonId);
    if (!reason) throw new NotFoundException('Motivo de cancelamento não encontrado');
    return item;
  }

  /** Item de uma comanda ainda aberta (fechada/cancelada não se altera). */
  async findOpenComandaItem(comandaId: string, itemId: string) {
    const comanda = await this.repo.findById(comandaId);
    if (!comanda) throw new NotFoundException('Comanda não encontrada');
    if (comanda.status === 'CLOSED' || comanda.status === 'CANCELLED') throw new BadRequestException('Comanda encerrada');

    const item = await this.repo.findItemById(itemId);
    if (!item || item.comandaId !== comandaId) throw new NotFoundException('Item não encontrado nesta comanda');
    return item;
  }

  async removeItem(comandaId: string, itemId: string, dto: { reasonId: string; garcomId: string }) {
    const item = await this.findRemovableItem(comandaId, itemId, dto);
    if (item.digitalPaymentId) {
      throw new ConflictException('Item já pago online: só pode ser excluído com o estorno do pagamento (administrador).');
    }
    return this.cancelItem(comandaId, item, dto);
  }

  /** Exclui um item pago online — chamar SOMENTE depois de o estorno ter sido feito no provedor. */
  async removeRefundedItem(
    comandaId: string, itemId: string, dto: { reasonId: string; garcomId: string }, refund: ItemRefund,
  ) {
    const item = await this.findRemovableItem(comandaId, itemId, dto);
    return this.cancelItem(comandaId, item, dto, refund);
  }

  private async cancelItem(comandaId: string, item: any, dto: { reasonId: string; garcomId: string }, refund?: ItemRefund) {
    await this.repo.cancelItemWithRecord({
      itemId:    item.id,
      comandaId,
      reasonId:  dto.reasonId,
      garcomId:  dto.garcomId,
      itemName:  item.menuItem.name,
      quantity:  item.quantity,
      amount:    Number(item.unitPrice) * item.quantity,
      unitPrice: Number(item.unitPrice),
      notes:     item.notes ?? null,
      orderedAt: item.createdAt,
      origin:    item.origin ?? null,
      refund,
    });

    const updatedComanda = await this.repo.findById(comandaId);
    const enriched = this.enrichComanda(updatedComanda);
    this.natsPublisher.publishComandaUpdated(enriched);
    this.wsPublisher.emitComandaUpdated(enriched);
    await this.sync.enqueue('comanda.item_removed', 'Comanda', comandaId, { itemId: item.id, reasonId: dto.reasonId });
    return enriched;
  }

  async transferItems(sourceComandaId: string, dto: { itemIds: string[]; targetComandaId: string }) {
    if (!dto.itemIds?.length) throw new BadRequestException('Selecione ao menos um item');
    if (!dto.targetComandaId) throw new BadRequestException('Selecione a comanda de destino');
    if (dto.targetComandaId === sourceComandaId) throw new BadRequestException('A comanda de destino deve ser diferente da atual');

    const [source, target] = await Promise.all([
      this.repo.findById(sourceComandaId),
      this.repo.findById(dto.targetComandaId),
    ]);
    if (!source) throw new NotFoundException('Comanda de origem não encontrada');
    if (!target) throw new NotFoundException('Comanda de destino não encontrada');
    if (source.status === 'CLOSED' || source.status === 'CANCELLED') throw new BadRequestException('Comanda de origem encerrada');
    if (target.status === 'CLOSED' || target.status === 'CANCELLED') throw new BadRequestException('Comanda de destino encerrada');

    const items = source.items.filter((i: any) => dto.itemIds.includes(i.id));
    if (items.length !== dto.itemIds.length) throw new BadRequestException('Um ou mais itens não pertencem à comanda de origem');
    // O pagamento não acompanha itens avulsos: a origem ficaria paga a mais e o destino cobraria de novo
    if (items.some((i: any) => i.digitalPaymentId)) {
      throw new ConflictException('Item já pago online não pode ser transferido. Use "juntar comandas" (o pagamento vai junto).');
    }

    await this.repo.transferItems(dto.itemIds, dto.targetComandaId);
    const list = items.map((i: any) => `${i.quantity}x ${i.menuItem.name}`).join(', ');
    await this.repo.createEvent({
      comandaId: sourceComandaId, type: 'TRANSFER_OUT',
      description: `Transferiu para a comanda #${(target as any).number}: ${list}`,
    });
    await this.repo.createEvent({
      comandaId: dto.targetComandaId, type: 'TRANSFER_IN',
      description: `Recebeu da comanda #${(source as any).number}: ${list}`,
    });

    const [updatedSource, updatedTarget] = await Promise.all([
      this.repo.findById(sourceComandaId),
      this.repo.findById(dto.targetComandaId),
    ]);
    const enrichedSource = this.enrichComanda(updatedSource);
    const enrichedTarget = this.enrichComanda(updatedTarget);

    this.natsPublisher.publishComandaUpdated(enrichedSource);
    this.wsPublisher.emitComandaUpdated(enrichedSource);
    this.wsPublisher.emitComandaUpdated(enrichedTarget);
    await this.sync.enqueue('comanda.items_transferred', 'Comanda', sourceComandaId, dto);
    return { source: enrichedSource, target: enrichedTarget };
  }

  async changeTable(comandaId: string, dto: { tableId: string }, actor?: string) {
    if (!dto.tableId) throw new BadRequestException('Selecione a mesa de destino');
    const comanda = await this.repo.findById(comandaId);
    if (!comanda) throw new NotFoundException('Comanda não encontrada');
    if (comanda.status === 'CLOSED' || comanda.status === 'CANCELLED') throw new BadRequestException('Comanda encerrada');

    const newTable = await this.repo.findTableById(dto.tableId);
    if (!newTable) throw new NotFoundException('Mesa não encontrada');

    const oldTableId = comanda.tableId;
    const updatedComanda = await this.repo.updateComanda(comandaId, { tableId: dto.tableId });
    await this.repo.setTableStatus(dto.tableId, 'OCCUPIED');

    if (oldTableId && oldTableId !== dto.tableId) {
      const stillActive = await this.repo.countActiveByTable(oldTableId);
      if (stillActive === 0) await this.repo.setTableStatus(oldTableId, 'FREE');
    }
    await this.redis.invalidateTables();
    if (oldTableId !== dto.tableId) {
      await this.repo.createEvent({
        comandaId, type: 'TABLE_CHANGE', actor,
        description: `Mesa alterada de ${(comanda as any).table?.label ?? 'sem mesa'} para ${(newTable as any).label}`,
      });
    }

    const enriched = this.enrichComanda(updatedComanda);
    this.natsPublisher.publishComandaUpdated(enriched);
    this.wsPublisher.emitComandaUpdated(enriched);
    await this.sync.enqueue('comanda.table_changed', 'Comanda', comandaId, dto);
    return enriched;
  }

  /** Identifica (ou remove, com null) o cliente da comanda. Os benefícios dele entram no fechamento. */
  async setCustomer(comandaId: string, customerId: string | null) {
    const comanda = await this.repo.findById(comandaId);
    if (!comanda) throw new NotFoundException('Comanda não encontrada');
    if (comanda.status === 'CLOSED' || comanda.status === 'CANCELLED') throw new BadRequestException('Comanda encerrada');

    const customer = customerId ? await this.customers.get(customerId) : null;
    if (customer && !customer.active) throw new BadRequestException('Cadastro do cliente está inativo');
    const updated = await this.repo.updateComanda(comandaId, {
      customerId: customer?.id ?? null,
      ...(customer && !comanda.customerName ? { customerName: customer.name.slice(0, 100) } : {}),
    });
    await this.repo.createEvent({
      comandaId, type: 'CUSTOMER',
      description: customer ? `Cliente identificado: ${customer.name}` : 'Identificação do cliente removida',
    });

    const enriched = this.enrichComanda(updated);
    this.natsPublisher.publishComandaUpdated(enriched);
    this.wsPublisher.emitComandaUpdated(enriched);
    await this.sync.enqueue('comanda.customer_changed', 'Comanda', comandaId, { customerId: customer?.id ?? null });
    return enriched;
  }

  async printSummary(comandaId: string) {
    const comanda = await this.repo.findById(comandaId);
    if (!comanda) throw new NotFoundException('Comanda não encontrada');
    try {
      await this.printing.printSummary(comanda);
    } catch (e: any) {
      throw new BadRequestException(`Falha ao imprimir resumo: ${e.message}`);
    }
    return { ok: true };
  }

  async mergeTableComandas(tableId: string) {
    if (!tableId) throw new BadRequestException('Informe a mesa');
    const comandas = await this.repo.findByTableAndStatus(tableId, ['OPEN', 'PREPARING']);
    if (comandas.length < 2) throw new BadRequestException('É preciso ao menos 2 comandas ativas na mesa para juntar');

    const [target, ...rest] = comandas;
    const snapshot = comandas.map((c: any) => ({
      number: c.number, customerName: c.customerName,
      items:  c.items.map((i: any) => ({ name: i.menuItem.name, quantity: i.quantity, unitPrice: i.unitPrice, notes: i.notes })),
      subtotal: c.items.reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0),
    }));

    const mergeNote = `Itens transferidos para comanda #${target.number} (junção de mesa)`;
    const merged    = await this.repo.mergeComandas(target.id, rest.map((c: any) => c.id), mergeNote);

    // Comprovante (não bloqueia)
    this.printing.printMergeReceipt(target.table, snapshot, this.enrichComanda(merged)).catch((err) =>
      this.logger.warn(`Merge receipt print failed: ${err.message}`),
    );

    const enriched = this.enrichComanda(merged);
    this.natsPublisher.publishComandaUpdated(enriched);
    this.wsPublisher.emitComandaUpdated(enriched);
    for (const c of rest) this.wsPublisher.emitComandaUpdated({ ...c, status: 'CANCELLED' });
    await this.sync.enqueue('comanda.merged', 'Comanda', target.id, { tableId, mergedIds: rest.map((c: any) => c.id) });
    return enriched;
  }

  /**
   * Prévia do fechamento (mesmas regras do fechamento, sem gravar nada). Fonte única dos totais para
   * clientes que não devem repetir o cálculo (ex.: PDV mobile).
   */
  async previewClose(comandaId: string, dto: ClosureAdjustments) {
    const comanda = await this.repo.findById(comandaId);
    if (!comanda) throw new NotFoundException('Comanda não encontrada');
    if (comanda.status === 'CLOSED' || comanda.status === 'CANCELLED') throw new BadRequestException('Comanda encerrada');
    const c = await this.computeClosure(comanda, dto);
    return {
      subtotal: c.subtotal, serviceFee: c.surchargeAmount, discount: c.discountAmount,
      voucherCode: c.voucher?.code ?? null, voucherDiscount: c.voucherDiscount,
      partnershipCode: c.partnership?.code ?? null, partnershipDiscount: c.partnershipDiscount,
      loyaltyDiscount: c.loyaltyDiscount,
      loyalty: comanda.customerId ? {
        ...this.loyalty.describe(c.loyaltyPlan, c.loyaltyMembers),
        // Já somados no subtotal; só são gravados na comanda quando ela fecha
        addedItems: c.addedItems.map((i) => ({
          menuItemId: i.menuItemId, quantity: i.quantity, unitPrice: i.unitPrice,
          menuItem: { name: i.menuItem.name, categoryId: i.menuItem.categoryId, chargeServiceFee: i.menuItem.chargeServiceFee },
        })),
      } : null,
      total: c.total, alreadyPaid: c.alreadyPaid, due: c.due, overpaid: c.overpaid,
    };
  }

  /** Junta comandas escolhidas (de qualquer mesa) dentro de `targetId`. As de origem ficam canceladas. */
  async mergeInto(targetId: string, sourceIds: string[], actor?: string) {
    const ids = [...new Set(sourceIds ?? [])].filter((i) => i !== targetId);
    if (!ids.length) throw new BadRequestException('Selecione ao menos uma comanda para juntar');

    const target = await this.repo.findById(targetId);
    if (!target) throw new NotFoundException('Comanda de destino não encontrada');
    const sources: any[] = [];
    for (const id of ids) {
      const c = await this.repo.findById(id);
      if (!c) throw new NotFoundException('Comanda de origem não encontrada');
      sources.push(c);
    }
    for (const c of [target, ...sources] as any[]) {
      if (c.status === 'CLOSED' || c.status === 'CANCELLED') throw new BadRequestException(`Comanda #${c.number} já encerrada`);
    }

    const snapshot = [target, ...sources].map((c: any) => ({
      number: c.number, customerName: c.customerName,
      items:  c.items.map((i: any) => ({ name: i.menuItem.name, quantity: i.quantity, unitPrice: i.unitPrice, notes: i.notes })),
      subtotal: c.items.reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0),
    }));

    const merged = await this.repo.mergeComandas(targetId, ids, `Itens transferidos para comanda #${target.number} (junção)`, actor);

    const freed = new Set<string>(sources.map((c) => c.tableId).filter((t) => t && t !== target.tableId));
    for (const tableId of freed) {
      if ((await this.repo.countActiveByTable(tableId)) === 0) await this.repo.setTableStatus(tableId, 'FREE');
    }
    if (freed.size) await this.redis.invalidateTables();

    this.printing.printMergeReceipt((target as any).table, snapshot, this.enrichComanda(merged)).catch((err) =>
      this.logger.warn(`Merge receipt print failed: ${err.message}`),
    );

    const enriched = this.enrichComanda(merged);
    this.natsPublisher.publishComandaUpdated(enriched);
    this.wsPublisher.emitComandaUpdated(enriched);
    for (const c of sources) this.wsPublisher.emitComandaUpdated({ ...c, status: 'CANCELLED' });
    await this.sync.enqueue('comanda.merged', 'Comanda', targetId, { mergedIds: ids });
    return enriched;
  }

  async closeComanda(comandaId: string, dto: {
    surchargeType?:  string;
    surchargeValue?: number;
    discountType?:   string;
    discountValue?:  number;
    voucherId?:      string;
    partnershipId?:  string;
    closedByGarcomId?: string;
    discountReasonId?: string;
    loyalty?: LoyaltyChoices;
    payments: Array<{ method: string; amount: number; notes?: string }>;
    printReceipt?: boolean;
  }) {
    const comanda = await this.repo.findById(comandaId);
    if (!comanda) throw new NotFoundException('Comanda não encontrada');
    if (comanda.status === 'CLOSED') throw new BadRequestException('Comanda já fechada');
    if (comanda.status === 'CANCELLED') throw new BadRequestException('Comanda cancelada');

    if (dto.closedByGarcomId) {
      const garcom = await this.repo.findGarcomById(dto.closedByGarcomId);
      if (!garcom || !garcom.active) throw new BadRequestException('Garçom responsável pelo fechamento não encontrado');
    }

    if (dto.discountReasonId) {
      const discountReason = await this.repo.findDiscountReasonById(dto.discountReasonId);
      if (!discountReason) throw new BadRequestException('Motivo de desconto não encontrado');
    }

    const { subtotal, voucher, voucherDiscount, partnership, partnershipDiscount, loyaltyDiscount, loyaltyPlan, addedItems, total, alreadyPaid, due } =
      await this.computeClosure(comanda, dto);

    await this.paymentMethods.assertUsable(dto.payments.map((p) => p.method));

    const paid = dto.payments.reduce((s, p) => s + p.amount, 0);
    if (Math.abs(paid - due) > 0.01) {
      throw new BadRequestException(alreadyPaid > 0
        ? `Divergência: informado ${paid.toFixed(2)} vs falta pagar ${due.toFixed(2)} (${alreadyPaid.toFixed(2)} já pagos online)`
        : `Divergência: pago ${paid.toFixed(2)} vs total ${total.toFixed(2)}`);
    }

    const openSession = await this.repo.findOpenCashSession();
    const { comanda: closedComanda, payments: insertedPayments } = await this.repo.closeComandaWithPayments(
      comandaId,
      {
        closureData: {
          status:         'CLOSED',
          closedAt:       new Date(),
          surchargeType:  dto.surchargeType  ?? null,
          surchargeValue: dto.surchargeValue ?? 0,
          discountType:   dto.discountType   ?? null,
          discountValue:  dto.discountValue  ?? 0,
          voucherCode:    voucher?.code       ?? null,
          voucherDiscount,
          partnershipCode:     partnership?.code ?? null,
          partnershipDiscount,
          loyaltyDiscount,
          ...(comanda.customerId ? { loyaltyDetails: { lines: loyaltyPlan.lines, earned: loyaltyPlan.earned } } : {}),
          closedByGarcomId: dto.closedByGarcomId ?? null,
          discountReasonId: dto.discountReasonId ?? null,
        },
        payments: dto.payments.map((p) => ({
          id:            uuidv7(),
          method:        p.method,
          amount:        p.amount,
          notes:         p.notes ?? null,
          cashSessionId: openSession?.id ?? null,
        })),
        addedItems: addedItems.map(({ id, menuItemId, quantity, unitPrice, origin }) => ({ id, menuItemId, quantity, unitPrice, origin })),
        voucherId: dto.voucherId,
        voucherDiscount,
        customerId: comanda.customerId ?? null,
        settle: (tx) => this.loyalty.settle(tx, { id: comandaId, number: comanda.number }, loyaltyPlan),
      },
    );

    if (comanda.tableId) {
      const stillActive = await this.repo.countActiveByTable(comanda.tableId);
      if (stillActive === 0) await this.repo.setTableStatus(comanda.tableId, 'FREE');
      await this.redis.invalidateTables();
    }

    // Recibo, eventos e sync levam todos os pagamentos da venda (online + os do fechamento)
    const allPayments = [...((comanda as any).payments ?? []), ...insertedPayments];
    const enriched = this.enrichComanda({ ...closedComanda, payments: allPayments });

    if (dto.printReceipt !== false) {
      this.printing.printReceipt(closedComanda, allPayments, total).catch((err) =>
        this.logger.warn(`Receipt print failed: ${err.message}`),
      );
    }

    this.natsPublisher.publishComandaClosed(enriched);
    this.wsPublisher.emitComandaClosed(enriched);
    await this.sync.enqueue('comanda.closed', 'Comanda', comandaId, { ...enriched, payments: allPayments, total });
    return { comanda: enriched, payments: allPayments, subtotal, total, alreadyPaid };
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /**
   * Totais do fechamento. Item isento pela fidelidade que não foi lançado entra na conta (o valor dele conta
   * na taxa de serviço), mas só se sair inteiro de graça: nunca cobra do cliente algo que ele não pediu.
   */
  private async computeClosure(comanda: any, dto: ClosureAdjustments) {
    const addedItems = await this.missingBenefitItems(comanda);
    if (addedItems.length) {
      const totals = await this.computeTotals({ ...comanda, items: [...comanda.items, ...addedItems] }, dto);
      const free = addedItems.every((a) => {
        const lines = totals.loyaltyPlan.lines.filter((l) => l.kind === 'RETURN' && l.menuItemId === a.menuItemId);
        return lines.length > 0 && lines.every((l) => l.amount >= a.unitPrice);
      });
      if (free) return { ...totals, addedItems };
    }
    return { ...(await this.computeTotals(comanda, dto)), addedItems: [] as typeof addedItems };
  }

  private async missingBenefitItems(comanda: any) {
    const ids = await this.loyalty.missingItems({ customerId: comanda.customerId ?? null, items: comanda.items, openedAt: comanda.openedAt });
    const items: Array<{ id: string; menuItemId: string; quantity: number; unitPrice: number; origin: string; menuItem: any }> = [];
    for (const menuItemId of ids) {
      const menuItem = await this.repo.findMenuItemById(menuItemId);
      if (!menuItem || !menuItem.available || menuItem.deletedAt) continue;
      items.push({ id: uuidv7(), menuItemId, quantity: 1, unitPrice: Number(menuItem.price), origin: 'Fidelidade', menuItem });
    }
    return items;
  }

  /** Regras de totalização: taxa de serviço, desconto, voucher, parceria e fidelidade. */
  private async computeTotals(comanda: any, dto: ClosureAdjustments) {
    const subtotal       = comanda.items.reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0);
    const serviceFeeBase = this.serviceFeeBase(comanda.items);

    let voucherDiscount = 0;
    let voucher: any    = null;
    if (dto.voucherId) {
      voucher = await this.repo.findVoucherById(dto.voucherId);
      if (!voucher) throw new BadRequestException('Voucher não encontrado');
      const isRecurringVoucher = voucher.status === 'RECURRING';
      if (!isRecurringVoucher && voucher.status !== 'PAID') {
        throw new BadRequestException('Voucher não está disponível para uso');
      }
      if (isRecurringVoucher && voucher.dueDate && new Date(voucher.dueDate) < new Date()) {
        throw new BadRequestException('Voucher recorrente vencido');
      }
      voucherDiscount = this.computeVoucherDiscount(voucher, comanda.items, subtotal);
    }

    let partnershipDiscount = 0;
    let partnership: any     = null;
    if (dto.partnershipId) {
      partnership = await this.repo.findPartnershipById(dto.partnershipId);
      if (!partnership) throw new BadRequestException('Parceria não encontrada');
      this.assertPartnershipUsable(partnership);
      partnershipDiscount = this.computePartnershipDiscount(partnership, comanda.items, subtotal);
    }

    const sv = dto.surchargeValue ?? 0;
    const dv = dto.discountValue  ?? 0;
    const surchargeAmount = sv > 0 && dto.surchargeType ? (dto.surchargeType === 'percent' ? serviceFeeBase * sv / 100 : sv) : 0;
    const discountAmount  = dv > 0 && dto.discountType  ? (dto.discountType  === 'percent' ? subtotal * dv / 100 : dv) : 0;
    const beforeLoyalty = Math.max(0, subtotal + surchargeAmount - discountAmount - voucherDiscount - partnershipDiscount);

    // Comanda aberta só tem pagamento se o cliente pagou online (cardápio digital): não se cobra de novo
    const alreadyPaid = (comanda.payments ?? []).reduce((s: number, p: any) => s + Number(p.amount), 0);

    // Fidelidade por último, sobre o que sobrou: não abate taxa de serviço nem o que já foi pago online
    const netConsumption = Math.max(0, subtotal - discountAmount - voucherDiscount - partnershipDiscount);
    const { plan: loyaltyPlan, members: loyaltyMembers } = await this.loyalty.evaluate({
      customerId: comanda.customerId ?? null, items: comanda.items, openedAt: comanda.openedAt,
      netConsumption, maxDiscount: Math.min(netConsumption, Math.max(0, beforeLoyalty - alreadyPaid)), choices: dto.loyalty,
    });
    const loyaltyDiscount = loyaltyPlan.discount;
    const total = Math.max(0, beforeLoyalty - loyaltyDiscount);
    const due      = Math.max(0, total - alreadyPaid);
    const overpaid = Math.max(0, alreadyPaid - total); // item cancelado depois de pago → estornar

    return { subtotal, surchargeAmount, discountAmount, voucher, voucherDiscount, partnership, partnershipDiscount,
      loyaltyDiscount, loyaltyPlan, loyaltyMembers, total, alreadyPaid, due, overpaid };
  }

  /** Calcula o desconto de um voucher, aplicando suas condições (dia da semana,
   * pedido mínimo, itens específicos) e tipo (percentual ou valor fixo). */
  private computeVoucherDiscount(voucher: any, items: any[], subtotal: number): number {
    if (voucher.minOrderValue != null && subtotal < Number(voucher.minOrderValue)) {
      throw new BadRequestException(
        `Este voucher exige pedido mínimo de ${Number(voucher.minOrderValue).toFixed(2)}`,
      );
    }
    if (voucher.validDaysOfWeek?.length > 0 && !voucher.validDaysOfWeek.includes(new Date().getDay())) {
      throw new BadRequestException('Este voucher não é válido hoje');
    }

    const base = voucher.menuItemIds?.length > 0
      ? items
          .filter((i: any) => voucher.menuItemIds.includes(i.menuItemId))
          .reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0)
      : subtotal;

    const raw = voucher.discountType === 'percent'
      ? base * Number(voucher.amount) / 100
      : Math.min(base, Number(voucher.amount));

    return Math.max(0, Math.min(subtotal, raw));
  }

  /** Confere se a parceria pode ser usada agora: ativa, dentro da validade e das condições de uso. */
  private assertPartnershipUsable(p: any) {
    if (!p.active) throw new BadRequestException('Esta parceria está inativa');
    const now = new Date();
    if (p.startDate && now < new Date(p.startDate)) throw new BadRequestException('Esta parceria ainda não iniciou');
    if (p.endDate) {
      const end = new Date(p.endDate);
      end.setHours(23, 59, 59, 999);
      if (now > end) throw new BadRequestException('Esta parceria está expirada');
    }
    if (p.validDaysOfWeek?.length > 0 && !p.validDaysOfWeek.includes(now.getDay())) {
      throw new BadRequestException('Esta parceria não é válida hoje');
    }
    if (p.startTime && p.endTime) {
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      if (hhmm < p.startTime || hhmm > p.endTime) {
        throw new BadRequestException(`Esta parceria só é válida das ${p.startTime} às ${p.endTime}`);
      }
    }
  }

  /** Soma o desconto de cada cupom ativo da parceria — cada cupom é avaliado
   * independentemente contra os itens do pedido. */
  private computePartnershipDiscount(partnership: any, items: any[], subtotal: number): number {
    let total = 0;
    for (const coupon of partnership.coupons ?? []) {
      if (!coupon.active) continue;
      total += this.computeCouponDiscount(coupon, items, subtotal);
    }
    return Math.max(0, Math.min(subtotal, total));
  }

  // "2 por 1": desconta o valor de 1 unidade quando há 2+ no pedido — uma
  // única vez por pedido, independente da quantidade total (não é por par).
  private computeCouponDiscount(coupon: any, items: any[], subtotal: number): number {
    switch (coupon.type) {
      case 'TWO_FOR_ONE_ITEM': {
        const matching = items.filter((i: any) => i.menuItemId === coupon.menuItemId);
        const qty = matching.reduce((s: number, i: any) => s + i.quantity, 0);
        if (qty < 2) return 0;
        return Number(matching[0]?.unitPrice ?? 0);
      }
      case 'TWO_FOR_ONE_CATEGORY': {
        const matching = items.filter((i: any) => i.menuItem?.categoryId === coupon.categoryId);
        const qty = matching.reduce((s: number, i: any) => s + i.quantity, 0);
        if (qty < 2) return 0;
        return Math.min(...matching.map((i: any) => Number(i.unitPrice)));
      }
      case 'ITEM_DISCOUNT': {
        const found = items.find((i: any) => i.menuItemId === coupon.menuItemId);
        if (!found) return 0;
        const base = Number(found.unitPrice);
        const raw = coupon.discountType === 'percent' ? (base * Number(coupon.amount)) / 100 : Math.min(base, Number(coupon.amount));
        return Math.max(0, raw);
      }
      case 'ORDER_DISCOUNT': {
        if (coupon.minOrderValue != null && subtotal < Number(coupon.minOrderValue)) return 0;
        const raw = coupon.discountType === 'percent' ? (subtotal * Number(coupon.amount)) / 100 : Number(coupon.amount);
        return Math.max(0, raw);
      }
      default:
        return 0;
    }
  }

  private serviceFeeBase(items: any[]): number {
    return (items ?? []).reduce((s: number, i: any) => {
      return (i.menuItem?.chargeServiceFee !== false) ? s + Number(i.unitPrice) * i.quantity : s;
    }, 0);
  }

  private enrichComanda(comanda: any) {
    const subtotal       = (comanda.items ?? []).reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0);
    const serviceFeeBase = this.serviceFeeBase(comanda.items);
    let total = subtotal;
    const sv = Number(comanda.surchargeValue ?? 0);
    const dv = Number(comanda.discountValue  ?? 0);
    const vv = Number(comanda.voucherDiscount ?? 0);
    const pv = Number(comanda.partnershipDiscount ?? 0);
    const lv = Number(comanda.loyaltyDiscount ?? 0);
    if (sv > 0 && comanda.surchargeType) total += comanda.surchargeType === 'percent' ? serviceFeeBase * sv / 100 : sv;
    if (dv > 0 && comanda.discountType)  total -= comanda.discountType  === 'percent' ? subtotal       * dv / 100 : dv;
    if (vv > 0) total -= vv;
    if (pv > 0) total -= pv;
    if (lv > 0) total -= lv;
    return { ...comanda, subtotal, total: Math.max(0, total), serviceFeeBase };
  }
}
