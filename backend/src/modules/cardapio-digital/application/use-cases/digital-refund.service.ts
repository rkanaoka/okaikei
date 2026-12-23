import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { OrdersService } from '@/modules/ponto-de-venda/application/use-cases/orders.service';
import { DIGITAL_PAYMENT_PROVIDERS, DigitalPaymentProvider } from '../contracts/digital-payment-provider.port';
import { EnrichedOrderItem } from './cardapio-order-writer.service';

// Exclusão de item pago online: primeiro o dinheiro volta ao cliente pelo provedor, só depois o
// item sai da comanda. Repetir após uma falha nunca devolve duas vezes: antes de estornar,
// compara o que o provedor já devolveu com o que está registrado aqui.

const cents = (v: unknown) => Math.round(Number(v) * 100);
const brl = (c: number) => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`;

@Injectable()
export class DigitalRefundService {
  private readonly logger = new Logger(DigitalRefundService.name);
  private readonly providers: Map<string, DigitalPaymentProvider>;
  /** Pagamentos com estorno em andamento (dois terminais ao mesmo tempo). */
  private readonly busy = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    @Inject(DIGITAL_PAYMENT_PROVIDERS) providers: DigitalPaymentProvider[],
  ) {
    this.providers = new Map(providers.map((p) => [p.id, p]));
  }

  /** Quanto volta para o cliente se o item for excluído (item + taxa de serviço paga sobre ele). */
  async preview(comandaId: string, itemId: string) {
    const q = await this.quote(comandaId, itemId);
    return { amount: q.total / 100, serviceFee: q.fee / 100 };
  }

  async refundAndRemove(
    comandaId: string, itemId: string, dto: { reasonId: string; garcomId: string }, authorizedBy: string,
  ) {
    // Valida motivo/garçom/comanda ANTES de mexer em dinheiro
    await this.orders.findRemovableItem(comandaId, itemId, dto);
    const { record } = await this.quote(comandaId, itemId);
    if (this.busy.has(record.id)) throw new ConflictException('Já há um estorno deste pagamento em andamento.');
    this.busy.add(record.id);
    try {
      const q = await this.quote(comandaId, itemId); // recalcula já com o pagamento travado
      const provider = this.providers.get(q.record.provider);
      if (!provider) throw new BadRequestException(`Integração de pagamento "${q.record.provider}" indisponível.`);
      const paymentRef = q.record.providerPaymentId!;

      let refundRef: string | null = null;
      let sent = 0;
      try {
        // Já devolvido no provedor e não registrado aqui (painel do Stripe, ou tentativa anterior)
        const outside = Math.max(0, await provider.refundedCents(paymentRef) - cents(q.record.refundedAmount));
        sent = Math.max(0, q.total - outside);
        if (sent > 0) {
          ({ refundId: refundRef } = await provider.refund({
            providerPaymentId: paymentRef, amountCents: sent, idempotencyKey: `bodogami-refund-${itemId}-${sent}`,
          }));
        }
      } catch (err: any) {
        this.logger.error(`Estorno do item ${itemId} (pagamento ${q.record.id}) falhou: ${err?.message}`);
        throw new BadRequestException(
          `O estorno não foi confirmado e o item continua na comanda: ${err?.message ?? 'erro no provedor'}`,
        );
      }

      try {
        const comanda = await this.orders.removeRefundedItem(comandaId, itemId, dto, {
          digitalPaymentId: q.record.id, amount: q.total / 100, serviceFee: q.fee / 100, ref: refundRef, authorizedBy,
        });
        this.logger.log(`Estorno ${brl(q.total)} (enviado agora ${brl(sent)}) item ${itemId}, comanda ${comandaId}, por ${authorizedBy}`);
        return { comanda, refunded: q.total / 100, sentNow: sent / 100 };
      } catch (err: any) {
        this.logger.error(`ESTORNO FEITO (${brl(q.total)}, ${refundRef}) mas o item ${itemId} não foi excluído: ${err?.message}`);
        throw new ConflictException(
          `O estorno de ${brl(q.total)} foi feito, mas o item não foi excluído (${err?.message}). ` +
          'Tente excluir de novo: o valor não é devolvido duas vezes.',
        );
      }
    } finally {
      this.busy.delete(record.id);
    }
  }

  private async quote(comandaId: string, itemId: string) {
    const item = await this.orders.findOpenComandaItem(comandaId, itemId);
    if (!item.digitalPaymentId) throw new BadRequestException('Este item não foi pago online: exclua normalmente.');
    const record = await this.prisma.digitalPayment.findUnique({ where: { id: item.digitalPaymentId } });
    if (!record || record.status !== 'PAID' || !record.providerPaymentId) {
      throw new BadRequestException('Pagamento online deste item não encontrado. Confira no painel do provedor.');
    }

    const paidItems = record.items as unknown as EnrichedOrderItem[];
    const charges = (i: { chargeServiceFee?: boolean }) => i.chargeServiceFee !== false;
    const itemCents = cents(item.unitPrice) * item.quantity;
    const feeBase = paidItems.filter(charges).reduce((s, i) => s + cents(i.unitPrice) * i.quantity, 0);
    const paidItem = paidItems.find((i) => i.menuItemId === item.menuItemId) ?? item.menuItem;
    let fee = feeBase > 0 && charges(paidItem) ? Math.round(cents(record.serviceFee) * itemCents / feeBase) : 0;

    const remaining = cents(record.amount) - cents(record.refundedAmount);
    let total = Math.min(itemCents + fee, remaining);
    // Último item do pagamento leva os centavos do arredondamento da taxa
    const others = await this.prisma.comandaItem.count({
      where: { digitalPaymentId: record.id, id: { not: item.id } },
    });
    if (others === 0 && Math.abs(remaining - total) <= paidItems.length) total = remaining;
    fee = Math.max(0, total - itemCents);

    if (total <= 0) throw new BadRequestException('Este pagamento já foi estornado por inteiro.');
    return { record, total, fee };
  }
}
