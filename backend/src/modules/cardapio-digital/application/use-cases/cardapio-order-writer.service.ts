import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { RedisService } from '@/shared/infrastructure/cache/redis.service';
import { WEBSOCKET_PUBLISHER_PORT, WebSocketPublisherPort } from '@/shared/application/contracts/websocket-publisher.port';
import { PrintingService } from '@/modules/ponto-de-venda/application/use-cases/printing.service';
import { OrdersService } from '@/modules/ponto-de-venda/application/use-cases/orders.service';

/** Item já validado e com preço calculado no servidor. */
export interface EnrichedOrderItem {
  id: string;
  menuItemId: string;
  name?: string;
  quantity: number;
  unitPrice: number;
  notes: string | null;
  /** false = item fora da base da taxa de serviço (MenuItem.chargeServiceFee). */
  chargeServiceFee?: boolean;
}

type Db = PrismaService | Prisma.TransactionClient;

// Gravação de pedidos do cardápio digital (comanda nova / itens extras) e envio para produção.
// Compartilhado entre o pedido direto (CardapioDigitalService) e o pedido pago
// (DigitalPaymentService, que grava dentro de uma transação junto com o pagamento).
@Injectable()
export class CardapioOrderWriterService {
  private readonly logger = new Logger(CardapioOrderWriterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly printing: PrintingService,
    private readonly orders: OrdersService,
    private readonly redis: RedisService,
    @Inject(WEBSOCKET_PUBLISHER_PORT) private readonly wsPublisher: WebSocketPublisherPort,
  ) {}

  async createComanda(
    db: Db,
    d: { comandaId: string; table: { id: string } | null; customerName: string | null; notes: string | null; items: EnrichedOrderItem[] },
    digitalPaymentId?: string,
  ) {
    await db.comanda.create({
      data: { id: d.comandaId, tableId: d.table?.id ?? null, customerName: d.customerName, notes: d.notes },
    });
    await this.insertItems(db, d.comandaId, d.items, digitalPaymentId);
  }

  async insertItems(db: Db, comandaId: string, items: EnrichedOrderItem[], digitalPaymentId?: string) {
    await db.comandaItem.createMany({
      data: items.map((it) => ({
        id: it.id,
        comandaId,
        menuItemId: it.menuItemId,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        notes: it.notes,
        status: 'PENDING' as any,
        origin: 'Cardápio digital',
        digitalPaymentId: digitalPaymentId ?? null,
      })),
    });
  }

  async markTableOccupied(tableId: string | null | undefined) {
    if (!tableId) return;
    await this.prisma.table.update({ where: { id: tableId }, data: { status: 'OCCUPIED' as any } });
    await this.redis.invalidateTables();
  }

  // Mesmo efeito de OrdersService.addItems para pedidos do PDV: imprime nas
  // impressoras de produção (cozinha/bar/... conforme printCategories), marca
  // os itens como SENT, passa a comanda para PREPARING e avisa os terminais
  // via WebSocket. Falha de impressão não derruba o pedido do cliente.
  async dispatchToKitchen(comandaId: string, itemIds: string[], event: 'created' | 'updated') {
    const comanda = await this.prisma.comanda.update({
      where:   { id: comandaId },
      data:    { status: 'PREPARING' as any },
      include: { table: true, user: { select: { id: true, name: true } } },
    });
    const items = await this.prisma.comandaItem.findMany({
      where:   { id: { in: itemIds } },
      include: { menuItem: true },
    });

    this.printing.printOrderItems(comanda, items).catch((err) =>
      this.logger.warn(`Falha ao imprimir pedido do cardápio digital (comanda ${comandaId}): ${err.message}`),
    );
    await this.prisma.comandaItem.updateMany({
      where: { id: { in: itemIds } },
      data:  { status: 'SENT' as any, sentAt: new Date() },
    });

    try {
      const enriched = await this.orders.getComanda(comandaId);
      if (event === 'created') this.wsPublisher.emitComandaCreated(enriched);
      else this.wsPublisher.emitComandaUpdated(enriched);
    } catch (err: any) {
      this.logger.warn(`Falha ao notificar terminais (comanda ${comandaId}): ${err.message}`);
    }
  }
}
