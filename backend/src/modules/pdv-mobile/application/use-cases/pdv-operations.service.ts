import { BadRequestException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ClosureAdjustments, OrdersService } from '@/modules/ponto-de-venda/application/use-cases/orders.service';
import { TablesService } from '@/modules/ponto-de-venda/application/use-cases/tables.service';
import { VouchersService } from '@/modules/ponto-de-venda/application/use-cases/vouchers.service';
import { PartnershipsService } from '@/modules/ponto-de-venda/application/use-cases/partnerships.service';
import { GarconsService } from '@/modules/ponto-de-venda/application/use-cases/garcons.service';
import { ReasonsService } from '@/modules/ponto-de-venda/application/use-cases/reasons.service';
import { PaymentMethodsService } from '@/modules/ponto-de-venda/application/use-cases/payment-methods.service';
import { PDV_OPERATION_REPOSITORY_PORT, PdvOperationRepositoryPort } from '@/modules/pdv-mobile/domain/repositories/pdv-operation-repository.port';
import { AttemptLimiter } from '@/modules/pdv-mobile/application/use-cases/attempt-limiter';
import type { PdvUser } from '@/modules/pdv-mobile/application/use-cases/pdv-auth.service';

/** Gorjeta compulsória padrão (igual à tela do Caixa). */
const DEFAULT_SERVICE_FEE = { type: 'percent', value: 10 };
const ACTIVE = ['OPEN', 'PREPARING'];

export interface DiscountInput {
  type?: string;
  value?: number;
  /** Motivo cadastrado no Admin. Quando informado, tipo e valor são os do motivo. */
  reasonId?: string | null;
}

export interface Adjustments {
  serviceFee?: boolean;
  discount?: DiscountInput | null;
  voucherCode?: string | null;
  partnershipCode?: string | null;
}

export interface CloseInput extends Adjustments {
  garcomCode: string;
  /** Código do garçom que autorizou retirar a taxa de serviço (obrigatório quando serviceFee = false). */
  serviceFeeGarcomCode?: string;
  /** Código do garçom que autorizou o desconto (obrigatório quando houver desconto). */
  discountGarcomCode?: string;
  voucherPassword?: string;
  voucherGarcomCode?: string;
  partnershipGarcomCode?: string;
  payments: Array<{ method: string; amount: number }>;
  printReceipt?: boolean;
}

type Garcom = { id: string; code: string; name: string };

/**
 * Casos de uso do pdvmobile-app. Não tem regra de venda própria: reaproveita os services do PDV e
 * acrescenta o que o acesso remoto exige — TODA operação precisa do código de um garçom ativo,
 * conferido no servidor, e fica registrada.
 */
@Injectable()
export class PdvOperationsService {
  private readonly logger = new Logger(PdvOperationsService.name);
  private readonly garcomAttempts  = new AttemptLimiter(8, 10 * 60_000, 'Muitos códigos de garçom incorretos.');
  private readonly voucherAttempts = new AttemptLimiter(8, 10 * 60_000, 'Muitas tentativas de voucher.');

  constructor(
    private readonly orders: OrdersService,
    private readonly tables: TablesService,
    private readonly vouchers: VouchersService,
    private readonly partnerships: PartnershipsService,
    private readonly garcons: GarconsService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly reasons: ReasonsService,
    @Inject(PDV_OPERATION_REPOSITORY_PORT) private readonly log: PdvOperationRepositoryPort,
  ) {}

  // ── Leitura ──────────────────────────────────────────────────────────────

  async listOpenComandas() {
    const lists = await Promise.all(ACTIVE.map((s) => this.orders.listComandas(s as any)));
    return lists.flat()
      .sort((a: any, b: any) => new Date(a.openedAt).getTime() - new Date(b.openedAt).getTime())
      .map((c: any) => ({
        id: c.id, number: c.number, status: c.status, customerName: c.customerName ?? null,
        table: c.table ? { id: c.table.id, label: c.table.label, type: c.table.type, number: c.table.number } : null,
        openedAt: c.openedAt,
        itemsCount: (c.items ?? []).reduce((s: number, i: any) => s + i.quantity, 0),
        subtotal: c.subtotal,
      }));
  }

