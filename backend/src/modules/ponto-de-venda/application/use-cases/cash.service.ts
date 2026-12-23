import { Inject, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { CASH_REPOSITORY_PORT, CashRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/cash-repository.port';
import { uuidv7 } from 'uuidv7';
import { CashMovementType } from '@prisma/client';
import { CASH_METHOD_CODE, PaymentMethodsService } from './payment-methods.service';

@Injectable()
export class CashService {
  constructor(
    @Inject(CASH_REPOSITORY_PORT) private readonly repo: CashRepositoryPort,
    private readonly paymentMethods: PaymentMethodsService,
  ) {}

  async list(dto: { from?: string; to?: string }) {
    const filter: any = {};
    if (dto.from) filter.from = new Date(dto.from);
    if (dto.to)   filter.to   = new Date(`${dto.to}T23:59:59.999`);
    const sessions = await this.repo.listSessions(Object.keys(filter).length ? filter : undefined);
    return Promise.all(sessions.map((s) => this.withDivergence(s)));
  }

  private async withDivergence(session: any) {
    if (session.status !== 'CLOSED') return { ...session, divergence: null };
    const summary = await this.getSummary(session.id);
    const counts  = (session.closingCounts as Record<string, number>) ?? {};
    let hasDivergence = false;
    let total = 0;
    const methods = summary.methods.map((m) => {
      // Pago online é confirmado pelo provedor: não há o que contar no fechamento
      const emCaixa = m.online ? m.esperado : Number(counts[m.method] ?? 0);
      const diff    = emCaixa - m.esperado;
      if (Math.abs(diff) > 0.01) hasDivergence = true;
      total += diff;
      return { method: m.method, esperado: m.esperado, emCaixa, diff };
    });
    return { ...session, divergence: { hasDivergence, total, methods } };
  }

  async getCurrent() {
    const session = await this.repo.findOpenSession();
    if (!session) return null;
    return this.getSummary(session.id);
  }

  async open(dto: { openingAmount: number; notes?: string }) {
    const existing = await this.repo.findOpenSession();
    if (existing) throw new BadRequestException('Já existe um caixa aberto');
    return this.repo.createSession({ id: uuidv7(), openingAmount: dto.openingAmount ?? 0, openingNotes: dto.notes });
  }

  async addMovement(sessionId: string, dto: { type: CashMovementType; amount: number; notes?: string }) {
    const session = await this.repo.findSessionById(sessionId);
    if (!session) throw new NotFoundException('Caixa não encontrado');
    if (session.status !== 'OPEN') throw new BadRequestException('Caixa não está aberto');
    if (!dto.amount || dto.amount <= 0) throw new BadRequestException('Valor inválido');
    return this.repo.addMovement({
      id: uuidv7(), cashSessionId: sessionId,
      type: dto.type, amount: dto.amount, notes: dto.notes ?? null,
    });
  }

  async getSummary(sessionId: string) {
    const session = await this.repo.findSessionById(sessionId);
    if (!session) throw new NotFoundException('Caixa não encontrado');

    const [payments, movements, configuredCodes] = await Promise.all([
      this.repo.getSessionPayments(sessionId),
      this.repo.getSessionMovements(sessionId),
      this.paymentMethods.orderedCodes(),
    ]);

    const cents = (v: number) => Math.round(v * 100) / 100;
    const salesByMethod: Record<string, number> = {};
    const entriesByMethod: Record<string, any[]> = {};
    for (const p of payments) {
      salesByMethod[p.method] = cents((salesByMethod[p.method] ?? 0) + Number(p.amount));
      (entriesByMethod[p.method] ??= []).push({
        at: p.paidAt, amount: Number(p.amount), online: !!p.digitalPaymentId,
        comanda: p.comanda?.number ?? null, customer: p.comanda?.customerName ?? null, table: p.comanda?.table?.label ?? null,
      });
    }
    const withdrawals    = movements.filter((m) => m.type === 'WITHDRAWAL').reduce((s, m) => s + Number(m.amount), 0);
    const reinforcements = movements.filter((m) => m.type === 'REINFORCEMENT').reduce((s, m) => s + Number(m.amount), 0);

    // Dinheiro sempre aparece (gaveta física); as demais só se tiveram venda na sessão.
    // Códigos sem cadastro (não deveria ocorrer) entram no fim para não sumir do resumo.
    const codes = [...new Set([CASH_METHOD_CODE, ...configuredCodes, ...Object.keys(salesByMethod)])];
    const methods = codes
      .filter((m) => m === CASH_METHOD_CODE || (salesByMethod[m] ?? 0) > 0)
      .map((method) => {
        const sales   = salesByMethod[method] ?? 0;
        const entries = entriesByMethod[method] ?? [];
        const online  = entries.length > 0 && entries.every((e) => e.online);
        if (method === CASH_METHOD_CODE) {
          const opening  = Number(session.openingAmount);
          const esperado = opening + sales - withdrawals + reinforcements;
          return { method, sales, esperado, opening, withdrawals, reinforcements, online: false, entries };
        }
        return { method, sales, esperado: sales, opening: 0, withdrawals: 0, reinforcements: 0, online, entries };
      });

    return {
      session,
      elapsedMinutes: Math.floor((Date.now() - session.openedAt.getTime()) / 60000),
      movements,
      methods,
      totalEsperado: cents(methods.reduce((s, m) => s + m.esperado, 0)),
      totalVendas:   cents(methods.reduce((s, m) => s + m.sales, 0)),
    };
  }

  async close(sessionId: string, dto: { closingCounts: Record<string, number>; notes?: string }) {
    const session = await this.repo.findSessionById(sessionId);
    if (!session) throw new NotFoundException('Caixa não encontrado');
    if (session.status !== 'OPEN') throw new BadRequestException('Caixa não está aberto');
    return this.repo.closeSession(sessionId, { closingCounts: dto.closingCounts, notes: dto.notes });
  }
}
