import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import {
  DIGITAL_PAYMENT_PROVIDERS, DigitalPaymentProvider, ProviderPaymentStatus,
} from '../contracts/digital-payment-provider.port';
import { DigitalPaymentSettingsService } from './digital-payment-settings.service';
import { CardapioOrderWriterService, EnrichedOrderItem } from './cardapio-order-writer.service';

// Pagamento digital do cardápio digital: o pedido de uma mesa configurada para pagamento
// antecipado NÃO vira comanda na hora. Fica em `digital_payments` até o provedor aprovar;
// só então a comanda/itens são criados, o pagamento é lançado e o pedido vai para a cozinha.
//
// Confirmação por dois caminhos (o que chegar primeiro): webhook do provedor (via VPS) e a
// consulta do app ao voltar do checkout. Os dois relêem o estado no provedor e disputam um
// "claim" atômico (PENDING → PROCESSING), então o pedido nunca é enviado em dobro.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** PROCESSING parado há mais que isso (processo caiu no meio) pode ser retomado. */
const STALE_PROCESSING_MS = 2 * 60 * 1000;
/** Intervalo da conferência automática dos pagamentos em aberto. */
const SWEEP_MS = 15_000;
/** Só confere checkouts recentes (o Stripe encerra a sessão em no máximo 24h). */
const SWEEP_WINDOW_MS = 26 * 60 * 60 * 1000;

export type PublicPaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'CANCELED' | 'EXPIRED';

export interface PaymentRequiredResponse {
  paymentRequired: true;
  paymentId: string;
  checkoutUrl: string;
  /** Total cobrado (itens + taxa de serviço). */
  amount: number;
  subtotal: number;
  serviceFee: number;
  /** % da taxa sugerida; null = taxa desligada no admin. */
  serviceFeePercent: number | null;
  expiresAt: string;
  provider: string;
}

/** Comanda paga online com taxa → gorjeta em valor fixo (somando o que já foi pago antes). */
async function applyPaidServiceFee(
  tx: Prisma.TransactionClient,
  comandaId: string,
  fee: number,
) {
  const c = await tx.comanda.findUnique({ where: { id: comandaId }, select: { surchargeType: true, surchargeValue: true } });
  if (!c) return;
  // Percentual definido pelo operador: não mexe (o caixa decide)
  if (c.surchargeType && c.surchargeType !== 'fixed') return;
  const current = c.surchargeType === 'fixed' ? Number(c.surchargeValue ?? 0) : 0;
  await tx.comanda.update({
    where: { id: comandaId },
    data: { surchargeType: 'fixed', surchargeValue: Math.round((current + fee) * 100) / 100 },
  });
}

function fmtPercent(p: number): string {
  return `${String(Math.round(p * 100) / 100).replace('.', ',')}%`;
}

const FINAL_MESSAGES: Record<Exclude<PublicPaymentStatus, 'PENDING' | 'PAID'>, string> = {
  FAILED:   'O pagamento não foi aprovado. Seu pedido NÃO foi enviado para a cozinha.',
  CANCELED: 'Pagamento cancelado. Seu pedido NÃO foi enviado para a cozinha.',
  EXPIRED:  'O tempo para pagar acabou. Seu pedido NÃO foi enviado para a cozinha.',
};

