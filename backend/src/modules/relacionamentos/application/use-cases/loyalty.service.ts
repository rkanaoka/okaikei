import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CustomersService } from './customers.service';
import { LOYALTY_REPOSITORY_PORT, LoyaltyRepositoryPort, TransactionHandle } from '@/modules/relacionamentos/domain/repositories/loyalty-repository.port';
import {
  LoyaltyChoices, LoyaltyMember, LoyaltyPlan, LoyaltyRuleError, dayOfWeekOf, missingBenefitItems, planLoyalty, saoPauloClock, weeksInARow, addDays,
} from '@/modules/relacionamentos/domain/value-objects/loyalty-rules';

export interface LoyaltyContext {
  customerId: string | null;
  items: any[];
  openedAt: Date;
  netConsumption: number;
  maxDiscount: number;
  choices?: LoyaltyChoices;
}

const EMPTY_PLAN: LoyaltyPlan = { discount: 0, lines: [], earned: [], visits: [], returns: [] };

@Injectable()
export class LoyaltyService {
  constructor(
    @Inject(LOYALTY_REPOSITORY_PORT) private readonly repo: LoyaltyRepositoryPort,
    private readonly customers: CustomersService,
  ) {}

  // ── Programas ────────────────────────────────────────────────────────────

  listPrograms() { return this.repo.listPrograms(); }

  createProgram(dto: any) { return this.saveProgram(null, dto ?? {}); }

  async updateProgram(id: string, dto: any) {
    if (!(await this.repo.findProgram(id))) throw new NotFoundException('Programa não encontrado');
    return this.saveProgram(id, dto ?? {});
  }

  private async saveProgram(id: string | null, dto: any) {
    const name = String(dto.name ?? '').trim();
    if (!name || name.length > 100) throw new BadRequestException('Informe o nome do programa (até 100 caracteres)');
    const description = String(dto.description ?? '').trim() || null;
    if (description && description.length > 500) throw new BadRequestException('Descrição: máximo de 500 caracteres');

    const returnEnabled = dto.returnEnabled === true;
    const pointsEnabled = dto.pointsEnabled === true;
    if (!returnEnabled && !pointsEnabled) throw new BadRequestException('Ative ao menos um benefício: retorno semanal ou pontos');

    const menuItemIds = new Set<string>();
    const data: Record<string, any> = { name, description, active: dto.active !== false, returnEnabled, pointsEnabled };

    if (returnEnabled) {
      const day = Number(dto.returnDayOfWeek);
      if (dto.returnDayOfWeek == null || !Number.isInteger(day) || day < 0 || day > 6) throw new BadRequestException('Escolha o dia da semana do retorno');
      const time = String(dto.returnStartTime || '00:00');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new BadRequestException('Horário inicial inválido');
      if (!dto.returnMenuItemId) throw new BadRequestException('Escolha o item convertido em consumação');
      menuItemIds.add(dto.returnMenuItemId);
      Object.assign(data, { returnDayOfWeek: day, returnStartTime: time, returnMenuItemId: dto.returnMenuItemId });

      const min = dto.returnMinConsumption == null || dto.returnMinConsumption === '' ? null : Number(dto.returnMinConsumption);
      if (min !== null && !(min > 0 && min <= 100_000)) throw new BadRequestException('Consumo mínimo deve ser maior que zero');
      const categoryIds = [...new Set<string>((Array.isArray(dto.returnMinCategoryIds) ? dto.returnMinCategoryIds : []).map(String))];
      if (min !== null && categoryIds.length && (await this.repo.countCategories(categoryIds)) !== categoryIds.length) {
        throw new BadRequestException('Uma das categorias do consumo mínimo não existe mais');
      }
      Object.assign(data, { returnMinConsumption: min, returnMinCategoryIds: min === null ? [] : categoryIds });
    }

    let rewards: Parameters<LoyaltyRepositoryPort['saveProgram']>[2] = [];
    if (pointsEnabled) {
      const perReal = Number(dto.pointsPerReal ?? 1);
      if (!(perReal > 0 && perReal <= 1000)) throw new BadRequestException('Pontos por real deve ser maior que zero');
      const value = dto.cashbackPointValue == null || dto.cashbackPointValue === '' ? null : Number(dto.cashbackPointValue);
      if (value !== null && !(value >= 0.0001 && value <= 1000)) throw new BadRequestException('Valor do ponto no cashback inválido');
      Object.assign(data, { pointsPerReal: perReal, cashbackPointValue: value });

      rewards = (Array.isArray(dto.rewards) ? dto.rewards : []).map((r: any) => {
        const rewardName = String(r?.name ?? '').trim();
        const cost = Number(r?.pointsCost);
        if (!rewardName || rewardName.length > 120) throw new BadRequestException('Informe o nome de cada prêmio (até 120 caracteres)');
        if (!Number.isInteger(cost) || cost <= 0 || cost > 10_000_000) throw new BadRequestException(`Informe quantos pontos custa "${rewardName}"`);
        if (r.menuItemId) menuItemIds.add(r.menuItemId);
        return { id: r.id || undefined, name: rewardName, menuItemId: r.menuItemId || null, pointsCost: cost, active: r.active !== false };
      });
    }

    if (menuItemIds.size && (await this.repo.countUsableMenuItems([...menuItemIds])) !== menuItemIds.size) {
      throw new BadRequestException('Um dos itens do cardápio escolhidos não existe mais');
    }
    // Benefício desligado guarda a configuração anterior (inclusive prêmios) para religar depois
    return this.repo.saveProgram(id, data, pointsEnabled ? rewards : null);
  }