  async getComanda(id: string) {
    const c: any = await this.orders.getComanda(id);
    const fee = c.surchargeType && Number(c.surchargeValue) > 0
      ? { type: c.surchargeType, value: Number(c.surchargeValue) }
      : DEFAULT_SERVICE_FEE;
    return {
      id: c.id, number: c.number, status: c.status, customerName: c.customerName ?? null, notes: c.notes ?? null,
      table: c.table ? { id: c.table.id, label: c.table.label, type: c.table.type, number: c.table.number } : null,
      openedAt: c.openedAt, subtotal: c.subtotal, serviceFeeBase: c.serviceFeeBase, serviceFee: fee,
      items: (c.items ?? []).map((i: any) => ({
        id: i.id, name: i.menuItem?.name ?? 'Item', quantity: i.quantity, unitPrice: Number(i.unitPrice),
        total: Number(i.unitPrice) * i.quantity, notes: i.notes ?? null, status: i.status,
      })),
    };
  }

  async listTables() {
    const all: any[] = (await this.tables.findAll()) as any;
    // Só os campos necessários (nada de código de QR).
    return all.map((t) => ({ id: t.id, label: t.label, type: t.type, number: t.number, status: t.status }));
  }

  async listPaymentMethods() {
    const all: any[] = (await this.paymentMethods.list({ active: true })) as any;
    return all.map((m) => ({ code: m.code, label: m.label, color: m.color }));
  }

  async listDiscountReasons() {
    const all: any[] = (await this.reasons.listDiscountReasons()) as any;
    return all.map((r) => ({ id: r.id, label: r.label, type: r.type, value: Number(r.value) }));
  }

  async findVoucher(user: PdvUser, code: string) {
    return this.limited(this.voucherAttempts, user.id, () => this.vouchers.findByCode(String(code ?? '')));
  }

  async findPartnership(code: string) {
    const p: any = await this.partnerships.findUsableByCode(String(code ?? ''));
    return { id: p.id, code: p.code, name: p.name };
  }

  // ── Garçom ───────────────────────────────────────────────────────────────

  /** Confere o código de 3 dígitos. Erros contam para o limite por usuário logado. */
  async requireGarcom(user: PdvUser, code: unknown): Promise<Garcom> {
    const raw = String(code ?? '').trim();
    if (!/^\d{3}$/.test(raw)) throw new BadRequestException('Informe o código de 3 dígitos do garçom');
    return this.limited(this.garcomAttempts, user.id, () => this.garcons.findByCode(raw));
  }