@Injectable()
export class DigitalPaymentService {
  private readonly logger = new Logger(DigitalPaymentService.name);
  private readonly providers: Map<string, DigitalPaymentProvider>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: DigitalPaymentSettingsService,
    private readonly writer: CardapioOrderWriterService,
    @Inject(DIGITAL_PAYMENT_PROVIDERS) providers: DigitalPaymentProvider[],
  ) {
    this.providers = new Map(providers.map((p) => [p.id, p]));
  }

  listProviders() {
    return [...this.providers.values()].map((p) => ({ id: p.id, label: p.label }));
  }

  private provider(id: string): DigitalPaymentProvider {
    const p = this.providers.get(id);
    if (!p) throw new BadRequestException(`Integração de pagamento "${id}" indisponível.`);
    return p;
  }

  async testConnection(providerId?: string) {
    const s = await this.settings.getEffective();
    return this.provider(providerId || s.provider).testConnection();
  }

  // ── Início: cria o registro e o checkout no provedor ──────────────────────

  async start(d: {
    kind: 'NEW' | 'ADD';
    comandaId?: string | null;
    table: { id: string; label?: string } | null;
    customerName: string | null;
    items: EnrichedOrderItem[];
    returnUrl?: string;
    /**
     * Escolha do cliente sobre a taxa sugerida: true = manteve, false = desmarcou,
     * undefined = o app não exibiu a taxa (versão antiga/config desatualizada) → não cobra.
     * A taxa só é cobrada com `true`, ou seja, nunca sem o cliente ter visto.
     */
    serviceFee?: boolean;
  }): Promise<PaymentRequiredResponse> {
    const s = await this.settings.getEffective();
    const provider = this.provider(s.provider);

    const baseUrl = this.resolveReturnUrl(s.appUrl, d.returnUrl);
    const itemsCents = d.items.reduce((sum, i) => sum + Math.round(i.unitPrice * 100) * i.quantity, 0);
    // Taxa de serviço sugerida (admin) — base = itens com chargeServiceFee, como no caixa.
    // serviceFeePercent fica gravado mesmo quando o cliente desmarca: assim a comanda sabe que
    // a taxa foi oferecida e recusada (e o caixa não cobra de novo).
    const serviceFeePercent = d.serviceFee === undefined ? null : await this.settings.serviceFeePercent();
    const feeBaseCents = d.items
      .filter((i) => i.chargeServiceFee !== false)
      .reduce((sum, i) => sum + Math.round(i.unitPrice * 100) * i.quantity, 0);
    const feeCents = serviceFeePercent != null && d.serviceFee === true
      ? Math.round(feeBaseCents * serviceFeePercent / 100)
      : 0;
    const totalCents = itemsCents + feeCents;
    if (itemsCents < 100) {
      // Mínimo do Stripe para BRL é R$ 0,50; abaixo de R$ 1 nem vale cobrar online
      throw new BadRequestException('Valor mínimo para pagamento online: R$ 1,00. Chame o atendente.');
    }

    const id = uuidv7();
    const expiresAt = new Date(Date.now() + s.checkoutMinutes * 60 * 1000);
    await this.prisma.digitalPayment.create({
      data: {
        id,
        provider: provider.id,
        kind: d.kind,
        comandaId: d.comandaId ?? null,
        tableId: d.table?.id ?? null,
        customerName: d.customerName,
        items: d.items as any,
        amount: totalCents / 100,
        serviceFee: feeCents / 100,
        serviceFeePercent,
        currency: 'brl',
        expiresAt,
      },
    });

    try {
      const lines = d.items.map((i) => ({
        name: i.notes ? `${i.name ?? 'Item'} (${i.notes})` : (i.name ?? 'Item'),
        quantity: i.quantity,
        unitAmountCents: Math.round(i.unitPrice * 100),
      }));
      if (feeCents > 0) {
        lines.push({ name: `Taxa de serviço (${fmtPercent(serviceFeePercent!)}) — opcional`, quantity: 1, unitAmountCents: feeCents });
      }
      const checkout = await provider.createCheckout({
        paymentId: id,
        currency: 'brl',
        totalCents,
        lines,
        successUrl: `${baseUrl}/?pagamento=${id}`,
        cancelUrl: `${baseUrl}/?pagamento=${id}&cancelado=1`,
        expiresAt,
        description: `Bodogami — pedido do cardápio digital${d.table?.label ? ` (${d.table.label})` : ''}`,
      });
      await this.prisma.digitalPayment.update({
        where: { id },
        data: { providerRef: checkout.providerRef, checkoutUrl: checkout.checkoutUrl },
      });
      return {
        paymentRequired: true,
        paymentId: id,
        checkoutUrl: checkout.checkoutUrl,
        amount: totalCents / 100,
        subtotal: itemsCents / 100,
        serviceFee: feeCents / 100,
        serviceFeePercent,
        expiresAt: expiresAt.toISOString(),
        provider: provider.id,
      };
    } catch (err: any) {
      this.logger.error(`Falha ao criar checkout (${provider.id}) do pagamento ${id}: ${err?.message}`);
      await this.prisma.digitalPayment.update({
        where: { id },
        data: { status: 'FAILED', failureReason: String(err?.message ?? 'erro').slice(0, 300) },
      }).catch(() => undefined);
      throw new BadRequestException(
        'Não foi possível iniciar o pagamento online. Seu pedido NÃO foi enviado — tente novamente ou chame o atendente.',
      );
    }
  }

  private resolveReturnUrl(configured: string, fromApp?: string): string {
    if (configured) return configured;
    const url = String(fromApp ?? '').trim().replace(/\/+$/, '');
    if (/^https:\/\/[^\s/?#]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) return url;
    throw new BadRequestException('Pagamento online sem endereço de retorno configurado. Chame o atendente.');
  }

  // ── Consulta / cancelamento (app) ─────────────────────────────────────────

  async getStatus(id: string) {
    const record = await this.find(id);
    const updated = await this.reconcile(record);
    return this.toPublic(updated);
  }

  async cancel(id: string) {
    const record = await this.find(id);
    if (record.status === 'PENDING' && record.providerRef) {
      await this.provider(record.provider).cancel(record.providerRef).catch(() => undefined);
    }
    // Relê no provedor: se o pagamento entrou antes do cancelamento, o pedido segue normalmente
    let updated = await this.reconcile(record);
    if (updated.status === 'PENDING') {
      await this.prisma.digitalPayment.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CANCELED', failureReason: 'Cancelado pelo cliente.' },
      });
      updated = await this.find(id);
    }
    return this.toPublic(updated);
  }

  // ── Webhook (via VPS) ─────────────────────────────────────────────────────

  async handleWebhook(providerId: string, rawBody: string, signature: string) {
    const notice = await this.provider(providerId).parseWebhook(rawBody, signature);
    if (!notice) return { received: true, ignored: true };
    const record = await this.prisma.digitalPayment.findFirst({
      where: notice.paymentId && UUID_RE.test(notice.paymentId)
        ? { id: notice.paymentId }
        : { providerRef: notice.providerRef ?? '__none__' },
    });
    if (!record) {
      // Checkout de outra origem na mesma conta Stripe: responde 200 para não gerar reenvios
      return { received: true, ignored: true };
    }
    const updated = await this.reconcile(record);
    return { received: true, status: this.toPublic(updated).status };
  }

  // ── Conferência automática ────────────────────────────────────────────────

  private sweeping = false;

  /**
   * O pedido não pode depender de o celular voltar ao app: no Pix o cliente sai para o app do
   * banco e o iOS pode descartar a aba. Vale também sem webhook configurado.
   */
  @Interval(SWEEP_MS)
  async reconcileOpenPayments() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const rows = await this.prisma.digitalPayment.findMany({
        where: {
          status: { in: ['PENDING', 'PROCESSING'] },
          providerRef: { not: null },
          createdAt: { gte: new Date(Date.now() - SWEEP_WINDOW_MS) },
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });
      for (const record of rows) await this.reconcile(record);
    } catch (err: any) {
      this.logger.warn(`Conferência automática de pagamentos falhou: ${err?.message}`);
    } finally {
      this.sweeping = false;
    }
  }

  // ── Núcleo ────────────────────────────────────────────────────────────────

  private async find(id: string) {
    if (!UUID_RE.test(id ?? '')) throw new NotFoundException('Pagamento não encontrado.');
    const record = await this.prisma.digitalPayment.findUnique({ where: { id } });
    if (!record) throw new NotFoundException('Pagamento não encontrado.');
    return record;
  }

  /** Atualiza o registro com o estado real no provedor; aprovado → envia o pedido. */
  private async reconcile(record: Awaited<ReturnType<DigitalPaymentService['find']>>) {
    const open = record.status === 'PENDING'
      || (record.status === 'PROCESSING' && Date.now() - record.updatedAt.getTime() > STALE_PROCESSING_MS);
    if (!open || !record.providerRef) return record;

    let st: ProviderPaymentStatus;
    try {
      st = await this.provider(record.provider).getStatus(record.providerRef);
    } catch (err: any) {
      this.logger.warn(`Não foi possível consultar o pagamento ${record.id}: ${err?.message}`);
      return record;
    }

    if (st.state === 'PAID') {
      const expectedCents = Math.round(Number(record.amount) * 100);
      if (st.amountCents != null && st.amountCents !== expectedCents) {
        this.logger.error(`Pagamento ${record.id}: valor pago ${st.amountCents} ≠ pedido ${expectedCents}. Pedido NÃO enviado.`);
        await this.prisma.digitalPayment.updateMany({
          where: { id: record.id, status: { in: ['PENDING', 'PROCESSING'] } },
          data: { status: 'FAILED', providerPaymentId: st.providerPaymentId ?? null, failureReason: 'Valor pago diferente do pedido — verificar no Stripe.' },
        });
        return this.find(record.id);
      }
      await this.finalizePaid(record, st);
      return this.find(record.id);
    }

    if (st.state === 'FAILED' || st.state === 'EXPIRED' || st.state === 'CANCELED') {
      // Sessão "expirada" antes do prazo foi encerrada por alguém (botão Cancelar do app), não venceu.
      // A folga cobre o Stripe arredondar o prazo para o segundo anterior.
      const canceled = st.state === 'EXPIRED' && Date.now() < record.expiresAt.getTime() - 5_000;
      const reason = [canceled ? 'Cancelado pelo cliente.' : st.failureReason, st.declineReason].filter(Boolean).join(' ');
      await this.prisma.digitalPayment.updateMany({
        where: { id: record.id, status: 'PENDING' },
        data: {
          status: canceled ? 'CANCELED' : st.state,
          providerPaymentId: st.providerPaymentId ?? null,
          failureReason: reason.slice(0, 300) || null,
        },
      });
      return this.find(record.id);
    }
    return record;
  }

  /** Pagamento aprovado: cria comanda/itens + lança o pagamento (transação) e envia à cozinha. */
  private async finalizePaid(record: Awaited<ReturnType<DigitalPaymentService['find']>>, st: ProviderPaymentStatus) {
    // Claim atômico: só um caminho (webhook ou consulta do app) segue adiante
    const claim = await this.prisma.digitalPayment.updateMany({
      where: {
        id: record.id,
        OR: [
          { status: 'PENDING' },
          { status: 'PROCESSING', updatedAt: { lt: new Date(Date.now() - STALE_PROCESSING_MS) } },
        ],
      },
      data: { status: 'PROCESSING', providerPaymentId: st.providerPaymentId ?? null },
    });
    if (claim.count === 0) return;

    const items = (record.items as unknown as EnrichedOrderItem[]).map((i) => ({ ...i, id: uuidv7() }));
    let comandaId = record.kind === 'ADD' ? record.comandaId : null;
    let event: 'created' | 'updated' = 'updated';

    try {
      // Itens extras: se a comanda foi fechada enquanto o cliente pagava, abre outra (já está pago)
      if (comandaId) {
        const c = await this.prisma.comanda.findUnique({ where: { id: comandaId }, select: { status: true } });
        if (!c || (c.status !== 'OPEN' && c.status !== 'PREPARING')) comandaId = null;
      }
      if (!comandaId) { comandaId = uuidv7(); event = 'created'; }

      const methodCode = record.provider.toUpperCase();
      await this.prisma.paymentMethodConfig.upsert({
        where: { code: methodCode },
        update: {},
        create: {
          code: methodCode,
          label: `${this.provider(record.provider).label} (cardápio digital)`,
          description: 'Pagamento online feito pelo cliente no cardápio digital.',
          color: '#635BFF',
          sortOrder: 99,
        },
      });

      const finalComandaId = comandaId;
      await this.prisma.$transaction(async (tx) => {
        if (event === 'created') {
          await this.writer.createComanda(tx, {
            comandaId: finalComandaId,
            table: record.tableId ? { id: record.tableId } : null,
            customerName: record.customerName,
            notes: null,
            items,
          }, record.id);
        } else {
          await this.writer.insertItems(tx, finalComandaId, items, record.id);
        }
        // Taxa oferecida no pagamento online → registra na comanda o que o cliente pagou de
        // taxa (0 se desmarcou), para o caixa não cobrar de novo e o acerto dos garçons bater
        if (record.serviceFeePercent != null) {
          await applyPaidServiceFee(tx, finalComandaId, Number(record.serviceFee));
        }
        await tx.payment.create({
          data: {
            comandaId: finalComandaId,
            method: methodCode,
            amount: record.amount,
            digitalPaymentId: record.id,
            notes: `Cardápio digital · ${st.providerPaymentId ?? record.providerRef}`.slice(0, 200),
          },
        });
        await tx.digitalPayment.update({
          where: { id: record.id },
          data: { status: 'PAID', paidAt: new Date(), comandaId: finalComandaId, failureReason: null },
        });
      });
    } catch (err: any) {
      // Volta para PENDING: a próxima consulta/webhook tenta de novo (o dinheiro já foi recebido)
      this.logger.error(`Pagamento ${record.id} aprovado, mas falhou ao gravar o pedido: ${err?.message}`);
      await this.prisma.digitalPayment.update({
        where: { id: record.id },
        data: { status: 'PENDING', failureReason: `Aprovado; erro ao gravar pedido: ${String(err?.message).slice(0, 200)}` },
      }).catch(() => undefined);
      return;
    }

    try {
      if (event === 'created') await this.writer.markTableOccupied(record.tableId);
      await this.writer.dispatchToKitchen(comandaId, items.map((i) => i.id), event);
    } catch (err: any) {
      this.logger.error(`Pagamento ${record.id}: pedido gravado, mas falhou o envio à produção: ${err?.message}`);
    }
  }

  private toPublic(r: Awaited<ReturnType<DigitalPaymentService['find']>>) {
    const status: PublicPaymentStatus = r.status === 'PROCESSING' ? 'PENDING' : (r.status as PublicPaymentStatus);
    return {
      id: r.id,
      status,
      kind: r.kind,
      amount: Number(r.amount),
      serviceFee: Number(r.serviceFee),
      serviceFeePercent: r.serviceFeePercent != null ? Number(r.serviceFeePercent) : null,
      comandaToken: status === 'PAID' ? r.comandaId : null,
      checkoutUrl: status === 'PENDING' && r.expiresAt.getTime() > Date.now() ? r.checkoutUrl : null,
      message: status === 'PAID'
        ? 'Pagamento aprovado! Seu pedido foi enviado para a cozinha.'
        : status === 'PENDING'
          ? 'Aguardando a confirmação do pagamento. O pedido só vai para a cozinha depois da aprovação.'
          : FINAL_MESSAGES[status],
    };
  }

  private async tableLabels(rows: Array<{ tableId: string | null }>) {
    const ids = [...new Set(rows.map((r) => r.tableId).filter(Boolean))] as string[];
    const tables = await this.prisma.table.findMany({ where: { id: { in: ids } }, select: { id: true, label: true } });
    return new Map(tables.map((t) => [t.id, t.label]));
  }

  /**
   * Admin › Relatórios › Pedidos: pedidos online do período que não viraram venda (os PAID já são comandas).
   * Só lê o banco — não consulta o provedor. `from`/`to` = yyyy-mm-dd no horário de Brasília.
   */
  async listUnfinished(from?: string, to?: string) {
    const day = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    const gte = day(from) ? new Date(`${from}T00:00:00.000-03:00`) : undefined;
    const lte = day(to) ? new Date(`${to}T23:59:59.999-03:00`) : undefined;
    const rows = await this.prisma.digitalPayment.findMany({
      where: { status: { not: 'PAID' }, createdAt: { gte, lte } },
      orderBy: { createdAt: 'desc' },
    });
    const labelById = await this.tableLabels(rows);
    return rows.map((r) => {
      let status = r.status;
      if (status === 'PENDING' || status === 'PROCESSING') {
        // Aprovado mas não gravado = dinheiro recebido sem pedido; vencido sem retorno = ninguém confirmou o desfecho
        if (r.failureReason?.startsWith('Aprovado')) status = 'ERROR';
        else status = r.expiresAt.getTime() < Date.now() ? 'UNCONFIRMED' : 'PENDING';
      }
      return {
        id: r.id,
        status,
        kind: r.kind,
        amount: Number(r.amount),
        serviceFee: Number(r.serviceFee),
        customerName: r.customerName,
        table: r.tableId ? labelById.get(r.tableId) ?? null : null,
        items: r.items as unknown as EnrichedOrderItem[],
        failureReason: r.failureReason,
        providerPaymentId: r.providerPaymentId,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  /** Admin: últimos pagamentos digitais (conferência). */
  async listRecent(limit = 50) {
    const rows = await this.prisma.digitalPayment.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
    });
    const labelById = await this.tableLabels(rows);
    return rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      status: r.status,
      kind: r.kind,
      amount: Number(r.amount),
      serviceFee: Number(r.serviceFee),
      customerName: r.customerName,
      table: r.tableId ? labelById.get(r.tableId) ?? null : null,
      comandaId: r.comandaId,
      providerPaymentId: r.providerPaymentId,
      failureReason: r.failureReason,
      createdAt: r.createdAt.toISOString(),
      paidAt: r.paidAt?.toISOString() ?? null,
    }));
  }
}