  // ── Adesões (Admin) ──────────────────────────────────────────────────────

  async setEnrollments(customerId: string, programIds: unknown) {
    await this.customers.get(customerId);
    const ids = [...new Set(Array.isArray(programIds) ? programIds.map(String) : [])];
    const known = new Set((await this.repo.listPrograms()).map((p) => p.id));
    if (ids.some((i) => !known.has(i))) throw new BadRequestException('Programa não encontrado');
    await this.repo.setEnrollments(customerId, ids);
    return this.customers.get(customerId);
  }

  async getEnrollment(id: string) {
    const e = await this.repo.findEnrollment(id);
    if (!e) throw new NotFoundException('Adesão não encontrada');
    return e;
  }

  async adjustPoints(id: string, dto: { points: number; description?: string }) {
    await this.getEnrollment(id);
    const points = Number(dto?.points);
    if (!Number.isInteger(points) || points === 0 || Math.abs(points) > 10_000_000) throw new BadRequestException('Informe os pontos a somar ou retirar');
    const description = String(dto.description ?? '').trim();
    if (!description || description.length > 200) throw new BadRequestException('Informe o motivo do ajuste (até 200 caracteres)');
    await this.repo.adjustPoints(id, points, description);
    return this.getEnrollment(id);
  }

  async addVisit(id: string, dto: { date: string }) {
    const e = await this.getEnrollment(id);
    const date = String(dto?.date ?? '');
    const parsed = new Date(`${date}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new BadRequestException('Data inválida');
    }
    if (date > saoPauloClock(new Date()).date) throw new BadRequestException('A presença não pode ser futura');
    if (!e.program.returnEnabled) throw new BadRequestException('Este programa não usa presença semanal');
    if (dayOfWeekOf(date) !== e.program.returnDayOfWeek) throw new BadRequestException('Essa data não cai no dia da semana do programa');
    await this.repo.addManualVisit(id, date);
    return this.getEnrollment(id);
  }

  async removeVisit(id: string, visitId: string) {
    const e = await this.getEnrollment(id);
    if (!e.visits.some((v: any) => v.id === visitId)) throw new NotFoundException('Presença não encontrada');
    if (!(await this.repo.removeManualVisit(visitId))) throw new BadRequestException('Só presenças lançadas à mão podem ser excluídas');
    return this.getEnrollment(id);
  }

  // ── Comanda (usado pelo PDV) ─────────────────────────────────────────────

  /** Itens (ids do cardápio) isentos por consumo mínimo que faltam na comanda. */
  async missingItems(ctx: Pick<LoyaltyContext, 'customerId' | 'items' | 'openedAt'>, now = new Date()): Promise<string[]> {
    if (!ctx.customerId) return [];
    const members = await this.repo.findActiveMembers(ctx.customerId);
    return missingBenefitItems({ members, items: this.toRuleItems(ctx.items), openedAt: new Date(ctx.openedAt), now });
  }

  private toRuleItems(items: any[]) {
    return items.map((i) => ({
      menuItemId: i.menuItemId, name: i.menuItem?.name ?? 'Item', quantity: i.quantity, unitPrice: Number(i.unitPrice),
      categoryId: i.menuItem?.categoryId ?? null,
    }));
  }

  /** Calcula descontos, pontos e presença da comanda. Não grava nada. */
  async evaluate(ctx: LoyaltyContext, now = new Date()): Promise<{ plan: LoyaltyPlan; members: LoyaltyMember[] }> {
    const chosen = (ctx.choices?.rewardIds?.length ?? 0) > 0 || (ctx.choices?.cashback?.length ?? 0) > 0;
    if (!ctx.customerId) {
      if (chosen) throw new BadRequestException('Identifique o cliente para usar pontos');
      return { plan: EMPTY_PLAN, members: [] };
    }
    const members = await this.repo.findActiveMembers(ctx.customerId);
    try {
      const plan = planLoyalty({
        members, now, openedAt: new Date(ctx.openedAt), netConsumption: ctx.netConsumption, maxDiscount: ctx.maxDiscount, choices: ctx.choices,
        items: this.toRuleItems(ctx.items),
      });
      return { plan, members };
    } catch (e) {
      if (e instanceof LoyaltyRuleError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** Situação do cliente em cada programa, para a tela do Caixa. */
  describe(plan: LoyaltyPlan, members: LoyaltyMember[]) {
    const today = saoPauloClock(new Date()).date;
    return {
      discount: plan.discount, lines: plan.lines, earned: plan.earned,
      programs: members.map((m) => {
        const p = m.program;
        const ret = plan.returns.find((r) => r.enrollmentId === m.enrollmentId);
        // Fora do dia do programa: diz se o benefício estará valendo na próxima data
        let next: { date: string; eligible: boolean } | null = null;
        if (ret?.status === 'OUT_OF_WINDOW') {
          const date = addDays(today, (p.returnDayOfWeek - dayOfWeekOf(today) + 7) % 7);
          next = { date, eligible: weeksInARow(m.visits, date) > 0 };
        }
        return {
          enrollmentId: m.enrollmentId, name: p.name,
          points: p.pointsEnabled ? {
            balance: m.pointsBalance, cashbackPointValue: p.cashbackPointValue,
            rewards: p.rewards.filter((r) => r.active).map(({ id, name, pointsCost, menuItemId }) => ({ id, name, pointsCost, menuItemId })),
          } : null,
          weekly: ret ? { status: ret.status, weeks: ret.weeks, amount: ret.amount, startTime: p.returnStartTime, next,
            minConsumption: p.returnMinConsumption, missing: ret.missing } : null,
        };
      }),
    };
  }

  /** Grava o plano na mesma transação que fecha a comanda. */
  async settle(tx: TransactionHandle, comanda: { id: string; number: number }, plan: LoyaltyPlan) {
    await this.repo.settle(tx, {
      comandaId: comanda.id,
      redemptions: plan.lines.filter((l) => l.points > 0).map((l) => ({
        enrollmentId: l.enrollmentId, type: l.kind === 'CASHBACK' ? 'CASHBACK' as const : 'REWARD' as const, points: l.points,
        description: `${l.label} · comanda #${comanda.number}`.slice(0, 200),
      })),
      earned: plan.earned.map((e) => ({ enrollmentId: e.enrollmentId, points: e.points, description: `Consumo · comanda #${comanda.number}` })),
      visits: plan.visits,
    });
  }
}