  private async limited<T>(limiter: AttemptLimiter, key: string, run: () => Promise<T>): Promise<T> {
    limiter.assertAllowed(key);
    try {
      return await run();
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) limiter.fail(key);
      throw err;
    }
  }

  // ── Totais e autorizações ────────────────────────────────────────────────

  /** Converte as escolhas do app nos parâmetros do fechamento do PDV (códigos → ids). */
  private async toClosure(comandaId: string, adj: Adjustments): Promise<ClosureAdjustments & { discountReasonId?: string }> {
    const out: ClosureAdjustments & { discountReasonId?: string } = {};
    const c = await this.getComanda(comandaId);
    if (adj.serviceFee !== false) {
      out.surchargeType = c.serviceFee.type;
      out.surchargeValue = c.serviceFee.value;
    }
    if (adj.discount) {
      const d = await this.resolveDiscount(adj.discount, c.subtotal);
      out.discountType = d.type;
      out.discountValue = d.value;
      out.discountReasonId = d.reason?.id;
    }
    if (adj.voucherCode) out.voucherId = (await this.vouchers.findByCode(adj.voucherCode)).id;
    if (adj.partnershipCode) out.partnershipId = (await this.partnerships.findUsableByCode(adj.partnershipCode) as any).id;
    return out;
  }

  /** Desconto manual (valor digitado) ou de um motivo cadastrado, como na tela do Caixa. */
  private async resolveDiscount(input: DiscountInput, subtotal: number) {
    let reason: { id: string; label: string; type: string; value: number } | undefined;
    if (input.reasonId) {
      reason = (await this.listDiscountReasons()).find((r) => r.id === input.reasonId);
      if (!reason) throw new BadRequestException('Motivo de desconto não encontrado');
    }
    const type = reason ? reason.type : String(input.type ?? '');
    const value = Math.round(Number(reason ? reason.value : input.value) * 100) / 100;
    if (type !== 'percent' && type !== 'fixed') throw new BadRequestException('Tipo de desconto inválido');
    if (!Number.isFinite(value) || value <= 0) throw new BadRequestException('Informe um valor de desconto maior que zero');
    if (type === 'percent' && value > 100) throw new BadRequestException('O desconto não pode passar de 100%');
    // Valor digitado acima do consumo é quase sempre erro de digitação (zeraria a conta).
    if (!reason && type === 'fixed' && value > subtotal + 0.001) {
      throw new BadRequestException('O desconto não pode passar do subtotal da comanda');
    }
    return { type, value, reason };
  }

  async preview(comandaId: string, adj: Adjustments) {
    return this.orders.previewClose(comandaId, await this.toClosure(comandaId, adj ?? {}));
  }

  /** Valida o voucher para uso: recorrente dispensa senha; os demais exigem a senha de confirmação. */
  private async usableVoucher(user: PdvUser, code: string, password?: string) {
    return this.limited(this.voucherAttempts, user.id, async () => {
      const v = await this.vouchers.findByCode(code);
      return v.status === 'RECURRING' ? this.vouchers.useRecurring(v.id) : this.vouchers.confirmForUse(v.id, String(password ?? ''));
    });
  }

  /** Autoriza um ajuste no momento em que o operador o escolhe (será conferido de novo no fechamento). */
  async authorize(user: PdvUser, comandaId: string, input: Adjustments & {
    garcomCode: string; action: 'remove_service_fee' | 'apply_discount' | 'apply_voucher' | 'apply_partnership'; voucherPassword?: string;
  }) {
    const garcom = await this.requireGarcom(user, input.garcomCode);
    let action: string;
    const detail: Record<string, unknown> = {};
    if (input.action === 'remove_service_fee') {
      action = 'REMOVE_SERVICE_FEE';
    } else if (input.action === 'apply_discount') {
      if (!input.discount) throw new BadRequestException('Informe o desconto');
      const d = await this.resolveDiscount(input.discount, (await this.getComanda(comandaId)).subtotal);
      action = 'APPLY_DISCOUNT';
      Object.assign(detail, { tipo: d.type, valor: d.value, motivo: d.reason?.label ?? null });
    } else if (input.action === 'apply_voucher') {
      if (!input.voucherCode) throw new BadRequestException('Informe o código do voucher');
      const v = await this.usableVoucher(user, input.voucherCode, input.voucherPassword);
      action = 'APPLY_VOUCHER'; detail.voucher = v.code;
    } else if (input.action === 'apply_partnership') {
      if (!input.partnershipCode) throw new BadRequestException('Informe o código do cupom');
      const p = await this.findPartnership(input.partnershipCode);
      action = 'APPLY_PARTNERSHIP'; detail.partnership = p.code;
    } else {
      throw new BadRequestException('Operação desconhecida');
    }
    // A prévia também valida as condições (dia, pedido mínimo, horário) antes de dar o "ok".
    const preview = await this.preview(comandaId, input);
    await this.record(user, garcom, action, comandaId, detail);
    return { garcom: { code: garcom.code, name: garcom.name }, preview };
  }

  // ── Operações ────────────────────────────────────────────────────────────

  async close(user: PdvUser, comandaId: string, input: CloseInput) {
    const garcom = await this.requireGarcom(user, input.garcomCode);

    // Cada ajuste precisa da própria autorização, conferida aqui (não se confia no app).
    const authorized: Record<string, string> = {};
    if (input.serviceFee === false) authorized.semTaxaDeServico = (await this.requireGarcom(user, input.serviceFeeGarcomCode)).name;
    if (input.discount) authorized.desconto = (await this.requireGarcom(user, input.discountGarcomCode)).name;
    if (input.voucherCode) {
      authorized.voucher = (await this.requireGarcom(user, input.voucherGarcomCode)).name;
      await this.usableVoucher(user, input.voucherCode, input.voucherPassword);
    }
    if (input.partnershipCode) authorized.parceria = (await this.requireGarcom(user, input.partnershipGarcomCode)).name;

    const payments = (Array.isArray(input.payments) ? input.payments : []).map((p) => ({
      method: String(p?.method ?? ''), amount: Math.round(Number(p?.amount) * 100) / 100,
    }));
    if (payments.some((p) => !p.method || !Number.isFinite(p.amount) || p.amount <= 0)) {
      throw new BadRequestException('Pagamento inválido: informe a forma e um valor maior que zero');
    }

    const adjustments = await this.toClosure(comandaId, input);
    const preview = await this.orders.previewClose(comandaId, adjustments);
    if (!payments.length && preview.due > 0.009) throw new BadRequestException('Informe ao menos uma forma de pagamento');

    const result: any = await this.orders.closeComanda(comandaId, {
      ...adjustments,
      closedByGarcomId: garcom.id,
      payments,
      printReceipt: input.printReceipt !== false,
    });
    await this.record(user, garcom, 'CLOSE', comandaId, {
      total: result.total, pagamentos: payments, voucher: input.voucherCode ?? undefined,
      desconto: input.discount
        ? { tipo: adjustments.discountType, valor: adjustments.discountValue, motivoId: adjustments.discountReasonId ?? null }
        : undefined,
      parceria: input.partnershipCode ?? undefined, autorizacoes: authorized,
    });
    return { ok: true, number: result.comanda.number, subtotal: result.subtotal, total: result.total, alreadyPaid: result.alreadyPaid };
  }

  async changeTable(user: PdvUser, comandaId: string, input: { garcomCode: string; tableId: string }) {
    const garcom = await this.requireGarcom(user, input.garcomCode);
    const before = await this.getComanda(comandaId);
    await this.orders.changeTable(comandaId, { tableId: input.tableId }, `${garcom.name} (PDV mobile)`);
    const after = await this.getComanda(comandaId);
    await this.record(user, garcom, 'CHANGE_TABLE', comandaId, { de: before.table?.label ?? null, para: after.table?.label ?? null });
    return after;
  }

  async merge(user: PdvUser, comandaId: string, input: { garcomCode: string; sourceIds: string[] }) {
    const garcom = await this.requireGarcom(user, input.garcomCode);
    if (!Array.isArray(input.sourceIds) || !input.sourceIds.length) throw new BadRequestException('Selecione ao menos uma comanda para juntar');
    await this.orders.mergeInto(comandaId, input.sourceIds, `${garcom.name} (PDV mobile)`);
    await this.record(user, garcom, 'MERGE', comandaId, { origens: input.sourceIds });
    return this.getComanda(comandaId);
  }

  async printSummary(user: PdvUser, comandaId: string, input: { garcomCode: string }) {
    const garcom = await this.requireGarcom(user, input.garcomCode);
    const c = await this.getComanda(comandaId);
    if (!ACTIVE.includes(c.status)) throw new NotFoundException('Comanda não está aberta');
    await this.orders.printSummary(comandaId);
    await this.record(user, garcom, 'PRINT_SUMMARY', comandaId);
    return { ok: true };
  }

  /** Registro da operação. Falha de log não desfaz a operação já concluída. */
  private async record(user: PdvUser, garcom: Garcom, action: string, comandaId: string, detail?: Record<string, unknown>) {
    this.logger.log(`${action} comanda=${comandaId} usuario=${user.email} garcom=${garcom.name}`);
    try {
      await this.log.create({ userId: user.id, userName: user.name, garcomId: garcom.id, garcomName: garcom.name, action, comandaId, detail });
    } catch (err: any) {
      this.logger.warn(`Falha ao registrar operação do PDV mobile (${action}): ${err.message}`);
    }
  }
}
